// #524, C2: the loaded check's decision, a pure function over the CPU seconds one loaded session measured. A graph
// twice as costly is told apart by its own cost against the real graph's, measured in the same session, never by a
// fixed share of the calibration, which moved with the CPU (the doubled graph at 35% to 56% of it on two runners);
// the radio's bounds (the real graph under 70% of the calibration and under 50% of real time) stay.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const HELPER = path.join(__dirname, "helpers", "render-gate.js");
// Absent before #524: the test says so on an assertion rather than failing to load.
const gate = fs.existsSync(HELPER) ? require(HELPER) : {};
const verdict = (args) => {
  assert.equal(typeof gate.loadedVerdict, "function", "tests/helpers/render-gate.js decides the loaded check");
  return gate.loadedVerdict(args);
};

test("C2: the bounds are the radio's and the doubled graph's", () => {
  assert.equal(gate.COSTLIER_FACTOR, 1.6, "a graph costing 1.6 times the real one fails");
  assert.equal(gate.RELATIVE_BOUND, 0.7, "the real graph takes under 70% of the calibration's CPU time");
  assert.equal(gate.SANITY_BUDGET, 0.5, "the real graph takes under 50% of real time");
});

// Run 50234149163 (AMD EPYC 9V45, 2 cores): the doubled graph at 38.7% of the calibration passed the old check.
test("C2: the failing run's measures fail the doubled graph and pass the real one", () => {
  const measured = { real: 0.367, reference: 1.858, seconds: 8 };
  const doubled = verdict({ ...measured, candidate: 0.719 });
  assert.equal(doubled.pass, false, `the doubled graph passes: ${JSON.stringify(doubled)}`);
  assert.ok(Math.abs(doubled.costlier - 0.719 / 0.367) < 1e-9, "its cost is read against the real graph's");
  assert.match(doubled.reason, /costlier/);
  const real = verdict({ ...measured, candidate: 0.367 });
  assert.equal(real.pass, true, `the real graph fails: ${JSON.stringify(real)}`);
  assert.ok(Math.abs(real.relative - 0.367 / 1.858) < 1e-9, "its share of the calibration is reported");
  assert.ok(Math.abs(real.ratio - 0.367 / 8) < 1e-9, "its share of real time is reported");
  assert.equal(real.reason, null);
});

// Run 50210834740: the doubled graph at 56.2% of the calibration, the real one at half of that.
test("C2: the 56.2% case fails the doubled graph", () => {
  const reference = 2;
  const candidate = 0.562 * reference;
  const result = verdict({ candidate, real: candidate / 2, reference, seconds: 8 });
  assert.equal(result.pass, false, `the doubled graph passes: ${JSON.stringify(result)}`);
  assert.equal(verdict({ candidate: candidate / 2, real: candidate / 2, reference, seconds: 8 }).pass, true);
});

test("C2: a real graph at 70% of the calibration or 50% of real time fails", () => {
  const atBound = verdict({ candidate: 0.7, real: 0.7, reference: 1, seconds: 8 });
  assert.equal(atBound.pass, false);
  assert.match(atBound.reason, /calibration/);
  const atBudget = verdict({ candidate: 4, real: 4, reference: 100, seconds: 8 });
  assert.equal(atBudget.pass, false);
  assert.match(atBudget.reason, /real time/);
  assert.equal(verdict({ candidate: 0.69, real: 0.69, reference: 1, seconds: 8 }).pass, true);
});

test("C2: a candidate just under 1.6 times the real graph passes, at 1.6 it fails", () => {
  assert.equal(verdict({ candidate: 1.59, real: 1, reference: 10, seconds: 8 }).pass, true);
  assert.equal(verdict({ candidate: 1.6, real: 1, reference: 10, seconds: 8 }).pass, false);
});

test("C2: measures that are not positive numbers are refused", () => {
  for (const bad of [{ candidate: 0 }, { real: -1 }, { reference: Number.NaN }, { seconds: undefined }])
    assert.throws(() => verdict({ candidate: 1, real: 1, reference: 2, seconds: 8, ...bad }), /positive/);
});
