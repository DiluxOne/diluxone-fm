// Rebuilds test-map.json's derived entries (#568): for each tracked file, the unit tests and E2E specs that load it.
//   node scripts/build-test-map.mjs           write test-map.json
//   node scripts/build-test-map.mjs --check   exit 1 when test-map.json is not what it would write
//
// A test loads a file when it, or a test-side file it loads (tests/**, e2e/**), imports or requires it, or names it in
// a string ("../scene/vote.js", ["vote.js", "strip.js"] for the scene sandbox, "styles.css" next to "scene"), and
// through the static imports of the source files themselves (controller/round.ts loads what it imports; for a unit
// test only: an E2E spec drives the whole stack, so it takes only what the test side names). The E2E specs
// also come from e2e/flows.json: a flow's titles name the specs that drive it, and its key names the file that renders
// it (route:/control: → admin/, overlay: → scene/, site: → site/public/). Entries marked "hand": true (CSS, generated
// files and assets by glob) are kept as written: one that names unit tests owns the files it matches; one that names
// only E2E specs adds them to the derived entry (a spec that watches the file's drawing or its flow without naming it).
// Documentation (*.md, the prompts aside) maps to the unit tests that name it, for their checks of its text, next to the
// hand entry of every *.md (the tests that scan them all); never to an E2E spec. A file of the seven folders no test loads gets an entry with
// no test and its why. Test files map to themselves in the selector, so they get no entry.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { E2E_SPEC, UNIT_TEST, globRegExp, isDoc, mapProblems } from "./test-select.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = path.join(ROOT, "test-map.json");
export const SOURCE_DIRS = ["controller", "scene", "admin", "site", "schema", "prompts", "presets"];
const CODE = /\.(js|mjs|cjs|ts|mts)$/;
const TEST_SIDE = /^(tests|e2e)\//;

const tracked = () => execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const read = (f) => {
  try {
    return fs.readFileSync(path.join(ROOT, f), "utf8");
  } catch {
    return "";
  }
};

// Static imports and requires of a code file, resolved to tracked files.
function importsOf(file, text, files) {
  const found = new Set();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\1/g;
  for (const m of text.matchAll(re)) {
    const spec = m[2];
    if (!spec.startsWith(".")) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    for (const candidate of [base, `${base}.js`, `${base}.ts`, `${base}/index.js`]) {
      if (files.has(candidate)) { found.add(candidate); break; }
    }
  }
  return found;
}

// The tracked files a test-side file names in its strings.
function namedIn(file, text, files, byBase) {
  const found = new Set();
  const words = new Set([...text.matchAll(/["'`/]([A-Za-z0-9_.-]+)["'`/]/g)].map((m) => m[1]));
  for (const m of text.matchAll(/(["'`])([^"'`\n$]{3,200})\1/g)) {
    let s = m[2].trim();
    if (!/\.[A-Za-z0-9]+$/.test(s) || /\s/.test(s)) continue;
    const local = path.posix.normalize(path.posix.join(path.posix.dirname(file), s));
    if (files.has(local) && !local.startsWith("..")) { found.add(local); continue; }
    s = s.replace(/^(\.\.?\/)+/, "").replace(/^\//, "");
    const root = files.has(s);
    if (root) found.add(s);
    if (root && s.includes("/")) continue;
    const base = s.split("/").pop();
    let hits = (byBase.get(base) ?? []).filter((f) => f.endsWith(`/${s}`));
    if ((root || hits.length > 1) && !s.includes("/")) {
      // A bare name several folders hold: the folders the file also names (path.join(ROOT, "infra", "README.md")), else
      // the one at the root, else all of them (a doubt runs more).
      const named = hits.filter((f) => f.split("/").slice(0, -1).some((d) => words.has(d)));
      if (named.length || root) hits = named;
    }
    for (const f of hits) found.add(f);
  }
  return found;
}

const isTest = (f) => UNIT_TEST.test(f) || E2E_SPEC.test(f);

// Each test → every tracked file it loads. A test file named in a string is read as text, never loaded, so what that
// one loads is not followed.
export function testReach(files, { readFile = read } = {}) {
  const set = new Set(files);
  const byBase = new Map();
  for (const f of files) {
    const b = f.split("/").pop();
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(f);
  }
  const edges = new Map();
  const edgesOf = (f) => {
    if (!edges.has(f)) {
      const text = CODE.test(f) || TEST_SIDE.test(f) ? readFile(f) : "";
      const out = CODE.test(f) ? importsOf(f, text, set) : new Set();
      if (TEST_SIDE.test(f) && /\.(js|mjs|cjs|ts|mts|json)$/.test(f)) for (const n of namedIn(f, text, set, byBase)) if (!isTest(n)) out.add(n);
      edges.set(f, out);
    }
    return edges.get(f);
  };
  const reach = new Map();
  for (const t of files.filter(isTest)) {
    const seen = new Set([t]);
    const todo = [t];
    // An E2E spec drives the whole stack, so following the source's own imports would give every spec every file:
    // it reaches only what the test side (e2e/**, tests/**) imports or names, and its flows add the rest.
    const e2e = E2E_SPEC.test(t);
    while (todo.length) {
      const f = todo.pop();
      if (e2e && !TEST_SIDE.test(f)) continue;
      for (const n of edgesOf(f)) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    }
    seen.delete(t);
    reach.set(t, seen);
  }
  return reach;
}

// e2e/flows.json: each flow's specs (the files holding its titles) and the source files that render it.
export function flowSpecs(files, { readFile = read } = {}) {
  const flows = JSON.parse(readFile("e2e/flows.json") || "{}").flows ?? {};
  const specs = files.filter((f) => E2E_SPEC.test(f)).map((f) => ({ f, text: readFile(f) }));
  const holders = (dir) => files.filter((f) => f.startsWith(dir) && /\.(js|mjs|html)$/.test(f)).map((f) => ({ f, text: readFile(f) }));
  const admin = holders("admin/");
  const scene = holders("scene/").filter((x) => !x.f.startsWith("scene/vendor/"));
  const site = holders("site/public/");
  const out = new Map();
  for (const [key, titles] of Object.entries(flows)) {
    const matchers = titles.map((t) => {
      const parts = t.split(/\$\{[^}]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return new RegExp(parts.join("[\\s\\S]*?"));
    });
    const chosen = specs.filter((s) => matchers.some((m) => m.test(s.text))).map((s) => s.f);
    if (!chosen.length) continue;
    let where;
    let needle;
    const route = /^route:#\/(.+)$/.exec(key);
    const control = /^control:(?:[^:]+:)?(.+)$/.exec(key);
    const overlay = /^overlay:(?:#(.+)|canvas:([^:]+):)/.exec(key);
    const siteKey = /^site:#(.+)$/.exec(key);
    if (route) { where = admin; needle = route[1].split("/")[0]; }
    else if (overlay?.[2]) { where = scene.filter((x) => x.f === `scene/${overlay[2]}` || x.f === overlay[2]); needle = ""; }
    else if (overlay) { where = scene; needle = overlay[1]; }
    else if (siteKey) { where = site; needle = siteKey[1]; }
    else if (control) { where = admin; needle = control[1].replace(/^\[|\]$/g, "").replace(/^"|"$/g, ""); }
    else continue;
    const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // An element's id as the page writes it (id="strip", "#strip", getElementById("strip")), not a word in a comment.
    const named = overlay || siteKey ? new RegExp(`id=["']${esc}["']|["'\`]#?${esc}["'\`]`) : null;
    const renderers = where.filter((x) => !needle || (named ? named.test(x.text) : x.text.includes(needle))).map((x) => x.f);
    for (const r of renderers) {
      if (!out.has(r)) out.set(r, new Set());
      for (const s of chosen) out.get(r).add(s);
    }
  }
  return out;
}

// The hand entry of every document: its tests scan them all, so it adds to what is derived and owns no file.
const EVERY_DOC = "**/*.md";

// The derived entries, one per file, sorted; hand entries are matched first and kept apart.
export function deriveEntries(files, hand, opts = {}) {
  const reach = testReach(files, opts);
  const flows = flowSpecs(files, opts);
  const handRes = hand.filter((e) => e.unit.length && e.glob !== EVERY_DOC).map((e) => globRegExp(e.glob));
  const byFile = new Map();
  const add = (f, t) => {
    if (!byFile.has(f)) byFile.set(f, { unit: new Set(), e2e: new Set() });
    byFile.get(f)[UNIT_TEST.test(t) ? "unit" : "e2e"].add(t);
  };
  for (const [t, loaded] of reach) for (const f of loaded) add(f, t);
  for (const [f, specs] of flows) for (const s of specs) add(f, s);
  const entries = [];
  for (const f of [...files].sort()) {
    if (isTest(f)) continue;
    const hit = byFile.get(f);
    // A document's readers are always derived, its folder's hand entry or not: tests/test-map.test.mts holds them.
    if (isDoc(f)) {
      if (hit?.unit.size) entries.push({ glob: f, unit: [...hit.unit].sort(), e2e: [] });
      continue;
    }
    if (handRes.some((re) => re.test(f))) continue;
    if (hit && (hit.unit.size || hit.e2e.size)) {
      entries.push({ glob: f, unit: [...hit.unit].sort(), e2e: [...hit.e2e].sort() });
    } else if (SOURCE_DIRS.includes(f.split("/")[0])) {
      entries.push({ glob: f, unit: [], e2e: [], why: "no test loads it: the smoke set and the whole run on main cover it" });
    }
  }
  return entries;
}

export function buildMap(current, files, opts = {}) {
  const hand = (current.entries ?? []).filter((e) => e.hand);
  return {
    about: current.about,
    smoke: current.smoke,
    entries: [...hand, ...deriveEntries(files, hand, opts)],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const current = JSON.parse(fs.readFileSync(MAP, "utf8"));
  const next = `${JSON.stringify(buildMap(current, tracked()), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (fs.readFileSync(MAP, "utf8") !== next) {
      console.error("test-map.json is out of date: run node scripts/build-test-map.mjs");
      process.exit(1);
    }
    console.log("test-map.json is up to date");
  } else {
    fs.writeFileSync(MAP, next);
    console.log(`test-map.json: ${JSON.parse(next).entries.length} entries`);
  }
}

// What the map misses (#568 C3): a tracked file of the seven folders that no entry matches, a test it names that does
// not exist, or an entry that is not well formed.
export function mapGaps(map, files, exists) {
  const problems = mapProblems(map);
  const entries = (map.entries ?? []).map((e) => ({ ...e, re: globRegExp(e.glob) }));
  for (const f of files) {
    if (!SOURCE_DIRS.includes(f.split("/")[0])) continue;
    if (!entries.some((e) => e.re.test(f))) problems.push(`${f} is in no entry of the map`);
  }
  const named = (where, list) => {
    for (const t of list ?? []) if (!exists(t)) problems.push(`${where} names ${t}, which does not exist`);
  };
  for (const e of map.entries ?? []) {
    named(e.glob, e.unit);
    named(e.glob, e.e2e);
  }
  named("smoke", map.smoke?.unit);
  named("smoke", map.smoke?.e2e);
  return problems;
}
