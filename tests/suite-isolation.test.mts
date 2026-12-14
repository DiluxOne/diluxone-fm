// #453: the loaded render test burns one busy thread per core and times a render on the wall clock. Beside the
// parallel unit run it slowed every other file and read their load as its own (71% against a 70% bound on docs-only
// pull requests, a `test` job cancelled at its 30-minute limit). It runs alone, in a second `node --test` after the
// parallel one, and no file of the parallel run loads the machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const LOADED = "tests/music-render-load.test.cjs";
const script = () => JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.test as string;
// The `test` script's commands, in order, joined by `&&` (each runs only once the one before has passed).
const runs = () => script().split("&&").map((s) => s.trim());
const parallelGlob = (run: string) => {
  const m = /"([^"]*\*[^"]*)"/.exec(run);
  assert.ok(m, `the parallel run names no quoted glob: ${run}`);
  return m[1];
};
const parallelFiles = (glob: string) => fs.globSync(glob, { cwd: ROOT }).map((f) => f.split(path.sep).join("/"));

// A busy thread: a worker started on an endless loop, or the render-load helper's `burn`, which starts them.
const BUSY = [/new\s+Worker\s*\(\s*["'`]\s*(for\s*\(\s*;\s*;\s*\)|while\s*\(\s*(true|1)\s*\))/, /\bburn\s*\(/, /helpers\/render-load/];

test("C2: the `test` script runs the loaded render test in its own node --test, after the parallel one", () => {
  const [parallel, loaded, ...rest] = runs();
  assert.deepEqual(rest, [], `the test script has more than two runs: ${script()}`);
  assert.match(parallel ?? "", /^node --test --test-concurrency=\d+ "/, `the first run is the parallel one: ${parallel}`);
  assert.equal(loaded, `node --test ${LOADED}`, "the second run is the loaded test alone, with no concurrency flag");
});

test("C2: the parallel glob does not match the loaded test, and no file it matches starts busy workers", () => {
  const glob = parallelGlob(runs()[0]);
  const files = parallelFiles(glob);
  assert.ok(files.includes("tests/music-render-cost.test.js"), `the parallel glob ${glob} still runs the render-cost budget`);
  assert.ok(!files.includes(LOADED), `the parallel glob ${glob} matches ${LOADED}`);
  const busy = files
    .filter((f) => f !== "tests/suite-isolation.test.mts")
    .filter((f) => BUSY.some((re) => re.test(fs.readFileSync(path.join(ROOT, f), "utf8"))));
  assert.deepEqual(busy, [], "parallel test files that load the machine");
});
