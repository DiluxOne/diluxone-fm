// CI runs the unit tests and the end-to-end suite as two jobs at the same time (issue #483), each the tests the
// "select" job chose for the change (#568), the unit tests in 4 parallel parts (#695) and the end-to-end suite in 3
// (#644), the coverage job merges every raw coverage, and the check names branch protection expects keep reporting. Runs
// of different pull requests, merge groups and main go at the same time (#644).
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

// The unit job's step that runs its part of the chosen unit tests, and the e2e job's that runs its part of the specs.
const UNIT_RUN = /\brun: node scripts\/run-selected\.mjs --suite unit \.test-selection\/selection\.json --part="\$PART"\s*\n/;
const E2E_RUN = /\brun: node scripts\/run-selected\.mjs --suite e2e \.test-selection\/selection\.json(?: --shard="\$SHARD")?\s*\n/;

function unitRun(block: string): string | undefined {
  return steps(block).find((s) => UNIT_RUN.test(s));
}

function e2eRun(block: string): string | undefined {
  return steps(block).find((s) => E2E_RUN.test(s));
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

test("unit runs the chosen unit tests with Node's coverage and not the e2e suite (C1)", () => {
  const unit = job("unit");
  const run = unitRun(unit);
  assert.ok(run, "unit runs its part of the chosen unit tests");
  assert.match(run, /NODE_V8_COVERAGE: coverage\/raw\/node/);
  assert.doesNotMatch(unit, /npm run e2e|playwright|--suite e2e/);
});

test("e2e installs Chromium and runs its part of the chosen specs with coverage (C1)", () => {
  const e2e = job("e2e");
  assert.match(e2e, /run: npx playwright install --with-deps chromium/);
  const run = e2eRun(e2e);
  assert.ok(run, "e2e runs the chosen specs");
  assert.match(run, /COVERAGE: "1"/);
  assert.match(run, /NODE_V8_COVERAGE: coverage\/raw\/node/);
  assert.doesNotMatch(e2e, /run: npm test\b|--suite unit/);
});

test("each suite uploads its raw coverage under its own name, e2e also the Playwright report (C1)", () => {
  const unitUpload = uploadStep(job("unit"), "coverage-raw-unit-\\$\\{\\{ matrix\\.shard \\}\\}");
  const e2eUpload = uploadStep(job("e2e"), "coverage-raw-e2e-\\$\\{\\{ matrix\\.shard \\}\\}");
  assert.ok(unitUpload, "each unit part uploads coverage-raw-unit-<part>");
  assert.ok(e2eUpload, "each e2e part uploads coverage-raw-e2e-<part>");
  for (const step of [unitUpload, e2eUpload]) {
    assert.match(step, /path: coverage\/raw\/\s*\n/);
    assert.match(step, /if: \$\{\{ !cancelled\(\) \}\}/);
  }
  const report = uploadStep(job("e2e"), "playwright-report-e2e-\\$\\{\\{ matrix\\.shard \\}\\}");
  assert.ok(report, "e2e uploads playwright-report");
  assert.match(report, /playwright-report\//);
  assert.match(report, /test-results\//);
  assert.doesNotMatch(ci, /name: coverage-raw\s*\n/, "the old single artifact name is gone");
});

test("the selection's upload keeps its hidden folder, so every job can download it (#568)", () => {
  const upload = uploadStep(job("select"), "test-selection");
  assert.ok(upload, "select uploads test-selection");
  assert.match(upload, /path: \.test-selection\/\s*\n/);
  assert.match(upload, /\n\s*include-hidden-files: true\s*\n/, "upload-artifact skips a hidden folder unless asked");
});

test("coverage needs both suites, merges both raw coverages and applies the same gate (C1)", () => {
  const coverage = job("coverage");
  assert.deepEqual(needs(coverage).sort(), ["current", "e2e", "select", "unit"]);
  assert.match(coverage, /\n    if: \$\{\{ !cancelled\(\) && /);
  const download = steps(coverage).find((s) => /uses: actions\/download-artifact@/.test(s) && key(s, "pattern"));
  assert.ok(download, "coverage downloads the artifacts");
  assert.match(download, /pattern: coverage-raw-\*/);
  assert.match(download, /merge-multiple: true/);
  assert.match(download, /path: coverage\/raw\//);
  assert.doesNotMatch(download, /\n\s*name:/, "by pattern, not one name");
  assert.doesNotMatch(download, /run-id:/, "only this run's artifacts");
  assert.match(coverage, /push\) npm run coverage:report -- --scope total ;;/);
  assert.match(coverage, /\*\) npm run coverage:report -- --scope changed --selection \.test-selection\/selection\.json ;;/);
  const config = JSON.parse(fs.readFileSync(new URL("../coverage.config.json", import.meta.url), "utf8"));
  assert.deepEqual(config.target, { lines: 90, branches: 87 });
  assert.equal(config.enforce, true);
});

test("every job has a timeout of at most 30 minutes (C2)", () => {
  const all = jobs(ci);
  assert.ok(all.size >= 3, "ci.yml has its jobs");
  for (const [name, block] of all) {
    const minutes = block.match(/\n    timeout-minutes:\s*(\d+)\s*\n/)?.[1];
    assert.ok(minutes, `${name} has a timeout-minutes`);
    assert.ok(Number(minutes) <= 30, `${name}'s timeout ${minutes} is at most 30`);
  }
});

test("each suite runs once, as its parts, through the selection, with nothing filtered inside it (C2, #568)", () => {
  assert.equal(ci.match(/\brun: node scripts\/run-selected\.mjs --suite unit /g)?.length, 1, "the unit tests run in one step (its parts are a matrix)");
  assert.ok(unitRun(job("unit")), "and it is the unit job's");
  assert.equal(ci.match(/\brun: node scripts\/run-selected\.mjs --suite e2e /g)?.length, 1, "the E2E specs run in one step (its parts are a matrix)");
  assert.doesNotMatch(ci, /\brun: npm (test|run e2e)\b/, "no suite runs beside the selection");
  assert.doesNotMatch(ci, /--grep|--test-name-pattern|--test-skip-pattern|continue-on-error|\bskip\b/);
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.test, "node scripts/unit-tests.mjs", "which runs every file (tests/unit-parts.test.mts)");
  assert.equal(pkg.scripts.e2e, "playwright test");
});

test("the required checks test and coverage still report, test through the verdict of the chosen suites (C3, #568)", () => {
  job("coverage");
  const gate = job("test");
  assert.deepEqual(needs(gate).sort(), ["current", "e2e", "select", "unit"]);
  assert.match(gate, /\n    if: \$\{\{ !cancelled\(\) && /);
  assert.doesNotMatch(gate, /secrets\./, "it reads no secret");
  for (const name of ["SELECT: \\$\\{\\{ needs\\.select\\.result", "UNIT: \\$\\{\\{ needs\\.unit\\.result", "E2E: \\$\\{\\{ needs\\.e2e\\.result", "WANT_UNIT: \\$\\{\\{ needs\\.select\\.outputs\\.unit", "WANT_E2E: \\$\\{\\{ needs\\.select\\.outputs\\.e2e"]) {
    assert.match(gate, new RegExp(name));
  }
  assert.match(gate, /run: node scripts\/ci-verdict\.mjs test\s*\n/);
});

test("#495 C1: unit installs the PipeWire client library node-web-audio-api 2.3.x loads, before npm test, and only unit does", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.devDependencies["node-web-audio-api"], /^\^?2\.3\.\d+$/, "node-web-audio-api is 2.3.x");
  const unitSteps = steps(job("unit"));
  const install = unitSteps.findIndex((s) => /\brun: .*apt-get install\b.*\blibpipewire-0\.3-0(t64)?\b/.test(s));
  const run = unitSteps.findIndex((s) => UNIT_RUN.test(s));
  assert.ok(install >= 0, "unit installs libpipewire-0.3-0 through apt-get");
  assert.ok(install < run, "the library is installed before npm test");
  const step = unitSteps[install];
  assert.match(step, /sudo apt-get update -q && sudo apt-get install -yq --no-install-recommends libpipewire-0\.3-0t64/);
  assert.doesNotMatch(step, /https?:\/\/|secrets\.|\$\{\{/, "nothing fetched by URL, no secret, no expression in the shell");
  for (const name of ["e2e", "coverage", "select"]) assert.doesNotMatch(job(name), /pipewire/, `${name} does not install it`);
  assert.match(ci, /\npermissions:\s*\n\s+contents: read\s*\n/, "the workflow's permissions stay read-only");
});

// #505 (C2, C4): the container job builds the image and runs its image and smoke tests against it, on its own (the
// required "test" check does not wait for it), with every action pinned to a commit.
test("a container job builds the image and runs the container smoke tests", () => {
  const container = job("container");
  assert.match(container, /run: docker build -t diluxone-fm:test \.\s*\n/);
  const smoke = steps(container).find((s) => /node --test tests\/container-image\.test\.mts tests\/container-smoke\.test\.mts/.test(s));
  assert.ok(smoke, "container runs the image and smoke tests");
  assert.match(smoke, /FM_CONTAINER_SMOKE: "1"/);
  for (const uses of container.match(/uses: \S+/g) || []) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned to a commit`);
  assert.ok(!needs(job("test")).includes("container"), "the required test check does not wait for the image");
});

// #644 (in place of #547's one lane): runs of different pull requests, merge groups and main go at the same time, each
// pull request in its own group. The checks read a workflow's text, so they run on the real ci.yml and on altered
// copies of it alike.

// The top-level `concurrency` block's text (its indented lines), or "" when there is none.
function topConcurrency(text: string): string {
  return text.match(/\nconcurrency:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)*)/)?.[1] ?? "";
}

function key(block: string, name: string): string | undefined {
  return block.match(new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, "m"))?.[1];
}

type Context = Record<string, unknown>;

// One GitHub expression operand: a quoted string, a boolean, a number or a property path.
function operand(expr: string, ctx: Context): unknown {
  const s = expr.trim();
  const quoted = s.match(/^'((?:[^']|'')*)'$/);
  if (quoted) return quoted[1].replace(/''/g, "'");
  if (s === "true" || s === "false") return s === "true";
  if (/^\d+$/.test(s)) return Number(s);
  assert.match(s, /^[A-Za-z_][\w.-]*$/, `an expression the reader knows: ${s}`);
  return s.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Context)[k] : undefined), ctx);
}

// The subset of GitHub's expressions the lane uses: `a || b`, `a == b`, `a != b` and operands.
function evaluate(expr: string, ctx: Context): unknown {
  const ors = expr.split("||");
  if (ors.length > 1) {
    for (const part of ors) {
      const v = evaluate(part, ctx);
      if (v) return v;
    }
    return evaluate(ors[ors.length - 1], ctx);
  }
  const cmp = expr.match(/^(.*?)(==|!=)(.*)$/);
  if (cmp) {
    const equal = String(operand(cmp[1], ctx)) === String(operand(cmp[3], ctx));
    return cmp[2] === "==" ? equal : !equal;
  }
  return operand(expr, ctx);
}

// A workflow value with its `${{ }}` filled for a context: a whole-expression value or a YAML boolean keeps its type.
function fill(value: string, ctx: Context): unknown {
  if (value === "true" || value === "false") return value === "true";
  const whole = value.match(/^\$\{\{(.*)\}\}$/);
  if (whole && !whole[1].includes("}}")) return evaluate(whole[1], ctx);
  return value.replace(/\$\{\{(.*?)\}\}/g, (_, e) => String(evaluate(e, ctx) ?? ""));
}

const REPO = "DiluxOne/diluxone-fm";
const RUNS: Record<string, Context> = {
  "pull request 7": { github: { repository: REPO, event_name: "pull_request", ref: "refs/pull/7/merge", sha: "p7", event: { pull_request: { number: 7 } } } },
  "pull request 8": { github: { repository: REPO, event_name: "pull_request", ref: "refs/pull/8/merge", sha: "p8", event: { pull_request: { number: 8 } } } },
  "a merge group": { github: { repository: REPO, event_name: "merge_group", ref: "refs/heads/gh-readonly-queue/main/pr-7-abc", sha: "q1", event: {} } },
  main: { github: { repository: REPO, event_name: "push", ref: "refs/heads/main", sha: "m1", event: {} } },
};

// The concurrency group a run of this workflow joins.
function groupOf(text: string, ctx: Context): string {
  const group = key(topConcurrency(text), "group");
  assert.ok(group, "ci.yml has a top-level concurrency group");
  return String(fill(group, ctx));
}

// What keeps runs of ci.yml from going at once or wrongly grouped (#644 C1): the same group for two different
// pull requests, a merge group and main, a pull request's runs split, a job's own lane, or the suites not gated on
// the `current` job.
function laneProblems(text: string): string[] {
  const problems: string[] = [];
  if (!key(topConcurrency(text), "group")) return ["no top-level concurrency group"];
  const groups = Object.entries(RUNS).map(([name, ctx]) => [name, groupOf(text, ctx)] as const);
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (groups[i][1] === groups[j][1]) problems.push(`${groups[i][0]} and ${groups[j][0]} share the group ${groups[i][1]}`);
    }
  }
  const again = { github: { ...(RUNS["pull request 7"].github as Context), sha: "other", run_id: "999" } };
  if (groupOf(text, again) !== groupOf(text, RUNS["pull request 7"])) problems.push("two runs of one pull request are in different groups");
  // With no queue (GitHub refuses it next to cancel-in-progress) a group holds one pending run, so two runs of main or
  // of the merge queue must never share a group: the newer would replace the one waiting.
  for (const name of ["main", "a merge group"]) {
    const next = { github: { ...(RUNS[name].github as Context), sha: "next", run_id: "998" } };
    if (groupOf(text, next) === groupOf(text, RUNS[name])) problems.push(`two runs of ${name} share a group`);
  }
  const all = jobs(text);
  for (const [name, block] of all) if (/\n    concurrency:/.test(block)) problems.push(`${name} declares its own concurrency`);
  // Every suite, the container's (#505) and any job added later, is gated on current; test and coverage have their
  // own rule below.
  const suites = [...all.keys()].filter((name) => !["current", "test", "coverage"].includes(name));
  for (const name of ["unit", "e2e"]) if (!all.has(name)) problems.push(`no ${name} job`);
  for (const name of suites) {
    const block = all.get(name)!;
    if (!needs(block).includes("current")) problems.push(`${name} does not need current`);
    // unit and e2e also wait for the selection and run only when it chose them (#568).
    const chosen = ["unit", "e2e"].includes(name) ? ` && needs\\.select\\.outputs\\.${name} == 'true'` : "";
    if (!new RegExp(`\\n    if: \\$\\{\\{ needs\\.current\\.outputs\\.current == 'true'${chosen} \\}\\}\\s*\\n`).test(block)) problems.push(`${name} does not run only when current${chosen && " and chosen"}`);
  }
  return problems;
}

test("the expression reader fills the values the lane uses", () => {
  const ctx = { github: { event_name: "push", ref: "refs/heads/main", event: {} }, matrix: { shard: 2 } };
  assert.equal(fill("${{ github.event_name == 'pull_request' }}", ctx), false);
  assert.equal(fill("${{ github.event_name != 'pull_request' }}", ctx), true);
  assert.equal(fill("ci-${{ github.event.pull_request.number || github.ref }}", ctx), "ci-refs/heads/main");
  assert.equal(fill("ci-${{ github.event.pull_request.number || github.sha }}", { github: { sha: "abc", event: {} } }), "ci-abc");
  assert.equal(fill("${{ matrix.shard }}/3", ctx), "2/3");
  assert.equal(fill("plain", ctx), "plain");
  assert.equal(fill("true", ctx), true);
});

test("#644 C1: two pull requests, a merge group and main are four concurrency groups, one per pull request", () => {
  assert.deepEqual(laneProblems(ci), []);
  const groups = Object.values(RUNS).map((ctx) => groupOf(ci, ctx));
  assert.equal(new Set(groups).size, 4, `four groups: ${groups.join(", ")}`);
  assert.doesNotMatch(key(topConcurrency(ci), "group") ?? "", /head_ref|run_id|run_number|run_attempt|actor/, "built only from the event, the pull request's number and the commit");
});

test("#644 C1: altered copies of ci.yml that put runs in one lane or split a pull request's runs fail the check", () => {
  const group = key(topConcurrency(ci), "group")!;
  const line = `  group: ${group}\n`;
  assert.ok(ci.includes(line), "the copies alter the real line");
  const altered: Record<string, string> = {
    "the old one lane": ci.replace(line, "  group: ci-${{ github.repository }}\n"),
    "a group per event only": ci.replace(line, "  group: ci-${{ github.event_name }}\n"),
    "a group per run": ci.replace(line, "  group: ci-${{ github.run_id }}\n"),
    "a group by ref (main's runs share one)": ci.replace(line, "  group: ci-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}\n"),
    "a job with its own lane": ci.replace("\n  unit:\n", "\n  unit:\n    concurrency:\n      group: unit-${{ github.ref }}\n"),
    "unit not gated on current": ci.replace(/\n  unit:\n    needs: \[current, select\]\n    if: .*\n/, "\n  unit:\n"),
    "unit run whatever the selection chose": ci.replace(" && needs.select.outputs.unit == 'true'", ""),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(laneProblems(text).length > 0, `${name}: the check fails it`);
  }
});

test("#547 C1: test and coverage need current and stand down only when it says the commit is outdated", () => {
  for (const name of ["test", "coverage"]) {
    const block = job(name);
    assert.deepEqual(needs(block).sort(), ["current", "e2e", "select", "unit"], `${name}'s needs`);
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

// What lets a run be cancelled wrongly (#644 C2): a pull request's newer run not cancelling its older one, a merge
// group's or main's run cancellable, a job's own cancel-in-progress, or `queue` next to `cancel-in-progress`, which
// GitHub refuses: the workflow is rejected and no job starts.
function cancelProblems(text: string): string[] {
  const problems: string[] = [];
  const lane = topConcurrency(text);
  const rule = key(lane, "cancel-in-progress");
  for (const [name, ctx] of Object.entries(RUNS)) {
    const event = (ctx.github as Context).event_name;
    const cancels = rule === undefined ? false : fill(rule, ctx);
    assert.equal(typeof cancels, "boolean", `cancel-in-progress is a boolean for ${name}: ${String(cancels)}`);
    if (event === "pull_request" && cancels !== true) problems.push(`${name}: a newer push does not cancel its older run`);
    if (event !== "pull_request" && cancels !== false) problems.push(`${name}: its run can be cancelled`);
  }
  for (const [name, block] of jobs(text)) if (/\n\s+cancel-in-progress:/.test(block)) problems.push(`${name} has its own cancel-in-progress`);
  if (key(lane, "queue") !== undefined && rule !== undefined) problems.push("queue and cancel-in-progress together: GitHub rejects the workflow");
  for (const [name, block] of jobs(text)) if (/\n\s+queue:/.test(block) && /\n\s+cancel-in-progress:/.test(block)) problems.push(`${name} sets queue and cancel-in-progress together`);
  return problems;
}

test("#644 C2: only a pull request's newer run cancels its older one; a merge group or main is never cancelled", () => {
  assert.deepEqual(cancelProblems(ci), []);
  const rule = key(topConcurrency(ci), "cancel-in-progress")!;
  assert.equal(fill(rule, RUNS["pull request 7"]), true);
  assert.equal(fill(rule, RUNS["a merge group"]), false);
  assert.equal(fill(rule, RUNS.main), false);
});

test("#644 C2: altered copies of ci.yml that cancel a merge group or main, or never a pull request, fail the check", () => {
  const lane = topConcurrency(ci);
  const rule = `  cancel-in-progress: ${key(lane, "cancel-in-progress")}\n`;
  assert.ok(ci.includes(rule), "the copies alter the real line");
  assert.equal(key(lane, "queue"), undefined, "no queue next to cancel-in-progress");
  const altered: Record<string, string> = {
    "cancel-in-progress: true": ci.replace(rule, "  cancel-in-progress: true\n"),
    "no cancel-in-progress (the old lane)": ci.replace(rule, ""),
    "cancel unless a push": ci.replace(rule, "  cancel-in-progress: ${{ github.event_name != 'push' }}\n"),
    "queue: max with cancel-in-progress (GitHub rejects it)": ci.replace(rule, `${rule}  queue: max\n`),
    "queue: single with cancel-in-progress": ci.replace(rule, `${rule}  queue: single\n`),
    "a job that cancels": ci.replace("\n  unit:\n", "\n  unit:\n    concurrency:\n      group: unit-${{ github.ref }}\n      cancel-in-progress: true\n"),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(cancelProblems(text).length > 0, `${name}: the check fails it`);
  }
});

test("#549 C1: the e2e job runs Playwright on 2 workers, whatever the runner's cores", () => {
  const run = e2eRun(job("e2e"));
  assert.ok(run, "e2e runs the chosen specs");
  const asked = run.match(/\n\s*FM_E2E_WORKERS:\s*"?(\d+)"?\s*(\n|$)/)?.[1];
  assert.equal(asked, "2", "the End-to-end suite step sets FM_E2E_WORKERS: \"2\"");
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: asked }, 8), 2, "on 8 cores the config resolves to 2 workers");
});

// The e2e job's parts (#644 C3): the --shard value each matrix entry passes to Playwright.
function shardsOf(text: string): string[] {
  const e2e = jobs(text).get("e2e") ?? "";
  const list = e2e.match(/\n    strategy:\s*\n(?:      .*\n)*?      matrix:\s*\n        shard:\s*\[([^\]]*)\]\s*\n/)?.[1];
  if (!list) return [];
  const run = e2eRun(e2e) ?? "";
  if (!/\brun: node scripts\/run-selected\.mjs --suite e2e \.test-selection\/selection\.json --shard="\$SHARD"\s*\n/.test(run)) return [];
  const template = key(run, "SHARD");
  if (!template) return [];
  return list.split(",").map((v) => String(fill(template, { matrix: { shard: Number(v.trim()) } })));
}

// What keeps the parts from running every spec exactly once.
function shardProblems(text: string): string[] {
  const shards = shardsOf(text);
  if (shards.length !== 3) return [`${shards.length} parts, not 3`];
  const problems: string[] = [];
  const parsed = shards.map((s) => s.match(/^(\d+)\/(\d+)$/));
  if (parsed.some((m) => !m)) return [`a --shard value is not current/total: ${shards.join(", ")}`];
  const totals = new Set(parsed.map((m) => m![2]));
  if (totals.size !== 1 || !totals.has("3")) problems.push(`the parts do not split the suite in 3: ${shards.join(", ")}`);
  const indexes = parsed.map((m) => Number(m![1])).sort();
  if (indexes.join(",") !== "1,2,3") problems.push(`the parts are not 1, 2 and 3 of 3 once each: ${shards.join(", ")}`);
  const e2e = jobs(text).get("e2e") ?? "";
  if (/--grep|--grep-invert|--project|--last-failed|--only-changed|--test-list|continue-on-error/.test(e2e)) problems.push("a part filters the suite");
  return problems;
}

test("#644 C3: the e2e job runs in 3 parts whose --shard values cover the whole suite once, with no other filter", () => {
  assert.deepEqual(shardProblems(ci), []);
  assert.deepEqual(shardsOf(ci), ["1/3", "2/3", "3/3"]);
  const run = e2eRun(job("e2e"))!;
  assert.match(run, /\n\s*SHARD: \$\{\{ matrix\.shard \}\}\/3\s*\n/, "the shard reaches the shell through env");
  assert.doesNotMatch(run.match(/run: .*/)![0], /\$\{\{/, "no expression in the shell");
});

test("#644 C3: altered copies of ci.yml whose parts miss or repeat a spec fail the check", () => {
  const list = "        shard: [1, 2, 3]\n";
  assert.ok(ci.includes(list), "the copies alter the real line");
  const altered: Record<string, string> = {
    "two parts": ci.replace(list, "        shard: [1, 2]\n"),
    "a part twice": ci.replace(list, "        shard: [1, 1, 3]\n"),
    "split in 4": ci.replace("${{ matrix.shard }}/3", "${{ matrix.shard }}/4"),
    "a filter": ci.replace('--shard="$SHARD"', '--shard="$SHARD" --grep @smoke'),
    "no shard": ci.replace(' --shard="$SHARD"', ""),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(shardProblems(text).length > 0, `${name}: the check fails it`);
  }
});

// The unit job's parts (#695): the --part value each matrix entry passes to the unit tests.
function unitPartsOf(text: string): string[] {
  const unit = jobs(text).get("unit") ?? "";
  const list = unit.match(/\n    strategy:\s*\n(?:      .*\n)*?      matrix:\s*\n        shard:\s*\[([^\]]*)\]\s*\n/)?.[1];
  const template = key(unitRun(unit) ?? "", "PART");
  if (!list || !template) return [];
  return list.split(",").map((v) => String(fill(template, { matrix: { shard: Number(v.trim()) } })));
}

// What keeps the unit tests from running whole, in at least two parts at once, each to its end.
function unitPartProblems(text: string): string[] {
  const unit = jobs(text).get("unit") ?? "";
  const parts = unitPartsOf(text);
  if (parts.length < 2) return [`${parts.length} parts, not at least 2`];
  const problems: string[] = [];
  const whole = parts.map((_, i) => `${i + 1}/${parts.length}`);
  if ([...parts].sort().join() !== whole.sort().join()) problems.push(`the parts are not 1 to ${parts.length} of ${parts.length} once each: ${parts.join(", ")}`);
  if (!/\n      fail-fast: false\s*\n/.test(unit)) problems.push("a part that fails cancels the others");
  if (/\n\s+(max-parallel|exclude|include):/.test(unit)) problems.push("the matrix holds parts back, or leaves some out");
  if (/continue-on-error|--test-name-pattern|--test-skip-pattern|--test-only/.test(unit)) problems.push("a part filters the tests, or passes when they fail");
  return problems;
}

test("#695 C1: the unit tests run in parts at the same time that together are the whole suite, and a failed part does not cancel the others", () => {
  assert.deepEqual(unitPartProblems(ci), []);
  assert.deepEqual(unitPartsOf(ci), ["1/4", "2/4", "3/4", "4/4"]);
  const run = unitRun(job("unit"))!;
  assert.match(run, /\n\s*PART: \$\{\{ matrix\.shard \}\}\/4\s*\n/, "the part reaches the shell through env");
  assert.doesNotMatch(run.match(/run: .*/)![0], /\$\{\{/, "no expression in the shell");
  assert.match(job("unit"), /\n    timeout-minutes: 30\s*\n/, "a part keeps the 30 minutes");
});

test("#695 C1: altered copies of ci.yml whose parts miss or repeat a test file, or stop one another, fail the check", () => {
  const list = "        shard: [1, 2, 3, 4]\n";
  assert.ok(ci.includes(list), "the copies alter the real line");
  const unit = job("unit");
  const altered: Record<string, string> = {
    "a part missing": ci.replace(list, "        shard: [1, 2, 4]\n"),
    "a part twice": ci.replace(list, "        shard: [1, 2, 2, 4]\n"),
    "another total": ci.replace("${{ matrix.shard }}/4", "${{ matrix.shard }}/5"),
    "one part": ci.replace(list, "        shard: [1]\n").replace("${{ matrix.shard }}/4", "${{ matrix.shard }}/1"),
    "no --part": ci.replace(' --part="$PART"', ""),
    "fail-fast": ci.replace(unit, unit.replace("fail-fast: false", "fail-fast: true")),
    "one at a time": ci.replace(unit, unit.replace("      fail-fast: false\n", "      fail-fast: false\n      max-parallel: 1\n")),
    "a part that may fail": ci.replace(unit, unit.replace("    strategy:\n", "    continue-on-error: true\n    strategy:\n")),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(unitPartProblems(text).length > 0, `${name}: the check fails it`);
  }
});

// Every artifact this workflow uploads, each part's names filled for its shard (#644 C4).
function artifactsOf(text: string): { job: string; name: string; path: string }[] {
  const found: { job: string; name: string; path: string }[] = [];
  for (const [name, block] of jobs(text)) {
    const list = block.match(/\n        shard:\s*\[([^\]]*)\]/)?.[1];
    const shards = list ? list.split(",").map((v) => Number(v.trim())) : [undefined];
    for (const step of steps(block).filter((st) => /uses: actions\/upload-artifact@/.test(st))) {
      const raw = key(step, "name");
      if (!raw) continue;
      const path = step.match(/\n\s*path:\s*(.*)/)?.[1] ?? "";
      for (const shard of shards) found.push({ job: name, name: String(fill(raw, { matrix: { shard } })), path });
    }
  }
  return found;
}

// What keeps coverage from merging every part (#644 C4): two artifacts with one name, or a raw coverage the download's
// pattern misses, or anything else it would merge.
function artifactProblems(text: string): string[] {
  const problems: string[] = [];
  const all = artifactsOf(text);
  const names = all.map((a) => a.name);
  for (const name of new Set(names)) if (names.filter((n) => n === name).length > 1) problems.push(`two artifacts are named ${name}`);
  const download = steps(jobs(text).get("coverage") ?? "").find((st) => /uses: actions\/download-artifact@/.test(st) && key(st, "pattern")) ?? "";
  const pattern = key(download, "pattern");
  if (!pattern || !/merge-multiple: true/.test(download)) return [...problems, "coverage does not download by pattern, merged"];
  const glob = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  const raw = all.filter((a) => a.path.startsWith("coverage/raw/"));
  for (const [suite, parts] of [["unit", unitPartsOf(text)], ["e2e", shardsOf(text)]] as const) {
    const kept = raw.filter((a) => a.job === suite).length;
    if (!kept || kept !== parts.length) problems.push(`${kept} ${suite} raw coverages, not one per part`);
  }
  for (const a of raw) if (!glob.test(a.name)) problems.push(`coverage does not download ${a.name}`);
  for (const a of all) if (!a.path.startsWith("coverage/raw/") && glob.test(a.name)) problems.push(`coverage would merge ${a.name}`);
  return problems;
}

test("#644 C4, #695 C4: every part's artifacts have names of their own, and coverage downloads every raw coverage", () => {
  assert.deepEqual(artifactProblems(ci), []);
  const raw = artifactsOf(ci).filter((a) => a.path.startsWith("coverage/raw/")).map((a) => a.name).sort();
  assert.deepEqual(raw, ["coverage-raw-e2e-1", "coverage-raw-e2e-2", "coverage-raw-e2e-3", "coverage-raw-unit-1", "coverage-raw-unit-2", "coverage-raw-unit-3", "coverage-raw-unit-4"]);
});

test("#644 C4: altered copies of ci.yml with one name for every part or a narrower download fail the check", () => {
  const altered: Record<string, string> = {
    "one raw coverage name": ci.replace("name: coverage-raw-e2e-${{ matrix.shard }}", "name: coverage-raw-e2e"),
    "one unit raw coverage name": ci.replace("name: coverage-raw-unit-${{ matrix.shard }}", "name: coverage-raw-unit"),
    "one report name": ci.replace("name: playwright-report-e2e-${{ matrix.shard }}", "name: playwright-report"),
    "a narrower download": ci.replace("pattern: coverage-raw-*", "pattern: coverage-raw-e2e-*"),
  };
  for (const [name, text] of Object.entries(altered)) {
    assert.notEqual(text, ci, `${name}: the copy differs`);
    assert.ok(artifactProblems(text).length > 0, `${name}: the check fails it`);
  }
});

// The `test` gate's step, run in bash for a pair of results, its environment filled from the workflow (#644 C5): every
// suite chosen, the selection made.
function gatePasses(text: string, unit: string, e2e: string): boolean {
  const gate = steps(jobs(text).get("test") ?? "").find((s) => /\brun: node scripts\/ci-verdict\.mjs test\s*(\n|$)/.test(s));
  assert.ok(gate, "test runs the verdict");
  const ctx = { needs: { select: { result: "success", outputs: { unit: "true", e2e: "true" } }, unit: { result: unit }, e2e: { result: e2e } } };
  const env = Object.fromEntries(["SELECT", "UNIT", "E2E", "WANT_UNIT", "WANT_E2E"].map((name) => [name, String(fill(key(gate, name) ?? "", ctx))]));
  const cwd = new URL("..", import.meta.url);
  const result = spawnSync("bash", ["-e", "-c", key(gate, "run")!], { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
  return result.status === 0;
}

test("#644 C5: a part of e2e that failed or was cancelled fails test, and every part runs to its end", () => {
  const gate = job("test");
  assert.ok(needs(gate).includes("e2e"), "test waits for every e2e part");
  assert.match(gate, /\n\s*E2E: \$\{\{ needs\.e2e\.result \}\}\s*\n/, "test reads the matrix's one result, success only when every part succeeded");
  assert.doesNotMatch(gate, /matrix|continue-on-error/, "no part is read or let through on its own");
  assert.match(job("e2e"), /\n    strategy:\s*\n      fail-fast: false\s*\n/, "a failed part does not cancel the others' coverage");
  assert.doesNotMatch(job("e2e"), /continue-on-error/, "a failed part fails the matrix");
  // GitHub's result for a matrix job: one part that failed makes it failure, one cancelled makes it cancelled.
  for (const e2e of ["failure", "cancelled"]) assert.equal(gatePasses(ci, "success", e2e), false, `a part ${e2e}: test fails`);
  assert.equal(gatePasses(ci, "success", "success"), true, "every part passed: test passes");
  const lenient = ci.replace("          E2E: ${{ needs.e2e.result }}\n", "          E2E: success\n");
  assert.notEqual(lenient, ci, "the copy alters the real gate");
  assert.equal(gatePasses(lenient, "success", "cancelled"), true, "a gate that lets a cancelled part through is caught");
});

test("#695 C3: a part of unit that failed, was cancelled or is missing fails test, and every part passed passes it", () => {
  const gate = job("test");
  assert.ok(needs(gate).includes("unit"), "test waits for every unit part");
  assert.match(gate, /\n\s*UNIT: \$\{\{ needs\.unit\.result \}\}\s*\n/, "test reads the matrix's one result, success only when every part succeeded");
  assert.doesNotMatch(gate, /matrix|continue-on-error/, "no part is read or let through on its own");
  // GitHub's result for a matrix job: one part that failed makes it failure, one cancelled makes it cancelled; a job
  // that never ran is skipped, and one that is not there gives an empty result.
  for (const unit of ["failure", "cancelled", "skipped", ""]) assert.equal(gatePasses(ci, unit, "success"), false, `unit ${unit || "(missing)"}: test fails`);
  assert.equal(gatePasses(ci, "success", "success"), true, "every part passed: test passes");
  // One part missing leaves the matrix a success, so the parts themselves must be all of them.
  const missing = ci.replace("        shard: [1, 2, 3, 4]\n", "        shard: [1, 2, 3]\n");
  assert.notEqual(missing, ci, "the copy alters the real list");
  assert.ok(unitPartProblems(missing).length > 0, "a part missing from the matrix is caught");
  const lenient = ci.replace(gate, gate.replace("          UNIT: ${{ needs.unit.result }}\n", "          UNIT: success\n"));
  assert.notEqual(lenient, ci, "the copy alters the real gate");
  assert.equal(gatePasses(lenient, "cancelled", "success"), true, "a gate that lets a cancelled part through is caught");
});
