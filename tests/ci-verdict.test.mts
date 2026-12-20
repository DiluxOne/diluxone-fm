// #568: the required checks `test` and `coverage` always report. `test` passes when the selection was made and every
// suite it chose passed; a suite it did not choose passes. `coverage` passes saying "no test ran" when nothing ran.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { testVerdict, coverageVerdict } from "../scripts/ci-verdict.mjs";
import { selectTests, outputs } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));

// The verdict script as the workflow runs it: the jobs' results and the selection's outputs in its environment.
function cli(kind: string, env: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-verdict-"));
  const out = path.join(dir, "out");
  fs.writeFileSync(out, "");
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/ci-verdict.mjs"), kind], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ...env }, encoding: "utf8" });
  const written = fs.readFileSync(out, "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, log: r.stdout + r.stderr, output: written };
}

// The selection's outputs, as select writes them to $GITHUB_OUTPUT.
const wantedOf = (text: string) => Object.fromEntries(text.trim().split("\n").map((l) => l.split("="))) as Record<string, string>;

test("C5: a change to documentation only runs no suite, and test and coverage pass", () => {
  const sel = selectTests(["AGENTS.md", "docs/SPEC.md", "e2e/README.md"], map);
  assert.equal(sel.all, false);
  assert.deepEqual([sel.unit, sel.e2e], [[], []], "no test is chosen");
  const out = wantedOf(outputs(sel));
  assert.deepEqual(out, { unit: "false", e2e: "false", all: "false" }, "neither suite's job runs");
  const jobs = { select: "success", unit: "skipped", e2e: "skipped", wanted: { unit: false, e2e: false } };
  assert.equal(testVerdict(jobs).ok, true);
  const cov = coverageVerdict(jobs);
  assert.deepEqual([cov.ok, cov.measure], [true, false]);
  assert.match(cov.lines.join("\n"), /no test ran/);
  const env = { SELECT: "success", UNIT: "skipped", E2E: "skipped", WANT_UNIT: out.unit, WANT_E2E: out.e2e };
  const t = cli("test", env);
  assert.equal(t.status, 0, t.log);
  const c = cli("coverage", env);
  assert.equal(c.status, 0, c.log);
  assert.match(c.log, /no test ran/);
  assert.equal(c.output, "measure=false\n");
  // The workflow runs a suite's job only when the selection chose it, and both checks through this script.
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /\n  unit:\n    needs: \[current, select\]\n    if: \$\{\{ needs\.current\.outputs\.current == 'true' && needs\.select\.outputs\.unit == 'true' \}\}\n/);
  assert.match(ci, /\n  e2e:\n    needs: \[current, select\]\n    if: \$\{\{ needs\.current\.outputs\.current == 'true' && needs\.select\.outputs\.e2e == 'true' \}\}\n/);
  assert.match(ci, /run: node scripts\/ci-verdict\.mjs test\n/);
  assert.match(ci, /run: node scripts\/ci-verdict\.mjs coverage\n/);
  assert.doesNotMatch(ci, /\n  push:/, "no run on every push to main");
});
