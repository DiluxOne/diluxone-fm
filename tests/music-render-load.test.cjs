// The loaded render test (#453): the heaviest genre at the lightest Audio quality, under load, costs well under a
// fixed calibration render that does not use the radio's graph. Its measure is the render's own CPU time
// (`process.cpuUsage`), the load being other processes, and the gate is relative (real against the calibration,
// interleaved under one load), so contention hits both sides alike while a costlier graph does not move the
// reference. The `test` script runs this file alone, in its own `node --test` after every other test file has
// finished (tests/suite-isolation.test.mts), so its load slows no other file. The `.cjs` keeps it out of the parallel
// glob.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const HELPER = path.join(__dirname, "helpers", "render-load.js");
// Absent before #453: the test says so on an assertion rather than failing to load.
const load = fs.existsSync(HELPER) ? require(HELPER) : {};
const { label } = require("./helpers/web-audio.js");
const LONG = { timeout: 15 * 60_000 };
const pct = (ratio) => `${(ratio * 100).toFixed(1)}%`;
// The heaviest preset, searched once (the search renders every preset), and one loaded session for both tests: the
// real graph and the doubled stand-in, interleaved with the calibration under the same load (#453, C4).
let session = null;
const loaded = () =>
  (session ??= (async () => {
    const top = await load.heaviest();
    const result = await load.compare(top.sheet, { bpm: top.bpm, candidates: { real: load.realRender, doubled: load.doubledRender } });
    return { top, result };
  })());

// C4 (#453): the two serial render files ran ahead of the end-to-end suite long enough to push the `test` job past its
// 30-minute limit (run 49250453098). What they render, in seconds of audio, stays under a budget: about half of what
// they rendered then (934 s, now 472 s), so a longer render, another try or another loaded session shows here first.
const PLANNED_BUDGET_SECONDS = 480;
test("C4: the serial render files render at most 480 s of audio in all", () => {
  assert.equal(typeof load.plannedSeconds, "function", "tests/helpers/render-load.js says what the render files render");
  const { PRESETS } = require("./helpers/web-audio.js");
  const planned = load.plannedSeconds(PRESETS.length);
  assert.ok(planned.total <= PLANNED_BUDGET_SECONDS, `the render files render ${planned.total} s of audio (load ${planned.load} s, cost ${planned.cost} s)`);
});

// The load is other processes: while it is up, this process's CPU clock (the one the render is timed on) barely
// moves, so the busy loops are never read as the render's cost.
test("C1: the busy loops run in other processes, outside the CPU time the render is measured on", async () => {
  assert.equal(typeof load.burn, "function", "tests/helpers/render-load.js loads the machine");
  const stop = load.burn(2);
  const from = process.cpuUsage();
  try {
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    await stop();
  }
  const { user, system } = process.cpuUsage(from);
  const ms = (user + system) / 1000;
  assert.ok(ms < 300, `this process spent ${ms.toFixed(0)} ms of CPU in 1 s while the machine was loaded`);
});

// A child that cannot start emits `error`: burn() handles it, and its stop still resolves.
test("C1: the busy loops survive a child that fails to start", async () => {
  const stop = load.burn(1, "/nonexistent/node-for-the-render-load-test");
  await new Promise((r) => setTimeout(r, 200));
  await stop();
});

// The reference never depends on the graph under test (#453's review): with the radio's graph and render out of
// reach, the calibration still renders, so a costlier graph cannot make the reference costlier too.
test("C3: the calibration render does not use the radio's graph", LONG, async () => {
  assert.equal(typeof load.calibrationRender, "function", "tests/helpers/render-load.js has a fixed calibration render");
  const { FM } = require("./helpers/web-audio.js");
  const { buildGraph, sheetEngine } = FM.music;
  const { measure } = FM.renderCost;
  const away = () => {
    throw new Error("the calibration used the radio's graph");
  };
  FM.music.buildGraph = FM.music.sheetEngine = FM.renderCost.measure = away;
  try {
    const result = await load.calibrationRender(null, { seconds: 1 });
    assert.equal(result.seconds, 1);
    assert.ok(result.renderSeconds > 0, "the calibration takes CPU time");
  } finally {
    Object.assign(FM.music, { buildGraph, sheetEngine });
    FM.renderCost.measure = measure;
  }
});

// The maintainer's measure (#453): CPU time still moves with a shared runner's contention (31.0% against a fixed 30%),
// so the gate is relative. Under one load, in this process, the real graph and the fixed calibration are rendered
// interleaved, the least of TRIES each; the real one must take under RELATIVE_BOUND of the calibration's time.
// Contention hits both sides alike. A loose absolute bound only says the real render stays well under real time.
test("C1: under load the heaviest genre at the lightest Audio quality costs well under the calibration", LONG, async (t) => {
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with the calibration under load");
  assert.equal(load.RELATIVE_BOUND, 0.7, "the real graph takes under 70% of the calibration's CPU time");
  assert.equal(load.SANITY_BUDGET, 0.5, "the loose absolute bound is 50% of real time");
  const { top, result } = await loaded();
  const real = result.candidates.real;
  t.diagnostic(`${label(top.preset)} under load: ${pct(real.ratio)} of real time, calibration ${pct(result.reference.ratio)}, relative ${pct(real.relative)}`);
  assert.ok(real.relative < load.RELATIVE_BOUND, `${label(top.preset)} takes ${pct(real.relative)} of the calibration's time under load`);
  assert.ok(real.ratio < load.SANITY_BUDGET, `${label(top.preset)} under load takes ${pct(real.ratio)} of real time`);
});

// C3 (#453): the loaded check tells a costlier graph apart. The heaviest sheet rendered through a stand-in twice as
// costly (the real render run twice back to back, for the test only), against the same fixed calibration in the same
// loaded session, is reported over the relative bound.
test("C3: a music graph twice as costly fails the loaded check", LONG, async (t) => {
  assert.equal(typeof load.doubledRender, "function", "tests/helpers/render-load.js has a doubled-cost stand-in");
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with the calibration under load");
  const { top, result } = await loaded();
  const doubled = result.candidates.doubled;
  t.diagnostic(`${label(top.preset)} at twice the cost under load: relative ${pct(doubled.relative)}`);
  assert.ok(doubled.relative >= load.RELATIVE_BOUND, `a doubled graph passes the loaded check at ${pct(doubled.relative)} of the calibration`);
});
