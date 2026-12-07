// #407: the six-hour busy-day run of tests/stuck.test.js (#368) for seed 5, in a file of its own so the unit
// runner's workers share the two seeds. The same run and thresholds as before the split (tests/helpers/stuck-sim.js).
const test = require("node:test");
const { busyDayCheck } = require("./helpers/stuck-sim.js");

const SEEDS = [5];

test("C1: six hours of visits, friends' dogs and fetch: nobody stands still a minute while walking or playing (seed 5)", () => {
  for (const seed of SEEDS) busyDayCheck(seed);
});
