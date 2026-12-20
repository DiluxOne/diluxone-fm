// #568 C8: when the nightly regression on main fails (a test, or the total coverage under its targets), one issue
// labelled nightly-regression says what failed; a later failure adds a comment to it while it is open.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { nightlyIssueAction, parseJUnit, coverageBelow, LABEL } from "../scripts/nightly-issue.mjs";

const ROOT = path.join(import.meta.dirname, "..");

const NODE_JUNIT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testcase name="C1: the band &amp; the scale" time="0.1" classname="test" file="${ROOT}/tests/type-scale.test.js"/>
  <testcase name="C2: it fails" time="0.2" classname="test" file="${ROOT}/tests/strip-layout.test.js">
    <failure type="testCodeFailure" message="secret output here">Error: TOKEN=abc at line 3</failure>
  </testcase>
</testsuites>`;
const PW_JUNIT = `<testsuites><testsuite name="strip.spec.ts" tests="2" failures="1">
<testcase name="the strip shows one line" classname="strip.spec.ts" time="3"><failure message="x">raw</failure></testcase>
<testcase name="passes" classname="strip.spec.ts" time="1"></testcase>
</testsuite></testsuites>`;

test("C8: the failed tests and the coverage under target are read, never a test's raw output", () => {
  const unit = parseJUnit(NODE_JUNIT, ROOT);
  assert.deepEqual(unit, [{ name: "C2: it fails", file: "tests/strip-layout.test.js" }]);
  const e2e = parseJUnit(PW_JUNIT, ROOT);
  assert.deepEqual(e2e, [{ name: "the strip shows one line", file: "strip.spec.ts" }]);
  const below = coverageBelow({ totals: { lines: 88.5, branches: 90 }, target: { lines: 90, branches: 87 } });
  assert.deepEqual(below, ["lines 88.50% < 90%"]);
  assert.deepEqual(coverageBelow(null), []);
});

test("C8: the first failure opens one issue with what failed, the next one comments on it", () => {
  const failures = {
    tests: [{ name: "C2: it fails", file: "tests/strip-layout.test.js" }],
    coverage: ["lines 88.50% < 90%"],
    jobs: ["unit: failure", "coverage: failure"],
    runUrl: "https://github.com/o/r/actions/runs/1",
    date: "2026-12-21",
  };
  const first = nightlyIssueAction([], failures);
  assert.equal(first.action, "create");
  assert.equal(first.label, LABEL);
  assert.match(first.title, /nightly regression/i);
  for (const text of ["tests/strip-layout.test.js", "C2: it fails", "lines 88.50% < 90%", "unit: failure", "https://github.com/o/r/actions/runs/1", "2026-12-21"]) {
    assert.ok(first.body.includes(text), `the body names ${text}`);
  }
  const second = nightlyIssueAction([{ number: 42, title: first.title }], { ...failures, date: "2026-12-22" });
  assert.deepEqual([second.action, second.number], ["comment", 42]);
  assert.match(second.body, /2026-12-22/);
  assert.match(second.body, /tests\/strip-layout\.test\.js/);
  const twoOpen = nightlyIssueAction([{ number: 50, title: "x" }, { number: 42, title: "y" }], failures);
  assert.equal(twoOpen.number, 42, "the oldest open one takes it");
  const none = nightlyIssueAction([], { tests: [], coverage: [], jobs: ["select: failure"], runUrl: "u", date: "d" });
  assert.match(none.body, /no failed test in the reports/);
});

test("C8: the script, with gh on its PATH, opens the issue once and then comments on it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
  try {
    fs.mkdirSync(path.join(dir, "junit"));
    fs.writeFileSync(path.join(dir, "junit", "unit.xml"), NODE_JUNIT);
    fs.writeFileSync(path.join(dir, "junit", "e2e.xml"), PW_JUNIT);
    fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ totals: { lines: 91, branches: 80 }, target: { lines: 90, branches: 87 } }));
    // A fake gh: `issue list` answers from a file; create and comment are recorded, and create makes the issue open.
    fs.writeFileSync(path.join(dir, "open.json"), "[]");
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!/usr/bin/env node
const fs = require("fs"); const d = ${JSON.stringify(dir)}; const a = process.argv.slice(2);
fs.appendFileSync(d + "/calls", JSON.stringify(a) + "\\n");
if (a[0] === "issue" && a[1] === "list") process.stdout.write(fs.readFileSync(d + "/open.json", "utf8"));
if (a[0] === "issue" && a[1] === "create") { fs.writeFileSync(d + "/open.json", JSON.stringify([{ number: 7, title: "t" }])); process.stdout.write("https://github.com/o/r/issues/7\\n"); }
`,
      { mode: 0o755 },
    );
    const run = () =>
      spawnSync(process.execPath, [path.join(ROOT, "scripts/nightly-issue.mjs"), "--junit", path.join(dir, "junit"), "--summary", path.join(dir, "summary.json")], {
        cwd: ROOT,
        encoding: "utf8",
        env: { PATH: `${dir}:${process.env.PATH}`, GH_TOKEN: "tok-secret", RUN_URL: "https://github.com/o/r/actions/runs/9", JOBS: JSON.stringify({ unit: { result: "failure" }, e2e: { result: "failure" }, select: { result: "success" } }) },
      });
    const one = run();
    assert.equal(one.status, 0, one.stderr);
    const two = run();
    assert.equal(two.status, 0, two.stderr);
    const calls = fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) as string[][];
    const creates = calls.filter((c) => c[0] === "issue" && c[1] === "create");
    const comments = calls.filter((c) => c[0] === "issue" && c[1] === "comment");
    assert.equal(creates.length, 1, "one issue");
    assert.equal(comments.length, 1, "the second failure comments");
    assert.equal(comments[0][2], "7");
    const listed = calls.find((c) => c[1] === "list")!;
    assert.ok(listed.includes("--label") && listed.includes(LABEL) && listed.includes("open"));
    const body = creates[0][creates[0].indexOf("--body") + 1];
    assert.match(body, /tests\/strip-layout\.test\.js/);
    assert.match(body, /the strip shows one line/);
    assert.match(body, /branches 80\.00% < 87%/);
    assert.match(body, /unit: failure/);
    assert.ok(creates[0].includes("--label") && creates[0].includes(LABEL));
    const everything = calls.flat().join("\n") + one.stdout + one.stderr + two.stdout + two.stderr;
    assert.doesNotMatch(everything, /tok-secret|TOKEN=abc|secret output/, "no token and no raw test output");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("C8: ci.yml runs the whole regression at night and by hand, and only nightly-report may write the issue", () => {
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /\n  schedule:\n    - cron: "0 6 \* \* \*"\n  workflow_dispatch:\n/);
  assert.match(ci, /\*\) node scripts\/test-select\.mjs --everything --out \.test-selection\/selection\.json ;;/);
  assert.match(ci, /\npermissions:\n  contents: read\n\n/);
  assert.equal(ci.match(/issues: write/g)?.length, 1, "one job may write issues");
  const job = ci.slice(ci.indexOf("\n  nightly-report:\n"));
  assert.match(job, /\n    if: \$\{\{ failure\(\) && \(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) && github\.ref == 'refs\/heads\/main' \}\}\n/);
  assert.match(job, /\n    permissions:\n      contents: read\n      issues: write\n/);
  assert.match(job, /needs: \[current, select, unit, e2e, test, coverage\]/);
  assert.match(job, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(job, /run: node scripts\/nightly-issue\.mjs --junit junit --summary coverage\/summary\.json/);
  assert.doesNotMatch(job, /secrets\./);
  for (const suite of ["unit", "e2e"]) assert.match(ci, new RegExp(`name: junit-${suite}\\n          path: junit/`), `${suite} keeps its JUnit report`);
});
