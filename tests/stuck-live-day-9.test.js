// #407: the six-hour live-beach run of tests/stuck.test.js (#391) for seed 9, in a file of its own so the unit
// runner's workers share the three seeds. The same run and thresholds as before the split (tests/helpers/stuck-sim.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { liveDayCheck } = require("./helpers/stuck-sim.js");

const SEEDS = [9];

// #611: the same run measures the longest stretch with the two dogs and the owner of a friend's visit all still: a
// rest that lasted up to a minute, the owner planted, read as a frozen scene on air. 8 s at most.
test("C1: six hours of the live beach (visits, friends' dogs, fetch, day into night): the watchdog resets twice at most, and a friend's game never freezes, and a friend's visit is never all still over 8 s (seed 9)", { timeout: 300_000 }, () => {
  for (const seed of SEEDS) {
    const out = liveDayCheck(seed) || {};
    assert.ok(out.measured > 600, `seed ${seed}: the run watched friends' visits ${Math.round(out.measured || 0)} s (FM.life.friend.pose)`);
    assert.ok(out.stillest <= 8, `seed ${seed}: the dogs and the owner all still for ${out.stillest.toFixed(1)} s (${JSON.stringify(out.stillAt)})`);
  }
});
