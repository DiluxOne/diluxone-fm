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

test("every setup-node step in ci.yml asks for Node 26, and the suite runs on 26.13.1 or later (C1)", () => {
  const ci = fs.readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const steps = ci.split(/\n(?=\s*- )/).filter((step) => /uses: actions\/setup-node@/.test(step));
  assert.ok(steps.length >= 2, "the test and coverage jobs set up Node");
  for (const step of steps) assert.match(step, /\n\s*node-version: ["']?26["']?\s*\n/);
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
