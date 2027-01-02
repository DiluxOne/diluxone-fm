// Runs the unit tests, whole or one part of them (#695): `npm test` and every part of CI's `unit` job go through here,
// so what runs and where is decided once.
//   npm test                          every unit test, on one machine
//   npm test -- --part=2/4            the second of 4 parts
//   npm test -- tests/a.test.js ...   only these files, dealt by the same rule when there is a --part
//   npm test -- --list [...]          the runs this would make, as JSON, without running any
// The files are dealt in turns over their sorted names, so a new one gets a part with no list to edit, and neighbours
// by name (the live-day runs, a long test divided in numbered files) go to different parts.
// With FM_JUNIT_DIR set, each run also writes a JUnit report there (scripts/nightly-issue.mjs reads them, #568).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// The tests that measure what the music costs: they load the machine and read its time, so they run one at a time, with
// nothing next to them, after the rest (#453), all in one part: the one with the least other work when the parts were
// made (#695).
const MEASURED = ["tests/music-render-cost.test.cjs", "tests/music-render-load.test.cjs"];
const MEASURED_PART = 2;
// The reporter that says which files took longest, as Node loads it.
const SLOWEST = new URL("slowest-files.mjs", import.meta.url).href;
// How many of the other files run at once.
const CONCURRENCY = 4;

const testFiles = () => fs.globSync("tests/**/*.test.{js,cjs,mjs,mts,ts}", { cwd: ROOT }).map((f) => f.split(path.sep).join("/"));

// The runs of one part, in order: its share of the files, then the measured ones when they are its own.
export function plan(files, { part, of } = { part: 1, of: 1 }) {
  const rest = files.filter((f) => !MEASURED.includes(f)).sort();
  const measured = part === Math.min(MEASURED_PART, of) ? MEASURED.filter((f) => files.includes(f)) : [];
  return [
    { concurrency: CONCURRENCY, files: rest.filter((_, i) => i % of === part - 1) },
    { concurrency: 1, files: measured },
  ].filter((run) => run.files.length);
}

function fail(why) {
  console.error(`unit tests: ${why}`);
  process.exit(1);
}

function parse(args) {
  const known = testFiles();
  const parts = args.filter((a) => a.startsWith("--part="));
  if (parts.length > 1) fail("one --part at most");
  const share = { part: 1, of: 1 };
  if (parts.length) {
    const m = /^--part=(\d{1,3})\/(\d{1,3})$/.exec(parts[0]);
    if (m) Object.assign(share, { part: Number(m[1]), of: Number(m[2]) });
    if (!m || share.part < 1 || share.part > share.of) fail(`${parts[0]} is not --part=i/n, with i from 1 to n`);
  }
  const chosen = args.filter((a) => a !== "--list" && !a.startsWith("--part="));
  const files = chosen.map((a) => {
    if (a.startsWith("-")) fail(`unknown option ${a}`);
    const file = path.relative(ROOT, path.resolve(a)).split(path.sep).join("/");
    if (!known.includes(file)) fail(`${a} is not a unit test file`);
    return file;
  });
  return { share, files: files.length ? [...new Set(files)] : known, list: args.includes("--list") };
}

// The run's JUnit report, named by what it runs and its part, so the parts' reports fit in one folder; "" when not asked.
function junitFile(run, { part, of }) {
  const dir = process.env.FM_JUNIT_DIR;
  return dir ? path.resolve(dir, `unit${run.concurrency === 1 ? "-alone" : ""}${of > 1 ? `-${part}` : ""}.xml`) : "";
}

// Whether every test of the run passed.
function passed(run, share) {
  const reporters = ["spec", SLOWEST].flatMap((name) => [`--test-reporter=${name}`, "--test-reporter-destination=stdout"]);
  const junit = junitFile(run, share);
  if (junit) {
    fs.mkdirSync(path.dirname(junit), { recursive: true });
    reporters.push("--test-reporter=junit", `--test-reporter-destination=${junit}`);
  }
  const args = ["--test", `--test-concurrency=${run.concurrency}`, ...reporters, ...run.files];
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
  if (r.error) console.error(`unit tests: node did not run: ${r.error.message}`);
  return r.status === 0;
}

// Says this part's coverage is here, next to the raw coverage Node writes: scripts/coverage-report.mjs refuses to report
// while one part's is missing. Written whether the tests passed or not, and for a part with no file.
function markCoverage({ part, of }) {
  if (!process.env.NODE_V8_COVERAGE) return;
  const dir = path.resolve(process.env.NODE_V8_COVERAGE, "..", "parts");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `unit-${part}-of-${of}.json`), `${JSON.stringify({ part, of })}\n`);
}

function main() {
  const { share, files, list } = parse(process.argv.slice(2));
  const runs = plan(files, share);
  if (list) {
    console.log(JSON.stringify(runs, null, 2));
    return;
  }
  const name = `unit tests, part ${share.part} of ${share.of}`;
  if (!runs.length) console.log(`${name}: no test file`);
  for (const run of runs) console.log(`${name}: ${run.files.length} files, ${run.concurrency} at a time\n  ${run.files.join("\n  ")}`);
  if (!runs.every((run) => passed(run, share))) process.exitCode = 1;
  markCoverage(share);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
