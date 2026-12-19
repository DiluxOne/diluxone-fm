// The loaded render check's decision (#453, #524): a pure function over the CPU seconds one loaded session measured
// (tests/helpers/render-load.js compare). No Web Audio and no busy loops here, so a parallel test may use it.
"use strict";

// The radio's bounds (#453, the maintainer's answer; fixed, neither moves to get a run through). Under one load, in one
// process, the real graph must take under RELATIVE_BOUND of a fixed calibration render's CPU time (contention hits
// both alike), and under SANITY_BUDGET of real time, a loose absolute bound.
const RELATIVE_BOUND = 0.7;
const SANITY_BUDGET = 0.5;
// A graph that costs this many times the real graph's CPU time measured in the same loaded session fails (#524). The
// doubled graph measured against a fixed share of the calibration passed on one CPU family (35% to 39% of it on an AMD
// EPYC 9V45) and sat at 56% on another, while against the real graph it stays near 2 on both (1.96 in run
// 50234149163): 1.6 leaves room for a try's noise on either side.
const COSTLIER_FACTOR = 1.6;

const positive = (name, value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive number of seconds, got ${value}`);
};

// `candidate`: the CPU seconds the graph under check took; `real`: the radio's real graph's, in the same session (the
// candidate itself when it is the real graph); `reference`: the calibration's; `seconds`: the audio each rendered.
// Resolves whether it passes, its ratios and, when it fails, why.
function loadedVerdict({ candidate, real, reference, seconds }) {
  positive("candidate", candidate);
  positive("real", real);
  positive("reference", reference);
  positive("seconds", seconds);
  const costlier = candidate / real;
  const relative = candidate / reference;
  const ratio = candidate / seconds;
  let reason = null;
  if (costlier >= COSTLIER_FACTOR) reason = `costlier: ${costlier.toFixed(2)} times the real graph (at least ${COSTLIER_FACTOR} fails)`;
  else if (relative >= RELATIVE_BOUND) reason = `${(relative * 100).toFixed(1)}% of the calibration (at least ${RELATIVE_BOUND * 100}% fails)`;
  else if (ratio >= SANITY_BUDGET) reason = `${(ratio * 100).toFixed(1)}% of real time (at least ${SANITY_BUDGET * 100}% fails)`;
  return { pass: reason === null, costlier, relative, ratio, reason };
}

module.exports = { RELATIVE_BOUND, SANITY_BUDGET, COSTLIER_FACTOR, loadedVerdict };
