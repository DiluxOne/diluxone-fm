// #407: part 3 of 4 of the leash stress check of tests/life.test.js, seeds 11 to 15, in a file of its own so the
// unit runner's workers share the twenty runs. The same runs, lengths and thresholds as before the split.
const test = require("node:test");
const assert = require("node:assert/strict");
const { stressRun } = require("./helpers/leash-run.js");

const SEEDS = [11, 12, 13, 14, 15];
let results = null;
const runs = () => (results = results || SEEDS.map(stressRun));

test("a leash never stretches past 1.9 m, seeds 1 to 20 at max density: seeds 11 to 15", () => {
  for (const r of runs()) assert.ok(r.longest <= 1.9, `seed ${r.seed}: a leash stretched to ${r.longest.toFixed(2)} m`);
});

test("a taut leash never moves its dog back against its heading: seeds 11 to 15", () => {
  assert.ok(runs().some((r) => r.taut > 0), "no taut leash to check");
  // A micrometer allows for the rounding of a row change (screen to ground and back).
  for (const r of runs()) assert.ok(r.back <= 1e-6, `seed ${r.seed}: a taut leash moved its dog ${r.back.toExponential(2)} m back`);
});
