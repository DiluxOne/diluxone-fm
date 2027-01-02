// #453: the loaded render test burns one busy process per core (it used to time the render on the wall clock). Beside
// the parallel unit run it slowed every other file and read their load as its own (71% against a 70% bound on docs-only
// pull requests, a `test` job cancelled at its 30-minute limit). It runs alone, in a second `node --test` after the
// parallel one (scripts/unit-tests.mjs), and no file of the parallel run loads the machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const LOADED = "tests/music-render-load.test.cjs";
// The runs of `npm test`, in order, each only once the one before has passed (tests/unit-parts.test.mts runs them).
async function runs(): Promise<{ concurrency: number; files: string[] }[]> {
  const script = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.test;
  assert.equal(script, "node scripts/unit-tests.mjs");
  const { plan } = await import("../scripts/unit-tests.mjs");
  return plan(fs.globSync("tests/**/*.test.{js,cjs,mjs,mts,ts}", { cwd: ROOT }).map((f) => f.split(path.sep).join("/")));
}

// A busy loop: a worker or a child process started on an endless loop given as a string, or the render-load helper's
// `burn`, which starts them.
const BUSY = [/["'`]\s*(for\s*\(\s*;\s*;\s*\)|while\s*\(\s*(true|1)\s*\))\s*\{\s*\}?\s*["'`]/, /\bburn\s*\(/, /helpers\/render-load/];

test("C2: `npm test` runs the loaded render test in a run of its own, after the parallel one, one file at a time", async () => {
  const [parallel, loaded, ...rest] = await runs();
  assert.deepEqual(rest, [], "npm test has more than two runs");
  assert.ok(parallel.concurrency > 1, "the first run is the parallel one");
  assert.equal(loaded.concurrency, 1, "the second run runs one file at a time");
  assert.equal(loaded.files.at(-1), LOADED, "the second run runs the loaded test, last");
});

test("C2: the parallel run does not hold the loaded test, and no file of it starts busy workers", async () => {
  const [{ files }] = await runs();
  assert.ok(files.length > 0, "the parallel run has files");
  assert.ok(!files.includes(LOADED), `the parallel run holds ${LOADED}`);
  const busy = files
    .filter((f) => f !== "tests/suite-isolation.test.mts")
    .filter((f) => BUSY.some((re) => re.test(fs.readFileSync(path.join(ROOT, f), "utf8"))));
  assert.deepEqual(busy, [], "parallel test files that load the machine");
});

// C4 (#453): the `test` job no longer runs longer than before #433. Beside three other files on a runner with few
// cores, the render-cost budget (every preset's demo rendered, its CPU time inflated past the budget, tried again and
// waiting for a quiet machine) became the parallel run's longest file, 11 minutes of a 17-minute run. The files that
// render every preset run after the parallel one, one at a time, where nothing inflates them.
const RENDERS = ["tests/music-render-cost.test.cjs", LOADED];
const rendersEveryPreset = (source: string) => /\bof PRESETS\b/.test(source) && /renderCost\.measure|helpers\/render-load/.test(source);

test("C4: the files that render every preset run after the parallel run, one at a time", async () => {
  const [{ files }, alone] = await runs();
  assert.deepEqual(alone, { concurrency: 1, files: RENDERS }, "the second run is the render files, one at a time");
  const rendering = files.filter((f) => rendersEveryPreset(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(rendering, [], "parallel test files that render every preset");
  for (const f of RENDERS) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
});

// #568: the chosen tests run through scripts/run-selected.mjs, which keeps npm test's two runs: a chosen render test
// still runs alone, after the parallel run, and every suite is npm test's own commands.
import { unitCommands, unitRuns, e2eArgs } from "../scripts/run-selected.mjs";

test("#568: run-selected keeps the render tests alone after the parallel run, and runs npm test's commands for every suite", () => {
  const all = unitCommands({ all: true, unit: [], e2e: [] }, script(), "");
  assert.deepEqual(all, [
    ["--test", "--test-concurrency=4", "tests/**/*.test.{js,mts}"],
    ["--test", "--test-concurrency=1", ...RENDERS],
  ]);
  const some = unitCommands({ all: false, unit: [LOADED, "tests/mode.test.mts", "tests/sheet.test.js"], e2e: [] }, script(), "/tmp/j");
  assert.equal(some.length, 2);
  assert.deepEqual(some[0].slice(-2), ["tests/mode.test.mts", "tests/sheet.test.js"]);
  assert.ok(some[0].includes("--test-reporter=junit") && some[0].includes("--test-reporter-destination=/tmp/j/unit.xml"));
  assert.deepEqual(some[1].slice(-1), [LOADED]);
  assert.ok(some[1].includes("--test-concurrency=1"));
  assert.deepEqual(unitCommands({ all: false, unit: [], e2e: ["e2e/strip.spec.ts"] }, script(), ""), []);
  assert.deepEqual(e2eArgs({ all: true, unit: [], e2e: [] }), ["test"]);
  assert.deepEqual(e2eArgs({ all: false, unit: [], e2e: ["e2e/strip.spec.ts"] }), ["test", "e2e/strip.spec.ts"]);
  assert.equal(e2eArgs({ all: false, unit: ["tests/mode.test.mts"], e2e: [] }), null);
});

// CodeQL's js/redos on the pull request: these scripts took a backtracking pattern exponential time to refuse.
test("#568: run-selected refuses a test script that is not npm test's two runs, however long", () => {
  const parallel = 'node --test --test-concurrency=4 "tests/**/*.test.{js,mts}"';
  const alone = "node --test --test-concurrency=1";
  assert.deepEqual(unitRuns(script()).alone, RENDERS);
  const code = `import { unitRuns } from ${JSON.stringify(new URL("../scripts/run-selected.mjs", import.meta.url).href)};
    for (const s of JSON.parse(process.argv[1])) { try { unitRuns(s); console.log("taken"); } catch (err) { console.log(/^npm test's script is not the two runs/.test(err.message) ? "refused" : err.message); } }`;
  const bad = [
    `${parallel} && ${alone} ${"!.test.0".repeat(200)}!`,
    `${parallel} && ${alone} !.test.${"00!.test.".repeat(200)}!`,
    `${parallel} && ${alone}`,
    `${parallel} && ${alone} --watch tests/a.test.cjs`,
    `${parallel} && ${alone} tests/a.test.cjs tests/b.mjs`,
    `${parallel} && ${alone} tests/a.test.cjs && echo more`,
    parallel,
  ];
  // In a process of its own: a pattern that backtracks holds the thread, and only killing it ends the wait.
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, JSON.stringify(bad)], { encoding: "utf8", timeout: 20_000 });
  assert.equal(r.signal, null, "it answers at once");
  assert.deepEqual(r.stdout.trim().split("\n"), bad.map(() => "refused"), r.stderr);
});
