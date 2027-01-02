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
  assert.equal(gate.COSTLIER_FACTOR, 1.4, "a graph costing 1.4 times the real one fails");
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

test("C2: a candidate just under 1.4 times the real graph passes, at 1.4 it fails", () => {
  assert.equal(verdict({ candidate: 1.39, real: 1, reference: 10, seconds: 8 }).pass, true);
  assert.equal(verdict({ candidate: 1.4, real: 1, reference: 10, seconds: 8 }).pass, false);
});

// #557, C1: the five merge queue runs on the organisation's VM (AMD EPYC 7763). In run 50462544921 every try of the
// real graph was slow (1.450, 1.559 and 1.686 s against about 1.2 s elsewhere) and the doubled graph measured 1.58
// times the least of them; in runs 50461303985, 50458380337, 50457155580 and 50451862404 it measured 1.97, 2.04, 2.03
// and 2.09 times a real graph of about 1.2 s. The doubled graph fails in all five, the real graph passes in all five.
const VM_RUNS = [
  { run: 50462544921, real: Math.min(1.45, 1.559, 1.686), costlier: 1.58 },
  { run: 50461303985, real: 1.2, costlier: 1.97 },
  { run: 50458380337, real: 1.2, costlier: 2.04 },
  { run: 50457155580, real: 1.2, costlier: 2.03 },
  { run: 50451862404, real: 1.2, costlier: 2.09 },
];
test("C1: the five VM runs fail the doubled graph and pass the real one", () => {
  // The real graph near 45% of the calibration and well under real time, as the runs measured it: only the
  // costlier bound is under test here.
  for (const { run, real, costlier } of VM_RUNS) {
    const measured = { real, reference: real / 0.45, seconds: 8 };
    const doubled = verdict({ ...measured, candidate: costlier * real });
    assert.equal(doubled.pass, false, `run ${run}: the doubled graph passes at ${costlier}: ${JSON.stringify(doubled)}`);
    assert.match(doubled.reason, /costlier/, `run ${run}`);
    const own = verdict({ ...measured, candidate: real });
    assert.equal(own.pass, true, `run ${run}: the real graph fails: ${JSON.stringify(own)}`);
  }
});

// #557, C2: a candidate that costs the same as the real graph, or 10% more, is not failed for being costlier, also
// when the noise seen on the VM (the real side read 21% slow, the candidate not) falls on the candidate instead.
test("C2: a candidate as costly as the real graph, or 10% more, is not costlier", () => {
  const measured = { real: 1.2, reference: 1.2 / 0.45, seconds: 8 };
  for (const factor of [1, 1.1, 1.1 * (1.45 / 1.2)]) {
    const result = verdict({ ...measured, candidate: factor * measured.real });
    assert.equal(result.pass, true, `a candidate at ${factor.toFixed(3)} times the real graph fails: ${JSON.stringify(result)}`);
    assert.doesNotMatch(String(result.reason), /costlier/);
  }
});

test("C2: measures that are not positive numbers are refused", () => {
  for (const bad of [{ candidate: 0 }, { real: -1 }, { reference: Number.NaN }, { seconds: undefined }])
    assert.throws(() => verdict({ candidate: 1, real: 1, reference: 2, seconds: 8, ...bad }), /positive/);
});

// #557, C3 (the maintainer's answer, option 1): when the doubled graph passes the first loaded session, the session
// runs once more and the check fails only if it passes again. A pure decision over each session's verdict on the
// doubled graph: the first fails it, so no retry; the first passes and the second fails it; both pass, so the check
// fails. Never more than two sessions.
const decide = (verdicts) => {
  assert.equal(typeof gate.costlierDecision, "function", "tests/helpers/render-gate.js decides whether to run the session again");
  return gate.costlierDecision(verdicts);
};
test("C3: the doubled graph is told apart in the first session, so no retry", () => {
  assert.deepEqual(decide([{ pass: false }]), { told: true, retry: false });
});
test("C3: the first session passes the doubled graph, so it runs once more", () => {
  assert.deepEqual(decide([{ pass: true }]), { told: null, retry: true });
});
test("C3: the first session passes the doubled graph and the second fails it", () => {
  assert.deepEqual(decide([{ pass: true }, { pass: false }]), { told: true, retry: false });
});
test("C3: both sessions pass the doubled graph, so the check fails", () => {
  assert.deepEqual(decide([{ pass: true }, { pass: true }]), { told: false, retry: false });
});
test("C3: the decision takes one or two sessions' verdicts, no more", () => {
  assert.equal(gate.LOADED_SESSIONS, 2, "at most two loaded sessions");
  for (const bad of [[], [{ pass: false }, { pass: false }], [{ pass: true }, { pass: true }, { pass: false }], [{}], null])
    assert.throws(() => decide(bad), RangeError, JSON.stringify(bad));
});
