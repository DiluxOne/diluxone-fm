// Merges the coverage of one run into a report over ALL source (coverage.config.json), and applies the gate.
//   coverage/raw/node     the unit tests and every Node process of the E2E stack (NODE_V8_COVERAGE)
//   coverage/raw/parts    one marker per part of the unit tests that ran (scripts/unit-tests.mjs): with one missing it
//                         stops, since a part whose coverage never arrived would only count as less covered (#695)
//   coverage/raw/browser  every page the E2E suite opened (Playwright's V8 JS coverage, e2e/fixtures.ts)
// Files no test loaded count at 0%. Writes coverage/index.html, coverage/lcov.info, coverage/summary.json and
// prints one line per file, worst first. npm run coverage runs the tests and this; CI runs it after its tests.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CoverageReport } from "monocart-coverage-reports";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "coverage.config.json"), "utf8"));
const RAW = path.join(ROOT, "coverage", "raw");

// What is missing from the unit tests' parts, by their markers (unit-<part>-of-<total>.json), or "" when they are all there.
function missingParts(dir) {
  const markers = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).sort();
  if (!markers.length) return `no part of the unit tests left its coverage in ${path.relative(ROOT, dir)}`;
  const names = markers.map((m) => m.replace(/\.json$/, ""));
  const parts = markers.map((m) => /^unit-(\d+)-of-(\d+)\.json$/.exec(m)?.slice(1).map(Number));
  const wrong = names.filter((_, i) => !parts[i] || parts[i][0] < 1 || parts[i][0] > parts[i][1]);
  if (wrong.length) return `not a part of the unit tests: ${wrong.join(", ")}`;
  const totals = new Set(parts.map(([, of]) => of));
  if (totals.size > 1) return `parts of different totals: ${names.join(", ")}`;
  const [of] = totals;
  const missing = Array.from({ length: of }, (_, i) => i + 1).filter((n) => !parts.some(([part]) => part === n));
  return missing.length ? `no coverage from part${missing.length > 1 ? "s" : ""} ${missing.join(", ")} of ${of} of the unit tests` : "";
}
const missing = missingParts(path.join(RAW, "parts"));
if (missing) {
  console.error(`Coverage not reported: ${missing}.`);
  process.exit(1);
}

// "controller/**/*.ts" → a regexp over repo-relative paths.
const glob = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\//g, "(.*/)?").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*")}$`);
const include = config.include.map(glob);
const exclude = config.exclude.map(glob);
const relative = (url) => {
  if (!url.startsWith("file://")) return null;
  const rel = path.relative(ROOT, fileURLToPath(url)).split(path.sep).join("/");
  return rel.startsWith("..") ? null : rel;
};
const wanted = (rel) => Boolean(rel) && include.some((r) => r.test(rel)) && !exclude.some((r) => r.test(rel));

const report = new CoverageReport({
  name: "DiluxOne FM coverage",
  outputDir: path.join(ROOT, "coverage"),
  cleanCache: true,
  reports: ["v8", "lcovonly", "json-summary"],
  entryFilter: (entry) => wanted(relative(entry.url)),
  sourceFilter: (sourcePath) => wanted(sourcePath.split(path.sep).join("/")),
  sourcePath: (filePath) => {
    const rel = relative(filePath.startsWith("file://") ? filePath : pathToFileURL(path.resolve(ROOT, filePath)).href);
    return rel || filePath;
  },
  // Every source file counts, even when nothing loaded it.
  all: {
    dir: [...new Set(config.include.map((g) => g.split("/")[0]))].map((d) => path.join(ROOT, d)),
    filter: (filePath) => wanted(path.relative(ROOT, filePath).split(path.sep).join("/")),
  },
});

// CI collects the raw coverage in one checkout and reports in another (each job gets a runner of its own), so a
// file URL from elsewhere is moved to the same repo-relative file here.
const localUrl = (url) => {
  if (!url.startsWith("file://")) return url;
  const parts = fileURLToPath(url).split(path.sep);
  if (!path.relative(ROOT, parts.join(path.sep)).startsWith("..")) return url;
  for (let i = 1; i < parts.length; i++) {
    const rel = parts.slice(i).join("/");
    if (wanted(rel) && fs.existsSync(path.join(ROOT, rel))) return pathToFileURL(path.join(ROOT, rel)).href;
  }
  return url;
};
const relocate = (file, entries) => {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const e of entries(data)) e.url = localUrl(e.url);
  return data;
};

const nodeDir = path.join(RAW, "node");
for (const name of fs.existsSync(nodeDir) ? fs.readdirSync(nodeDir).filter((n) => n.endsWith(".json")) : []) {
  const file = path.join(nodeDir, name);
  fs.writeFileSync(file, JSON.stringify(relocate(file, (d) => d.result || [])));
}
if (fs.existsSync(nodeDir)) await report.addFromDir(nodeDir);
const browserDir = path.join(RAW, "browser");
for (const name of fs.existsSync(browserDir) ? fs.readdirSync(browserDir) : []) {
  await report.add(relocate(path.join(browserDir, name), (d) => d));
}
const results = await report.generate();

// Per file, worst first, then the totals and the gate.
const pct = (m) => (m && m.total ? (100 * m.covered) / m.total : 100);
const files = (results.files || []).map((f) => ({ file: f.sourcePath, lines: pct(f.summary.lines), branches: pct(f.summary.branches), total: f.summary.lines.total, covered: f.summary.lines.covered }));
files.sort((a, b) => a.lines - b.lines || b.total - a.total);
const fmt = (n) => `${n.toFixed(1).padStart(5)}%`;
console.log("lines   branches  file");
for (const f of files) console.log(`${fmt(f.lines)}  ${fmt(f.branches)}  ${f.file}`);
// Per folder (controller/, scene/, admin/), so one area's progress is not lost in the grand total.
const folders = {};
for (const f of files) {
  const dir = f.file.split("/")[0];
  folders[dir] ??= { total: 0, covered: 0 };
  folders[dir].total += f.total;
  folders[dir].covered += f.covered;
}
for (const [dir, m] of Object.entries(folders)) console.log(`${dir.padEnd(11)} lines ${pct(m).toFixed(2)}%  (${m.covered}/${m.total})`);
const totals = { lines: pct(results.summary.lines), branches: pct(results.summary.branches) };
console.log(`\nTOTAL   lines ${totals.lines.toFixed(2)}%   branches ${totals.branches.toFixed(2)}%   (${files.length} files)`);

fs.writeFileSync(path.join(ROOT, "coverage", "summary.json"), `${JSON.stringify({ totals, target: config.target, enforce: config.enforce, files }, null, 2)}\n`);

const below = Object.entries(config.target).filter(([k, v]) => totals[k] < v).map(([k, v]) => `${k} ${totals[k].toFixed(2)}% < ${v}%`);
if (below.length) {
  console.log(`\nCoverage under target: ${below.join(", ")}${config.enforce ? "" : " (not enforced yet: coverage.config.json enforce is false)"}`);
  if (config.enforce) process.exit(1);
} else console.log("\nCoverage meets the target.");
