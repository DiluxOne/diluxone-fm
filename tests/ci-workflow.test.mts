// CI runs the unit tests and the end-to-end suite as two jobs at the same time (issue #483), the coverage job
// merges both raw coverages, and the check names branch protection expects keep reporting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";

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
  assert.deepEqual(needs(coverage).sort(), ["e2e", "unit"]);
  assert.match(coverage, /\n    if: \$\{\{ !cancelled\(\) \}\}/);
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

test("every job has a timeout of at most 30 minutes (C2)", () => {
  const all = jobs(ci);
  assert.ok(all.size >= 3, "ci.yml has its jobs");
  for (const [name, block] of all) {
    const minutes = block.match(/\n    timeout-minutes:\s*(\d+)\s*\n/)?.[1];
    assert.ok(minutes, `${name} has a timeout-minutes`);
    assert.ok(Number(minutes) <= 30, `${name}'s timeout ${minutes} is at most 30`);
  }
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
  assert.deepEqual(needs(gate).sort(), ["e2e", "unit"]);
  assert.match(gate, /\n    if: \$\{\{ !cancelled\(\) \}\}/);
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
