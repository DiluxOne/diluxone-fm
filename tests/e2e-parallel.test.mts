// The E2E suite runs on several workers (#364): whole spec files go to different workers, each with its own stack.
import test from "node:test";
import assert from "node:assert/strict";
import * as playwrightConfig from "../playwright.config.ts";

const config = playwrightConfig.default;
// The count the config resolves to for an environment and a number of cores.
function e2eWorkers(env: Record<string, string>, cores: number): number {
  const resolve = (playwrightConfig as { e2eWorkers?: (env: Record<string, string>, cores: number) => number }).e2eWorkers;
  assert.equal(typeof resolve, "function", "playwright.config.ts exports e2eWorkers(env, cores)");
  return resolve!(env, cores);
}

test("C1: on a 4-core machine the suite runs on at least 2 workers", () => {
  assert.ok(e2eWorkers({}, 4) >= 2);
  assert.ok(e2eWorkers({}, 4) <= 4);
});

test("C1: a 2-core machine still gets 2 workers and a big one at most 4", () => {
  assert.equal(e2eWorkers({}, 2), 2);
  assert.equal(e2eWorkers({}, 1), 2);
  assert.equal(e2eWorkers({}, 64), 4);
});

test("C1: FM_E2E_WORKERS overrides the count; a bad value is ignored", () => {
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "1" }, 4), 1);
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "6" }, 4), 6);
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "zero" }, 4), e2eWorkers({}, 4));
  assert.equal(e2eWorkers({ FM_E2E_WORKERS: "0" }, 4), e2eWorkers({}, 4));
});

test("C1: the config uses more than one worker and keeps the tests of a file serial", () => {
  if (!process.env.FM_E2E_WORKERS) assert.ok(Number(config.workers) >= 2);
  assert.equal(config.fullyParallel, false);
});
