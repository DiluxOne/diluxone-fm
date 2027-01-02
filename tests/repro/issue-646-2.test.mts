// The second half of the seeds of #646 (`issue-646.test.mts`).
import test from "node:test";
import assert from "node:assert/strict";
import { seedsOf, unfriendly } from "../helpers/friends-geometry.mts";

test("bows, ball and wrestle keep friendly geometry (no nose at her rear beyond a hello) for every seed of the scene's random, 31 to 60", { timeout: 900_000 }, () => {
  const bad = unfriendly(seedsOf(2));
  assert.deepEqual(bad, [], bad.join("; "));
});
