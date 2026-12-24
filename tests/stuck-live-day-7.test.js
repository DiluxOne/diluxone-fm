// #407: the six-hour live-beach run of tests/stuck.test.js (#391) for seed 7, in a file of its own so the unit
// runner's workers share the three seeds. The same run and thresholds as before the split (tests/helpers/stuck-sim.js).
const test = require("node:test");
const { liveDayCheck } = require("./helpers/stuck-sim.js");

const SEEDS = [7];

test("C1: six hours of the live beach (visits, friends' dogs, fetch, day into night): the watchdog resets twice at most, and a friend's game never freezes (seed 7)", { timeout: 300_000 }, () => {
  for (const seed of SEEDS) liveDayCheck(seed);
});
