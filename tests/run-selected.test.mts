// #568 with #644: each of the e2e job's 3 parts runs its share of the chosen specs (scripts/run-selected.mjs passes
// --shard=<part>/<total> to Playwright). With fewer specs than parts, a part with nothing to run passes and says so,
// and the coverage gate does not fail for the data that part never wrote.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { e2eArgs, listedNone } from "../scripts/run-selected.mjs";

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
test("coverage gates what the other parts measured when one part wrote no data", () => {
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
    fs.writeFileSync(path.join(dir, "selection.json"), JSON.stringify({ all: false, unit: ["tests/a.test.mts"], e2e: [SPEC], changedLines: { "controller/a.ts": [1, 2, 3, 4] } }));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/coverage-report.mjs"), "--scope", "changed", "--selection", "selection.json"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /controller\/a\.ts/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // In CI the empty part's upload warns when it has no file, and coverage downloads whatever parts there are.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.doesNotMatch(ci, /if-no-files-found: error/);
});
