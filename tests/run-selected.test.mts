// #568 with #644 and #695: each of the e2e job's 3 parts runs its share of the chosen specs (scripts/run-selected.mjs
// passes --shard=<part>/<total> to Playwright), and each of the unit job's 4 its share of the chosen unit tests (it
// passes --part=<part>/<total> to scripts/unit-tests.mjs). With fewer tests than parts, a part with nothing to run
// passes and says so, and the coverage gate does not fail for the data that part never wrote.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { e2eArgs, listedNone, unitArgs } from "../scripts/run-selected.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SPEC = "e2e/strip.spec.ts";

test("the part reaches Playwright as --shard, with every suite and with a chosen list", () => {
  assert.deepEqual(e2eArgs({ all: true, unit: [], e2e: [] }, "2/3"), ["test", "--shard=2/3"]);
  assert.deepEqual(e2eArgs({ all: false, unit: [], e2e: [SPEC, "e2e/vote.spec.ts"] }, "3/3"), ["test", SPEC, "e2e/vote.spec.ts", "--shard=3/3"]);
  assert.deepEqual(e2eArgs({ all: true, unit: [], e2e: [] }), ["test"], "no part: the whole suite, as make pre-pr runs it");
  assert.equal(e2eArgs({ all: false, unit: ["tests/mode.test.mts"], e2e: [] }, "1/3"), null, "no spec chosen: nothing runs in any part");
  for (const bad of ["", "0/3", "4/3", "3", "1/3 --grep x", "a/b"]) {
    assert.throws(() => e2eArgs({ all: true, unit: [], e2e: [] }, bad), /not a part/, `--shard=${bad}`);
  }
});

test("a listing says a part is empty only when Playwright counted no test in it", () => {
  assert.equal(listedNone("Listing tests:\nTotal: 0 tests in 0 files\n"), true);
  assert.equal(listedNone("Listing tests:\n  strip.spec.ts:1:1 › a\nTotal: 10 tests in 1 file\n"), false);
  assert.equal(listedNone("Error: No tests found.\n"), false, "no count: the part runs, and Playwright says what is wrong");
});

test("the part reaches the unit tests' script as --part, with every suite and with a chosen list", () => {
  const chosen = ["tests/mode.test.mts", "tests/sheet.test.js"];
  assert.deepEqual(unitArgs({ all: true, unit: [], e2e: [] }, "2/4"), ["scripts/unit-tests.mjs", "--part=2/4"]);
  assert.deepEqual(unitArgs({ all: false, unit: chosen, e2e: [] }, "3/4"), ["scripts/unit-tests.mjs", "--part=3/4", ...chosen]);
  assert.equal(unitArgs({ all: false, unit: [], e2e: [SPEC] }, "1/4"), null, "no unit test chosen: nothing runs in any part");
});

// The script as each of the unit job's parts runs it, in a folder of its own with one small test.
test("the unit job's parts run each chosen test once; a part left with none passes, says so and leaves its marker", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "unit-selected-")));
  try {
    for (const d of ["scripts", "tests"]) fs.mkdirSync(path.join(dir, d));
    for (const f of ["run-selected.mjs", "unit-tests.mjs", "slowest-files.mjs"]) fs.copyFileSync(path.join(ROOT, "scripts", f), path.join(dir, "scripts", f));
    for (const n of ["a", "b"]) fs.writeFileSync(path.join(dir, `tests/${n}.test.cjs`), `require("node:test")("it is ${n}", () => { if (process.env.BREAK) throw new Error("no"); });\n`);
    fs.writeFileSync(path.join(dir, "selection.json"), JSON.stringify({ all: false, unit: ["tests/a.test.cjs"], e2e: [] }));
    const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
    const run = (share: string, extra: Record<string, string> = {}) => {
      const r = spawnSync(process.execPath, [path.join(dir, "scripts/run-selected.mjs"), "--suite", "unit", "selection.json", share], {
        cwd: dir, env: { ...rest, NODE_V8_COVERAGE: "coverage/raw/node", FM_JUNIT_DIR: "junit", ...extra }, encoding: "utf8", timeout: 50_000,
      });
      return { status: r.status, log: r.stdout + r.stderr };
    };
    const one = run("--part=1/2");
    assert.equal(one.status, 0, one.log);
    assert.match(one.log, /it is a/);
    assert.doesNotMatch(one.log, /it is b/, "a test that was not chosen does not run");
    const two = run("--part=2/2");
    assert.equal(two.status, 0, two.log);
    assert.match(two.log, /part 2 of 2: no test file/);
    assert.deepEqual(fs.readdirSync(path.join(dir, "coverage/raw/parts")).sort(), ["unit-1-of-2.json", "unit-2-of-2.json"]);
    assert.deepEqual(fs.readdirSync(path.join(dir, "junit")), ["unit-1.xml"], "a JUnit report named by its part");
    assert.match(fs.readFileSync(path.join(dir, "junit/unit-1.xml"), "utf8"), /it is a/);
    assert.equal(run("--part=1/2", { BREAK: "1" }).status, 1, "a chosen test that fails fails its part");
    assert.equal(run("--part=3/2").status, 1, "a part that is not one fails");
    assert.equal(run("--shard=1/2").status, 1, "the unit tests take a --part, not a --shard");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The script as the e2e job runs it, for parts Playwright gives no test: no browser starts.
function part(e2e: string[], shard: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-selected-"));
  const file = path.join(dir, "selection.json");
  fs.writeFileSync(file, JSON.stringify({ all: false, unit: [], e2e }));
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/run-selected.mjs"), "--suite", "e2e", file, `--shard=${shard}`], { cwd: ROOT, encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, log: r.stdout + r.stderr };
}

test("with fewer specs than parts, a part with nothing to run passes and says so", () => {
  const empty = part([SPEC], "3/3");
  assert.equal(empty.status, 0, empty.log);
  assert.match(empty.log, /e2e: none of the 1 chosen spec\(s\) falls in part 3\/3, nothing runs/);
  assert.equal(part(["e2e/not-there.spec.ts"], "3/3").status, 1, "a chosen spec that does not exist still fails");
  assert.equal(part([SPEC], "4/3").status, 1, "a part that is not one fails");
});

// A small copy of the report's own files, with a source file of its own, so the repository's coverage/ is not touched.
test("coverage gates what the other parts measured when an E2E part wrote no data, and asks for the unit parts only when unit tests were chosen", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coverage-parts-")));
  try {
    for (const d of ["scripts", "controller"]) fs.mkdirSync(path.join(dir, d));
    for (const f of ["scripts/coverage-report.mjs", "scripts/changed-coverage.mjs"]) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
    fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ type: "module" }));
    fs.writeFileSync(path.join(dir, "coverage.config.json"), JSON.stringify({ include: ["controller/**/*.ts"], exclude: [], target: { lines: 90, branches: 87 }, enforce: true }));
    fs.writeFileSync(path.join(dir, "controller/a.ts"), "export function a(): number {\n  return 1;\n}\na();\n");
    // Only one suite's data: no coverage/raw/browser, and nothing of the empty part.
    const ran = spawnSync(process.execPath, [path.join(dir, "controller/a.ts")], { cwd: dir, env: { ...process.env, NODE_V8_COVERAGE: path.join(dir, "coverage/raw/node") }, encoding: "utf8" });
    assert.equal(ran.status, 0, ran.stderr);
    // The report empties coverage/, so each one starts from a copy of the raw data.
    fs.cpSync(path.join(dir, "coverage"), path.join(dir, "kept"), { recursive: true });
    const report = (selection: object, markers: string[]) => {
      fs.rmSync(path.join(dir, "coverage"), { recursive: true });
      fs.cpSync(path.join(dir, "kept"), path.join(dir, "coverage"), { recursive: true });
      if (markers.length) fs.mkdirSync(path.join(dir, "coverage/raw/parts"));
      for (const m of markers) fs.writeFileSync(path.join(dir, "coverage/raw/parts", m), "{}\n");
      fs.writeFileSync(path.join(dir, "selection.json"), JSON.stringify({ changedLines: { "controller/a.ts": [1, 2, 3, 4] }, ...selection }));
      const r = spawnSync(process.execPath, [path.join(dir, "scripts/coverage-report.mjs"), "--scope", "changed", "--selection", "selection.json"], { cwd: dir, encoding: "utf8" });
      return { status: r.status, log: r.stdout + r.stderr };
    };
    const both = { all: false, unit: ["tests/a.test.mts"], e2e: [SPEC] };
    const r = report(both, ["unit-1-of-2.json", "unit-2-of-2.json"]);
    assert.equal(r.status, 0, r.log);
    assert.match(r.log, /controller\/a\.ts/);
    const specs = report({ all: false, unit: [], e2e: [SPEC] }, []);
    assert.equal(specs.status, 0, `only E2E specs chosen: no unit part ran, so none is missing\n${specs.log}`);
    for (const selection of [both, { all: true, unit: [], e2e: [] }]) {
      const missing = report(selection, ["unit-1-of-2.json"]);
      assert.equal(missing.status, 1, missing.log);
      assert.match(missing.log, /no coverage from part 2 of 2 of the unit tests/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // In CI the empty part's upload warns when it has no file, and coverage downloads whatever parts there are.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.doesNotMatch(ci, /if-no-files-found: error/);
});
