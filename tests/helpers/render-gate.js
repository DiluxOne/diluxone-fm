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
// 50234149163).
// #557: 1.4, not 1.6. On the organisation's VM (AMD EPYC 7763) the doubled graph measured 1.97, 2.04, 2.03 and 2.09
// times the real graph in runs 50461303985, 50458380337, 50457155580 and 50451862404, and 1.58 in run 50462544921,
// where every try of the real graph was slow (1.450, 1.559 and 1.686 s against about 1.2 s elsewhere): the real side
// was inflated by about 21% (1.450 / 1.2) and 1.6 failed the run. At 1.4 a doubled graph (about 2.0) still fails with
// the real side slowed by up to 43% (2.0 / 1.4), twice the worst noise seen, and a candidate that costs the same as the
// real graph, or 10% more, stays under it unless noise inflates it by 27% or more (1.4 / 1.1), above the 21% seen.
// It still tells one graph from two: a measure that cannot (a ratio near 1) passes the doubled graph, and the loaded
// test's C3 fails on it. The median or each try's pair would not help: in the failed run all three real tries were
// slow. RELATIVE_BOUND and SANITY_BUDGET, the bounds that guard the radio, do not move.
const COSTLIER_FACTOR = 1.4;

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

// #557, C3 (the maintainer's answer, option 1): the noise of a loaded session can fall on one side alone (every try of
// the real graph slow in run 50462544921), so when the doubled graph passes the first session, the session runs once
// more and the check fails only if it passes again. The radio's own bounds are judged on the first session alone.
// At most LOADED_SESSIONS sessions, which tests/helpers/render-load.js plannedSeconds counts as the worst case.
const LOADED_SESSIONS = 2;

// `verdicts`: loadedVerdict's verdict on the doubled graph in each session so far, in order. Resolves `told` (true:
// told apart from the real graph; false: passed every session; null: not decided yet) and whether to run once more.
function costlierDecision(verdicts) {
  if (!Array.isArray(verdicts) || verdicts.length < 1 || verdicts.length > LOADED_SESSIONS || verdicts.some((v) => !v || typeof v.pass !== "boolean"))
    throw new RangeError(`one to ${LOADED_SESSIONS} sessions' verdicts, got ${JSON.stringify(verdicts)}`);
  // A session after one that told it apart never runs.
  if (verdicts.slice(0, -1).some((v) => !v.pass)) throw new RangeError("a session ran after the doubled graph was told apart");
  const last = verdicts[verdicts.length - 1];
  if (!last.pass) return { told: true, retry: false };
  if (verdicts.length < LOADED_SESSIONS) return { told: null, retry: true };
  return { told: false, retry: false };
}

module.exports = { RELATIVE_BOUND, SANITY_BUDGET, COSTLIER_FACTOR, LOADED_SESSIONS, loadedVerdict, costlierDecision };
