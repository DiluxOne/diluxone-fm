// The radio runs on Node.js 26 LTS (issue #308): CI's setup-node, package.json's engines and .nvmrc agree.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const FLOOR = [26, 13, 1];

function atLeast(version: string, floor: number[]) {
  const parts = version.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < floor.length; i++) {
    if (parts[i] !== floor[i]) return parts[i] > floor[i];
  }
  return true;
}

// GitHub sets GITHUB_WORKFLOW_REF to "<owner>/<repo>/.github/workflows/<file>@<ref>" in every job.
function inRepoCi(ref = process.env.GITHUB_WORKFLOW_REF ?? "") {
  return /\/\.github\/workflows\/ci\.yml@/.test(ref);
}

test("every setup-node step in ci.yml asks for Node 26 (C1)", () => {
  const ci = fs.readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const steps = ci.split(/\n(?=\s*- )/).filter((step) => /uses: actions\/setup-node@/.test(step));
  assert.ok(steps.length >= 2, "the test and coverage jobs set up Node");
  for (const step of steps) assert.match(step, /\n\s*node-version: ["']?26["']?\s*(\n|$)/);
});

test("the floor check reads versions and only ci.yml's jobs are told apart (C1)", () => {
  assert.equal(atLeast("v26.13.1", FLOOR), true);
  assert.equal(atLeast("v26.14.0", FLOOR), true);
  assert.equal(atLeast("v27.0.0", FLOOR), true);
  assert.equal(atLeast("v26.13.0", FLOOR), false);
  assert.equal(atLeast("v24.22.3", FLOOR), false);
  assert.equal(inRepoCi("DiluxOne/diluxone-fm/.github/workflows/ci.yml@refs/pull/427/merge"), true);
  assert.equal(inRepoCi("DiluxOne/diluxone-fm/.github/workflows/issues.yml@refs/heads/main"), false);
  assert.equal(inRepoCi(""), false);
});

// In ci.yml's test and coverage jobs the suite itself must run on 26.13.1 or later. Elsewhere (a developer's
// machine, another workflow's runner) the Node in use is that environment's, which .nvmrc and engines advise.
test("in ci.yml's jobs the suite runs on Node 26.13.1 or later (C1)", { skip: !inRepoCi() && "not in ci.yml's jobs" }, () => {
  assert.ok(atLeast(process.version, FLOOR), `running on ${process.version}, below v26.13.1`);
});

test("package.json's engines ask for >=26.13.1, which Node 22 does not satisfy, so npm ci warns there (C2)", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.engines?.node, ">=26.13.1");
  // npm checks engines with semver (npm-install-checks), the same library as here.
  const semver = (await import("semver")).default;
  assert.equal(semver.satisfies("22.18.0", pkg.engines.node), false);
  assert.equal(semver.satisfies("26.12.0", pkg.engines.node), false);
  assert.equal(semver.satisfies("26.13.1", pkg.engines.node), true);
});

test(".nvmrc selects Node 26 for nvm and fnm (C4)", () => {
  const nvmrc = new URL("../.nvmrc", import.meta.url);
  assert.ok(fs.existsSync(nvmrc), ".nvmrc exists");
  assert.equal(fs.readFileSync(nvmrc, "utf8").trim(), "26");
});
