// The unit tests run whole with `npm test`, or in parts on machines of their own in CI (#695). One script deals them,
// scripts/unit-tests.mjs: every file is in exactly one part, by a fixed rule over the sorted names, and the music's
// measured tests run in one part only, after the rest of it, one at a time.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "unit-tests.mjs");
const MEASURED = ["tests/music-render-cost.test.cjs", "tests/music-render-load.test.cjs"];
// How many parts ci.yml runs (tests/ci-workflow.test.mts holds that they are 1 to n of n).
const PARTS = Number(/PART: \$\{\{ matrix\.shard \}\}\/(\d+)/.exec(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"))?.[1] ?? 0);

type Run = { concurrency: number; files: string[] };

// Every test file of the repository, found here on its own, not through the script.
const everyFile = () =>
  fs
    .readdirSync(path.join(ROOT, "tests"), { recursive: true, encoding: "utf8" })
    .map((f) => `tests/${f.split(path.sep).join("/")}`)
    .filter((f) => /\.test\.[cm]?[jt]s$/.test(f) && !f.includes("/node_modules/"))
    .sort();

// Without the outer runner's NODE_TEST_CONTEXT a run started here is one of its own, and with an empty NODE_V8_COVERAGE
// it adds nothing to the coverage, nor a marker of a part: left out, Node would pass its own on to the child.
function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
  return { ...rest, NODE_V8_COVERAGE: "", ...extra };
}

// What `npm test -- <args>` would run: its `test` script with --list, which runs nothing.
function listed(...args: string[]): Run[] {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs deals the unit tests");
  const script = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.test;
  assert.equal(script, "node scripts/unit-tests.mjs", "npm test runs the script, and nothing else");
  const r = spawnSync(process.execPath, [SCRIPT, "--list", ...args], { cwd: ROOT, env: env(), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const filesOf = (runs: Run[]) => runs.flatMap((r) => r.files);
const partsOf = (n: number, ...files: string[]) => Array.from({ length: n }, (_, i) => listed(`--part=${i + 1}/${n}`, ...files));

// The measured tests, when a part has them, are its last run, one file at a time, and no other file is in that run.
function assertMeasuredLast(parts: Run[][], measured: string[]) {
  const holding = parts.filter((runs) => filesOf(runs).some((f) => MEASURED.includes(f)));
  assert.equal(holding.length, measured.length ? 1 : 0, "the measured tests are in one part only");
  for (const runs of holding) {
    assert.deepEqual(runs.at(-1), { concurrency: 1, files: measured }, "the last run, one file at a time");
    assert.ok(!filesOf(runs.slice(0, -1)).some((f) => MEASURED.includes(f)), "and in no run before it");
  }
}

test("C2: every unit test file is in exactly one of CI's parts, and the measured ones run last, one at a time", () => {
  assert.ok(PARTS >= 2, `ci.yml runs the unit tests in ${PARTS} parts`);
  const parts = partsOf(PARTS);
  assert.deepEqual(parts.flatMap(filesOf).sort(), everyFile());
  assertMeasuredLast(parts, MEASURED);
  const sizes = parts.map((runs) => filesOf(runs).filter((f) => !MEASURED.includes(f)).length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `the files are dealt evenly: ${sizes.join(", ")}`);
});

test("C2: every file is in one part, whatever the number of parts", () => {
  for (const n of [1, 2, 3, 5]) {
    const parts = partsOf(n);
    assert.deepEqual(parts.flatMap(filesOf).sort(), everyFile(), `${n} parts`);
    assertMeasuredLast(parts, MEASURED);
  }
});

test("C2: a new file gets one part with no list to edit, by its place among the sorted names", async () => {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs deals the unit tests");
  const { plan } = await import("../scripts/unit-tests.mjs");
  const files = ["tests/c.test.js", "tests/a.test.js", "tests/repro/issue-1.test.mts", ...MEASURED];
  const deal = (all: string[]) => [1, 2, 3].map((part) => filesOf(plan(all, { part, of: 3 })).filter((f) => !MEASURED.includes(f)));
  assert.deepEqual(deal(files), [["tests/a.test.js"], ["tests/c.test.js"], ["tests/repro/issue-1.test.mts"]]);
  const more = [...files, "tests/b.test.mts"];
  assert.deepEqual(deal(more), [["tests/a.test.js", "tests/repro/issue-1.test.mts"], ["tests/b.test.mts"], ["tests/c.test.js"]]);
  assert.deepEqual(deal([...more].reverse()), deal(more), "the order the files are found in changes nothing");
});

test("C2: a selection of files (#568) is dealt by the same rule, also one smaller than the number of parts", () => {
  const all = everyFile().filter((f) => !MEASURED.includes(f));
  for (const chosen of [all.slice(10, 17), all.slice(3, 5), [all[7], ...MEASURED], [MEASURED[1]]]) {
    const parts = partsOf(PARTS, ...chosen);
    assert.deepEqual(parts.flatMap(filesOf).sort(), [...chosen].sort());
    assertMeasuredLast(parts, chosen.filter((f) => MEASURED.includes(f)));
  }
  const twice = partsOf(2, all[0], `./${all[0]}`, path.join(ROOT, all[0]));
  assert.deepEqual(twice.flatMap(filesOf), [all[0]], "one file named three ways runs once");
});

test("C2: a part or a file that does not exist stops the run with the reason, before any test", () => {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs deals the unit tests");
  for (const args of [["--part=5/4"], ["--part=0/4"], ["--part=1"], ["--part="], ["--part=1/4;id"], ["--part=1/4", "--part=2/4"], ["--test-name-pattern=x"], ["tests/none.test.js"], ["package.json"], ["../x.test.js"], ["tests/**/*.test.js"]]) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, env: env(), encoding: "utf8", timeout: 20_000 });
    assert.equal(r.status, 1, `${args.join(" ")}: exit ${r.status}`);
    assert.match(r.stderr, /^unit tests: .*\n$/, args.join(" "));
    assert.equal(r.stdout, "", `${args.join(" ")}: nothing ran`);
  }
});

// The script in a folder of its own, with the test files given (name to source), to run it for real.
function sandbox(t: TestContext, files: Record<string, string>) {
  assert.ok(fs.existsSync(SCRIPT), "scripts/unit-tests.mjs deals the unit tests");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-parts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "scripts"));
  for (const f of ["unit-tests.mjs", "slowest-files.mjs"]) {
    if (fs.existsSync(path.join(ROOT, "scripts", f))) fs.copyFileSync(path.join(ROOT, "scripts", f), path.join(dir, "scripts", f));
  }
  for (const [name, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), source);
  }
  const run = (args: string[] = [], extra: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, [path.join(dir, "scripts", "unit-tests.mjs"), ...args], { cwd: dir, env: env(extra), encoding: "utf8", timeout: 50_000 });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  return { dir, run };
}

// A test file that writes its name to ran.log when its test ends, after `ms`, and passes or not.
const logs = (name: string, { ms = 0, ok = true } = {}) => `const test = require("node:test");
const fs = require("node:fs");
test("${name}", async () => {
  fs.appendFileSync("ran.log", "start ${name}\\n");
  await new Promise((r) => setTimeout(r, ${ms}));
  fs.appendFileSync("ran.log", "end ${name}\\n");
  if (!${ok}) throw new Error("${name} fails");
});
`;
const ran = (dir: string) => (fs.existsSync(path.join(dir, "ran.log")) ? fs.readFileSync(path.join(dir, "ran.log"), "utf8").trim().split("\n") : []);

test("C2: the measured tests start once every other test of their part ended, one after the other", (t) => {
  const { dir, run } = sandbox(t, {
    "tests/a.test.js": logs("a", { ms: 400 }),
    "tests/b.test.js": logs("b"),
    [MEASURED[0]]: logs("cost", { ms: 200 }),
    [MEASURED[1]]: logs("load"),
  });
  const r = run();
  assert.equal(r.status, 0, r.out);
  const order = ran(dir);
  assert.deepEqual(order.slice(0, 4).sort(), ["end a", "end b", "start a", "start b"]);
  assert.deepEqual(order.slice(4), ["start cost", "end cost", "start load", "end load"]);
});

test("C2: a test that fails fails the part, and the measured tests do not run after it", (t) => {
  const { dir, run } = sandbox(t, { "tests/a.test.js": logs("a", { ok: false }), [MEASURED[0]]: logs("cost"), [MEASURED[1]]: logs("load") });
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.deepEqual(ran(dir), ["start a", "end a"]);
  fs.rmSync(path.join(dir, "ran.log"));
  fs.writeFileSync(path.join(dir, "tests/a.test.js"), logs("a"));
  fs.writeFileSync(path.join(dir, MEASURED[0]), logs("cost", { ok: false }));
  assert.equal(run().status, 1, "a measured test that fails fails it too");
});

test("C2: a part with no file says so and passes", (t) => {
  const { dir, run } = sandbox(t, { "tests/a.test.js": logs("a") });
  const r = run(["--part=2/2"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /part 2 of 2: no test file/);
  assert.deepEqual(ran(dir), []);
});

// The longest tests are divided, one piece a file, by the start of their files' names (#695; the live-day runs since
// #407). In the sorted names the pieces of one are neighbours, so the deal in turns puts them in different parts.
const DIVIDED = { "tests/clock-hours-": 3, "tests/repro/issue-646": 2, "tests/body-overlap-live-day-": 3, "tests/stuck-live-day-": 3, "tests/stuck-busy-day-": 2, "tests/life-leash-": 4 };

test("C5: the pieces of a long test are spread over the parts, never two in one part", () => {
  const parts = partsOf(PARTS).map(filesOf);
  for (const [name, pieces] of Object.entries(DIVIDED)) {
    const held = parts.map((files) => files.filter((f) => f.startsWith(name)).length);
    assert.equal(held.reduce((a, b) => a + b), pieces, `${name}: its pieces`);
    assert.ok(Math.max(...held) <= Math.ceil(pieces / PARTS), `${name}: ${held.join(", ")} pieces in each part`);
  }
});

test("C5: the two files that share the 60 seeds of #646 run them all, once each", async () => {
  const helper = path.join(ROOT, "tests/helpers/friends-geometry.mts");
  assert.ok(fs.existsSync(helper), "the seeds are divided");
  const { seedsOf } = await import("./helpers/friends-geometry.mts");
  const seeds = ["issue-646", "issue-646-2"].flatMap((f) => {
    const share = /seedsOf\((\d+)\)/.exec(fs.readFileSync(path.join(ROOT, `tests/repro/${f}.test.mts`), "utf8"))?.[1];
    return seedsOf(Number(share));
  });
  assert.deepEqual(seeds, Array.from({ length: 60 }, (_, i) => i + 1));
});

test("C5: each run says in its log how long its slowest files took, the slowest first, 10 at most", (t) => {
  const small = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`tests/small-${i}.test.js`, logs(`small-${i}`)]));
  // The slow one takes its time while it loads, before its test starts: that counts too.
  const loads = `const until = Date.now() + 2500;\nwhile (Date.now() < until);\n${logs("slow")}`;
  const { run } = sandbox(t, { ...small, "tests/slow.test.js": loads, "tests/slower.test.js": logs("slower", { ms: 5000, ok: false }) });
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /small-0/, "the tests' own report is still there");
  const lines = r.out.split("\n");
  const from = lines.findIndex((l) => l === "Slowest test files:");
  assert.ok(from >= 0, r.out);
  const said = lines.slice(from + 1).filter((l) => /^ +\d+\.\d s  /.test(l));
  assert.equal(said.length, 10, r.out);
  assert.match(said[0], /^ +\d+\.\d s  tests\/slower\.test\.js$/, "a file that failed too");
  assert.match(said[1], /^ +\d+\.\d s  tests\/slow\.test\.js$/);
});

test("C6: npm test, with no part, runs the same files as all of CI's parts together, each once", () => {
  const whole = listed();
  assert.deepEqual(whole.map((r) => r.concurrency), [4, 1], "the files 4 at a time, then the measured ones");
  assert.deepEqual(filesOf(whole).sort(), partsOf(PARTS).flatMap(filesOf).sort());
  assert.deepEqual(filesOf(whole).sort(), everyFile(), "and they are every unit test file");
  // `npm run coverage` runs them all too, and `make pre-pr` the ones the change chose (#568), whole, with no part.
  const coverage = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.coverage as string;
  assert.match(coverage, /&& NODE_V8_COVERAGE=coverage\/raw\/node npm test && /);
  assert.match(fs.readFileSync(path.join(ROOT, "Makefile"), "utf8"), /\n\tNODE_V8_COVERAGE=coverage\/raw\/node node scripts\/run-selected\.mjs --suite unit \$\(SELECTION\)\n/);
});
