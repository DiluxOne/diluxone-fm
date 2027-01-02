// #568 C7: on a change, the coverage check gates only the executable lines the change adds or modifies, by the tests
// that ran, at coverage.config.json's targets: lines always, branches when those lines hold any. It names the lines.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { changedCoverage, parseLcov } from "../scripts/changed-coverage.mjs";
import { changeSince, parseChangedLines } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const target = JSON.parse(fs.readFileSync(path.join(ROOT, "coverage.config.json"), "utf8")).target;

// controller/a.ts: lines 1-10 executable, 1-5 run, 6-10 never; a branch on line 3 taken one way only.
// scene/b.js: lines 1-4 executable and run, line 2 with two branches both taken.
const LCOV = [
  "TN:",
  "SF:controller/a.ts",
  ...Array.from({ length: 10 }, (_, i) => `DA:${i + 1},${i < 5 ? 3 : 0}`),
  "BRDA:3,0,0,2",
  "BRDA:3,0,1,0",
  "end_of_record",
  "TN:",
  `SF:${path.join(ROOT, "scene/b.js")}`,
  "DA:1,1",
  "DA:2,1",
  "DA:3,1",
  "DA:4,1",
  "BRDA:2,0,0,1",
  "BRDA:2,0,1,-",
  "end_of_record",
  "",
].join("\n");

test("C7: changed lines the tests did not run fail the check, which names them", () => {
  const parsed = parseLcov(LCOV, ROOT);
  assert.deepEqual(Object.keys(parsed).sort(), ["controller/a.ts", "scene/b.js"], "paths are repository-relative");
  const v = changedCoverage(LCOV, { "controller/a.ts": [4, 5, 6, 7, 11], "docs/x.md": [1] }, target, ROOT);
  assert.equal(v.ok, false);
  assert.deepEqual(v.uncovered, ["controller/a.ts:6", "controller/a.ts:7"], "line 11 is not executable, the doc is not source");
  assert.deepEqual([v.lines.covered, v.lines.total], [2, 4]);
  const log = v.report.join("\n");
  assert.match(log, /controller\/a\.ts:6/);
  assert.match(log, /controller\/a\.ts:7/);
  assert.match(log, new RegExp(`lines 50\\.00% < ${target.lines}%`));
});

test("C7: covered lines pass; branches count when the changed lines hold any, else only the lines target", () => {
  const covered = changedCoverage(LCOV, { "controller/a.ts": [1, 2, 4, 5] }, target, ROOT);
  assert.equal(covered.ok, true, covered.report.join("\n"));
  assert.equal(covered.branches.total, 0, "no branch on those lines: only the lines target");
  const branch = changedCoverage(LCOV, { "controller/a.ts": [1, 2, 3, 4, 5] }, target, ROOT);
  assert.equal(branch.lines.covered, 5);
  assert.deepEqual([branch.branches.covered, branch.branches.total], [1, 2]);
  assert.equal(branch.ok, false, "a branch taken one way only, 50% under the branches target");
  assert.deepEqual(branch.uncoveredBranches, ["controller/a.ts:3"]);
  assert.match(branch.report.join("\n"), /branches 50\.00% </);
  const absolute = changedCoverage(LCOV, { "scene/b.js": [2] }, target, ROOT);
  assert.equal(absolute.ok, false, "an lcov path written absolute still matches; '-' is a branch never taken");
  assert.deepEqual(absolute.uncoveredBranches, ["scene/b.js:2"]);
});

test("C7: with no executable changed line (a CSS-only change) the check passes and says so", () => {
  for (const changed of [{}, { "scene/styles.css": [1, 2, 3] }, { "controller/a.ts": [42] }]) {
    const v = changedCoverage(LCOV, changed, target, ROOT);
    assert.equal(v.ok, true);
    assert.match(v.report.join("\n"), /no executable changed line/);
  }
});

test("C7: coverage-report.mjs --scope changed passes saying no test ran when the selection chose none", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "changed-cov-"));
  const sel = path.join(dir, "selection.json");
  fs.writeFileSync(sel, JSON.stringify({ all: false, unit: [], e2e: [], why: {}, changedLines: { "AGENTS.md": [1] } }));
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/coverage-report.mjs"), "--scope", "changed", "--selection", sel], { cwd: ROOT, encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /no test ran/);
  const bad = spawnSync(process.execPath, [path.join(ROOT, "scripts/coverage-report.mjs"), "--scope", "changed"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(bad.status, 1, "the changed scope needs the selection");
  assert.match(bad.stderr, /--selection/);
});

test("C7: a changed line that looks like a diff header stays a line, and a path outside ASCII or with a space keeps its name", async () => {
  const diff = ["--- a/scene/a.js", "+++ b/scene/a.js", "@@ -2 +2,2 @@", "-x", "+++ counter;", "+y", "@@ -9,0 +11 @@", "+z", ""].join("\n");
  assert.deepEqual(parseChangedLines(diff), { "scene/a.js": [2, 3, 11] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "changed-lines-"));
  try {
    const git = (...args: string[]) => {
      const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    git("init", "-q");
    for (const [k, v] of [["user.email", "t@example.invalid"], ["user.name", "t"], ["commit.gpgsign", "false"], ["diff.mnemonicPrefix", "true"]]) git("config", k, v);
    fs.writeFileSync(path.join(dir, "ñandú.js"), "a\n");
    fs.writeFileSync(path.join(dir, "two words.js"), "a\n");
    git("add", "-A");
    git("commit", "-q", "-m", "a");
    fs.writeFileSync(path.join(dir, "ñandú.js"), "a\nb\n");
    fs.writeFileSync(path.join(dir, "two words.js"), "a\nb\n");
    const change = await changeSince(dir, git("rev-parse", "HEAD"), { worktree: true });
    assert.deepEqual(change, { paths: ["two words.js", "ñandú.js"], changedLines: { "two words.js": [2], "ñandú.js": [2] } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
