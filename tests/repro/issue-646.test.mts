// The first half of the seeds of #646; the second half runs in `issue-646-2.test.mts`, at the same time (#695).
import test from "node:test";
import assert from "node:assert/strict";
import { seedsOf, unfriendly } from "../helpers/friends-geometry.mts";

test("bows, ball and wrestle keep friendly geometry (no nose at her rear beyond a hello) for every seed of the scene's random, 1 to 30", { timeout: 900_000 }, () => {
  const bad = unfriendly(seedsOf(1));
  assert.deepEqual(bad, [], bad.join("; "));
});
