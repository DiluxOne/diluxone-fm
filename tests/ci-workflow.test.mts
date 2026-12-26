// CI runs the unit tests and the end-to-end suite as two jobs at the same time (issue #483), the coverage job
// merges both raw coverages, and the check names branch protection expects keep reporting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { e2eWorkers } from "../playwright.config.ts";

const ci = fs.readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

// The workflow's top-level jobs, by name, each as the text of its block (read as text: no YAML dependency).
function jobs(text: string): Map<string, string> {
  const body = text.split(/\njobs:\n/)[1] ?? "";
  const found = new Map<string, string>();
  for (const block of body.split(/\n(?=  [A-Za-z0-9_-]+:\s*\n)/)) {
    const name = block.match(/^\s*([A-Za-z0-9_-]+):\s*\n/)?.[1];
    if (name) found.set(name, block);
  }
  return found;
}

// A job block's steps, each as its own text.
function steps(job: string): string[] {
  return job.split(/\n(?=      - )/).slice(1);
}

function needs(job: string): string[] {
  const line = job.match(/\n    needs:\s*(.+)\n/)?.[1]?.trim() ?? "";
  return line.replace(/[[\]]/g, "").split(",").map((s) => s.trim()).filter(Boolean);
}

function job(name: string): string {
  const block = jobs(ci).get(name);
  assert.ok(block, `ci.yml has a job named ${name}`);
  return block;
}

function uploadStep(block: string, artifact: string): string | undefined {
  return steps(block).find((s) => /uses: actions\/upload-artifact@/.test(s) && new RegExp(`\\n\\s*name: ${artifact}\\s*\\n`).test(s));
}

test("the job reader splits a workflow into its top-level jobs and their steps", () => {
  const sample = "name: x\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: one\n      - run: two\n  b:\n    needs: [a, c]\n    steps:\n      - run: three\n";
  const found = jobs(sample);
  assert.deepEqual([...found.keys()], ["a", "b"]);
  assert.equal(steps(found.get("a")!).length, 2);
  assert.deepEqual(needs(found.get("b")!), ["a", "c"]);
  assert.deepEqual(needs(found.get("a")!), []);
  assert.deepEqual(needs("  c:\n    needs: a\n"), ["a"]);
});

test("unit and e2e are separate jobs with no needs between them (C1)", () => {
  const unit = job("unit");
  const e2e = job("e2e");
  assert.ok(!needs(unit).includes("e2e"), "unit does not wait for e2e");
  assert.ok(!needs(e2e).includes("unit"), "e2e does not wait for unit");
});

test("unit runs npm test with Node's coverage and not the e2e suite (C1)", () => {
  const unit = job("unit");
  const run = steps(unit).find((s) => /\n?\s*run: npm test\s*\n/.test(s));
  assert.ok(run, "unit runs npm test");
  assert.match(run, /NODE_V8_COVERAGE: coverage\/raw\/node/);
  assert.doesNotMatch(unit, /npm run e2e|playwright/);
});

test("e2e installs Chromium and runs npm run e2e with coverage (C1)", () => {
  const e2e = job("e2e");
  assert.match(e2e, /run: npx playwright install --with-deps chromium/);
  const run = steps(e2e).find((s) => /run: npm run e2e\s*\n/.test(s));
  assert.ok(run, "e2e runs npm run e2e");
  assert.match(run, /COVERAGE: "1"/);
  assert.match(run, /NODE_V8_COVERAGE: coverage\/raw\/node/);
  assert.doesNotMatch(e2e, /run: npm test/);
});

test("each suite uploads its raw coverage under its own name, e2e also the Playwright report (C1)", () => {
  const unitUpload = uploadStep(job("unit"), "coverage-raw-unit");
  const e2eUpload = uploadStep(job("e2e"), "coverage-raw-e2e");
  assert.ok(unitUpload, "unit uploads coverage-raw-unit");
  assert.ok(e2eUpload, "e2e uploads coverage-raw-e2e");
  for (const step of [unitUpload, e2eUpload]) {
    assert.match(step, /path: coverage\/raw\/\s*\n/);
    assert.match(step, /if: \$\{\{ !cancelled\(\) \}\}/);
  }
  const report = uploadStep(job("e2e"), "playwright-report");
  assert.ok(report, "e2e uploads playwright-report");
  assert.match(report, /playwright-report\//);
  assert.match(report, /test-results\//);
  assert.doesNotMatch(ci, /name: coverage-raw\s*\n/, "the old single artifact name is gone");
});

test("coverage needs both suites, merges both raw coverages and applies the same gate (C1)", () => {
  const coverage = job("coverage");
  assert.deepEqual(needs(coverage).sort(), ["current", "e2e", "unit"]);
  assert.match(coverage, /\n    if: \$\{\{ !cancelled\(\) && /);
  const download = steps(coverage).find((s) => /uses: actions\/download-artifact@/.test(s));
  assert.ok(download, "coverage downloads the artifacts");
  assert.match(download, /pattern: coverage-raw-\*/);
  assert.match(download, /merge-multiple: true/);
  assert.match(download, /path: coverage\/raw\//);
  assert.doesNotMatch(download, /\n\s*name:/, "by pattern, not one name");
  assert.doesNotMatch(download, /run-id:/, "only this run's artifacts");
  assert.match(coverage, /run: npm run coverage:report/);
  const config = JSON.parse(fs.readFileSync(new URL("../coverage.config.json", import.meta.url), "utf8"));
  assert.deepEqual(config.target, { lines: 90, branches: 87 });
  assert.equal(config.enforce, true);
});

// #580: the suites' jobs may run up to 60 minutes, every other job up to 30, and every job has a limit.
const SUITE_JOBS = new Set(["unit", "e2e"]);

function timeoutMinutes(block: string): number | undefined {
  const minutes = block.match(/\n    timeout-minutes:\s*(\d+)\s*(\n|$)/)?.[1];
  return minutes === undefined ? undefined : Number(minutes);
}

// One message per job with no limit or with one over its bound, each naming its job.
function timeoutProblems(text: string): string[] {
  const problems: string[] = [];
  for (const [name, block] of jobs(text)) {
    const minutes = timeoutMinutes(block);
    if (minutes === undefined) problems.push(`${name} has no timeout-minutes`);
    else if (SUITE_JOBS.has(name) && minutes > 60) problems.push(`${name}'s timeout ${minutes} is over 60`);
    else if (!SUITE_JOBS.has(name) && minutes > 30) problems.push(`${name}'s timeout ${minutes} is over 30`);
  }
  return problems;
}

test("#580 C1: unit and e2e have a limit of 60 minutes, every other job one of 30 or less", () => {
  const all = jobs(ci);
  assert.ok(all.size >= 3, "ci.yml has its jobs");
  assert.equal(timeoutMinutes(job("unit")), 60, "unit's timeout-minutes is 60");
  assert.equal(timeoutMinutes(job("e2e")), 60, "e2e's timeout-minutes is 60");
  assert.deepEqual(timeoutProblems(ci), []);
});

test("#580 C2: a job with no limit, or one over its bound, fails the check and is named", () => {
  const head = "name: x\njobs:\n";
  const job = (name: string, minutes?: number) =>
    `  ${name}:\n    runs-on: x\n${minutes === undefined ? "" : `    timeout-minutes: ${minutes}\n`}    steps:\n      - run: one\n`;
  assert.deepEqual(timeoutProblems(head + job("lint")), ["lint has no timeout-minutes"]);
  assert.deepEqual(timeoutProblems(head + job("unit", 60) + job("e2e")), ["e2e has no timeout-minutes"]);
  assert.deepEqual(timeoutProblems(head + job("unit", 61)), ["unit's timeout 61 is over 60"]);
  assert.deepEqual(timeoutProblems(head + job("coverage", 31)), ["coverage's timeout 31 is over 30"]);
  assert.deepEqual(timeoutProblems(head + job("unit", 60) + job("e2e", 60) + job("test", 30)), []);
  const unit = jobs(ci).get("unit")!;
  const altered = ci.replace(unit, unit.replace(/\n    timeout-minutes:.*\n/, "\n"));
  assert.notEqual(altered, ci, "the copy drops unit's limit");
  assert.deepEqual(timeoutProblems(altered), ["unit has no timeout-minutes"]);
});

test("npm test and npm run e2e each run once, whole, with nothing skipped (C2)", () => {
  assert.equal(ci.match(/\brun: npm test\s*\n/g)?.length, 1, "npm test runs once");
  assert.equal(ci.match(/\brun: npm run e2e\s*\n/g)?.length, 1, "npm run e2e runs once");
  assert.doesNotMatch(ci, /--grep|--shard|--test-name-pattern|--test-skip-pattern|continue-on-error|\bskip\b/);
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(
    pkg.scripts.test,
    'node --test --test-concurrency=4 "tests/**/*.test.{js,mts}" && node --test --test-concurrency=1 tests/music-render-cost.test.cjs tests/music-render-load.test.cjs',
  );
  assert.equal(pkg.scripts.e2e, "playwright test");
});

test("the required checks test and coverage still report, test only when both suites passed (C3)", () => {
  job("coverage");
  const gate = job("test");
  assert.deepEqual(needs(gate).sort(), ["current", "e2e", "unit"]);
  assert.match(gate, /\n    if: \$\{\{ !cancelled\(\) && /);
  assert.doesNotMatch(gate, /actions\/checkout|secrets\./, "it checks out nothing and reads no secret");
  assert.match(gate, /needs\.unit\.result/);
  assert.match(gate, /needs\.e2e\.result/);
  const run = gate.match(/\n\s*run: \|\n([\s\S]*)$/)?.[1] ?? "";
  assert.match(run, /exit 1/, "it fails when a suite did not pass");
  // The step's own logic, run in a shell for each pair of results: only success and success pass.
  const script = run.replace(/^ {10}/gm, "");
  for (const [unit, e2e, ok] of [
    ["success", "success", true],
    ["failure", "success", false],
    ["success", "cancelled", false],
    ["skipped", "success", false],
    ["success", "failure", false],
  ] as const) {
    const env = { ...process.env, UNIT: unit, E2E: e2e };
    const result = spawnSync("bash", ["-e", "-c", script], { env, encoding: "utf8" });
    assert.equal(result.status === 0, ok, `unit ${unit}, e2e ${e2e}`);
  }
});

test("#495 C1: unit installs the PipeWire client library node-web-audio-api 2.3.x loads, before npm test, and only unit does", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.devDependencies["node-web-audio-api"], /^\^?2\.3\.\d+$/, "node-web-audio-api is 2.3.x");
  const unitSteps = steps(job("unit"));
  const install = unitSteps.findIndex((s) => /\brun: .*apt-get install\b.*\blibpipewire-0\.3-0(t64)?\b/.test(s));
  const run = unitSteps.findIndex((s) => /\n?\s*run: npm test\s*\n/.test(s));
  assert.ok(install >= 0, "unit installs libpipewire-0.3-0 through apt-get");
  assert.ok(install < run, "the library is installed before npm test");
  const step = unitSteps[install];
  assert.match(step, /sudo apt-get update -q && sudo apt-get install -yq --no-install-recommends libpipewire-0\.3-0t64/);
  assert.doesNotMatch(step, /https?:\/\/|secrets\.|\$\{\{/, "nothing fetched by URL, no secret, no expression in the shell");
  for (const name of ["e2e", "coverage"]) assert.doesNotMatch(job(name), /pipewire/, `${name} does not install it`);
  assert.match(ci, /\npermissions:\s*\n\s+contents: read\s*\n/, "the workflow's permissions stay read-only");
});

// #547: one `ci` run of this repository at a time, the others queued and never cancelled for waiting. The checks read a
// workflow's text, so they run on the real ci.yml and on altered copies of it alike.

// The top-level `concurrency` block's text (its indented lines), or "" when there is none.
function topConcurrency(text: string): string {
  return text.match(/\nconcurrency:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)*)/)?.[1] ?? "";
}

function key(block: string, name: string): string | undefined {
  return block.match(new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, "m"))?.[1];
}

// What lets two runs of ci.yml go at once (C1): a group that differs between runs, no queue, a job's own lane, or the
// suites not gated on the `current` job.
function laneProblems(text: string): string[] {
  const problems: string[] = [];
  const lane = topConcurrency(text);
  const group = key(lane, "group");
  if (!group) problems.push("no top-level concurrency group");
  else if (/github\.(ref|head_ref|run_id|run_number|run_attempt|sha|event|actor|job|workflow_ref)|head_ref|run_id|run_number|\bsha\b/.test(group)) {
    problems.push(`the group ${group} differs between runs`);
  }
  if (key(lane, "queue") !== "max") problems.push("the group has no queue: max");
  const all = jobs(text);
  for (const [name, block] of all) if (/\n    concurrency:/.test(block)) problems.push(`${name} declares its own concurrency`);
  for (const name of ["unit", "e2e"]) {
    const block = all.get(name);
    if (!block) { problems.push(`no ${name} job`); continue; }
    if (!needs(block).includes("current")) problems.push(`${name} does not need current`);
    if (!/\n    if: \$\{\{ needs\.current\.outputs\.current == 'true' \}\}\s*\n/.test(block)) problems.push(`${name} does not run only when current`);
  }
  return problems;
}

test("#547 C1: one fixed concurrency group with a queue, no job's own lane, the suites gated on current", () => {
  assert.deepEqual(laneProblems(ci), []);
  assert.equal(key(topConcurrency(ci), "group"), "ci-${{ github.repository }}");
});

test("#547 C1: test and coverage need current and stand down only when it says the commit is outdated", () => {
  for (const name of ["test", "coverage"]) {
    const block = job(name);
    assert.deepEqual(needs(block).sort(), ["current", "e2e", "unit"], `${name}'s needs`);
    assert.match(block, /\n    if: \$\{\{ !cancelled\(\) && needs\.current\.outputs\.current != 'false' \}\}\s*\n/, `${name}'s if`);
  }
});

// The `current` job's one step, run in bash with a fake git on PATH that answers ls-remote from a table.
function runCurrent(env: Record<string, string>, refs: Record<string, string> | "error") {
  const block = job("current");
  assert.doesNotMatch(block, /uses:|secrets\./, "current uses no action and reads no secret");
  assert.match(block, /\n    outputs:\s*\n\s+current: \$\{\{ steps\.check\.outputs\.current \}\}\s*\n/);
  assert.match(block, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  const run = block.match(/\n\s*run: \|\n([\s\S]*)$/)?.[1] ?? "";
  assert.doesNotMatch(run, /\$\{\{/, "no expression is interpolated into the shell");
  const script = run.replace(/^ {10}/gm, "");
  const dir = fs.mkdtempSync(`${process.env.TMPDIR ?? "/tmp"}/ci-current-`);
  const table = refs === "error" ? "" : Object.entries(refs).map(([ref, sha]) => `${sha}\t${ref}`).join("\n");
  fs.writeFileSync(`${dir}/refs`, table ? `${table}\n` : "");
  fs.writeFileSync(`${dir}/args`, "");
  fs.writeFileSync(
    `${dir}/git`,
    `#!/bin/bash\nprintf '%s\\n' "$@" >> "${dir}/args"\n` +
      (refs === "error" ? "exit 128\n" : `grep -F "$\{@: -1}" "${dir}/refs" || exit 2\n`),
    { mode: 0o755 },
  );
  fs.writeFileSync(`${dir}/out`, "");
  const result = spawnSync("bash", ["-e", "-c", script], {
    env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: `${dir}/out`, GH_TOKEN: "tok123", SERVER: "https://github.com", REPO: "o/r", ...env },
    encoding: "utf8",
  });
  const out = fs.readFileSync(`${dir}/out`, "utf8");
  const args = fs.readFileSync(`${dir}/args`, "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, current: out.match(/^current=(.*)$/m)?.[1], log: result.stdout + result.stderr, args };
}

test("#547 C1: current says false only when the run's commit is no longer the tip of what it tests", () => {
  const pr = { EVENT: "pull_request", PR_NUMBER: "7", PR_SHA: "aaa", REF: "refs/pull/7/merge", SHA: "mmm" };
  assert.equal(runCurrent(pr, { "refs/pull/7/head": "aaa" }).current, "true");
  assert.equal(runCurrent(pr, { "refs/pull/7/head": "bbb" }).current, "false");
  const queue = { EVENT: "merge_group", REF: "refs/heads/gh-readonly-queue/main/pr-7-abc", SHA: "qqq" };
  assert.equal(runCurrent(queue, { "refs/heads/gh-readonly-queue/main/pr-7-abc": "qqq" }).current, "true");
  assert.equal(runCurrent(queue, {}).current, "false", "the queue deleted the group's ref");
  const push = { EVENT: "push", REF: "refs/heads/main", SHA: "ccc" };
  assert.equal(runCurrent(push, { "refs/heads/main": "ccc" }).current, "true");
  assert.equal(runCurrent(push, { "refs/heads/main": "ddd" }).current, "false");
  assert.equal(runCurrent(push, { "refs/heads/x/refs/heads/main": "ddd", "refs/heads/main": "ccc" }).current, "true", "the exact ref, not a suffix");
  for (const env of [pr, queue, push]) {
    const failed = runCurrent(env, "error");
    assert.equal(failed.status, 0);
    assert.equal(failed.current, "true", `${env.EVENT}: a ref that cannot be read runs the tests`);
  }
  const seen = runCurrent(pr, { "refs/pull/7/head": "aaa" });
  assert.doesNotMatch(seen.args + seen.log, /tok123|eC1hY2Nlc3MtdG9rZW46dG9rMTIz/, "the token is never an argument nor printed");
  assert.match(seen.args, /https:\/\/github\.com\/o\/r\.git/);
  assert.match(seen.log, /refs\/pull\/7\/head/, "the log says the ref compared");
});

// What cancels a run that waits (C2): cancel-in-progress anywhere, or a group without a queue (one pending slot, where
// a newer run replaces the one waiting).
function waitingProblems(text: string): string[] {
  const problems: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*cancel-in-progress:\s*(true|\$\{\{)/.test(line)) problems.push(`cancels: ${line.trim()}`);
  }
  if (key(topConcurrency(text), "queue") !== "max") problems.push("the group keeps a single pending slot, not queue: max");
  return problems;
}

test("#547 C2: nothing in ci.yml cancels a run that waits, and the group queues them all", () => {
  assert.deepEqual(waitingProblems(ci), []);
  assert.doesNotMatch(ci, /cancel-in-progress/, "no cancel-in-progress at all, at the top level or in a job");
});

test("#547 C3: altered copies of ci.yml that let two runs go at once or cancel the ones waiting fail the checks", () => {
  const all = (text: string) => [...laneProblems(text), ...waitingProblems(text)];
  assert.deepEqual(all(ci), [], "the real ci.yml passes");
  const group = "  group: ci-${{ github.repository }}\n";
  const queue = "  queue: max\n";
  assert.ok(ci.includes(group) && ci.includes(queue), "the copies alter the real lines");
  const altered: Record<string, string> = {
    "a per-ref group": ci.replace(group, "  group: ci-${{ github.ref }}\n"),
    "a per-head-ref group": ci.replace(group, "  group: ci-${{ github.head_ref || github.run_id }}\n"),
    "cancel-in-progress: true": ci.replace(queue, `${queue}  cancel-in-progress: true\n`),
    "no queue: max": ci.replace(queue, ""),
    "a single pending slot": ci.replace(queue, "  queue: single\n"),
    "a job with its own lane": ci.replace("\n  unit:\n", "\n  unit:\n    concurrency:\n      group: unit-${{ github.ref }}\n      cancel-in-progress: true\n"),
    "unit not gated on current": ci.replace(/\n  unit:\n    needs: current\n    if: .*\n/, "\n  unit:\n"),
    // The base's lane.
    "the base": ci.replace(`${group}${queue}`, "  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n"),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(all(text).length > 0, `${name}: the checks fail it`);
  }
  assert.ok(laneProblems(altered["a per-ref group"]).length > 0);
  assert.ok(waitingProblems(altered["cancel-in-progress: true"]).length > 0);
  assert.ok(waitingProblems(altered["no queue: max"]).length > 0);
  assert.ok(laneProblems(altered["the base"]).length > 0 && waitingProblems(altered["the base"]).length > 0);
});

test("#549 C1: the e2e job runs Playwright on 2 workers, whatever the runner's cores", () => {
  const run = steps(job("e2e")).find((s) => /run: npm run e2e\s*\n/.test(s));
  assert.ok(run, "e2e runs npm run e2e");
  const asked = run.match(/\n\s*FM_E2E_WORKERS:\s*"?(\d+)"?\s*(\n|$)/)?.[1];
  assert.equal(asked, "2", "the End-to-end suite step sets FM_E2E_WORKERS: \"2\"");
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: asked }, 8), 2, "on 8 cores the config resolves to 2 workers");
});

test("#580 C3: only the limits changed: the triggers, permissions, lane, runners and job names stay as they were", () => {
  const header = ci.split(/\njobs:\n/)[0];
  assert.match(header, /\non:\n  pull_request:\n  merge_group:\n  push:\n    branches: \[main\]\n\npermissions:\n  contents: read\n\nconcurrency:\n  group: ci-\$\{\{ github\.repository \}\}\n  queue: max\n*$/);
  const all = jobs(ci);
  assert.deepEqual([...all.keys()], ["current", "unit", "e2e", "test", "coverage"]);
  for (const [name, block] of all) {
    assert.match(block, /\n    runs-on: \$\{\{ fromJSON\(vars\.DX_RUNNER_HEAVY \|\| '"ubuntu-24\.04"'\) \}\}\n/, `${name}'s runner`);
  }
  assert.deepEqual(Object.fromEntries([...all].map(([name, block]) => [name, timeoutMinutes(block)])), {
    current: 5, unit: 60, e2e: 60, test: 5, coverage: 10,
  });
});
