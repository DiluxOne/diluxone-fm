// The loaded render test (#453): the heaviest genre at the lightest Audio quality, under load, costs well under the
// same graph twice as costly. Its measure is the render's own CPU time (`process.cpuUsage`), the load being other
// processes, and the gate is relative (real against doubled, interleaved under one load), so contention hits both
// sides alike. The `test` script runs this file alone, in its own `node --test` after every other test file has
// finished (tests/suite-isolation.test.mts), so its load slows no other file. The `.cjs` keeps it out of the parallel glob.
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
// The heaviest preset, searched once for both tests (the search renders every preset).
let top = null;
const heaviest = async () => (top ??= await load.heaviest());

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

// The maintainer's measure (#453): CPU time still moves with a shared runner's contention (31.0% against a fixed 30%),
// so the gate is relative. Under one load, in this process, the real graph and the doubled-cost stand-in are rendered
// interleaved, the least of TRIES each; the real one must take under RELATIVE_BOUND of the doubled one's time.
// Contention hits both sides alike. A loose absolute bound only says the real render stays well under real time.
test("C1: under load the heaviest genre at the lightest Audio quality costs well under a graph twice as costly", LONG, async (t) => {
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with a doubled one under load");
  assert.equal(load.RELATIVE_BOUND, 0.7, "the real graph takes under 70% of the doubled graph's CPU time");
  assert.equal(load.SANITY_BUDGET, 0.5, "the loose absolute bound is 50% of real time");
  const top = await heaviest();
  const result = await load.compare(top.sheet, { bpm: top.bpm });
  t.diagnostic(`${label(top.preset)} under load: ${pct(result.candidate.ratio)} of real time, doubled ${pct(result.reference.ratio)}, relative ${pct(result.relative)}`);
  assert.ok(result.relative < load.RELATIVE_BOUND, `${label(top.preset)} takes ${pct(result.relative)} of a doubled graph's time under load`);
  assert.ok(result.candidate.ratio < load.SANITY_BUDGET, `${label(top.preset)} under load takes ${pct(result.candidate.ratio)} of real time`);
});

// C3 (#453): the relative check tells a costlier graph apart. The heaviest sheet rendered through a stand-in twice as
// costly (the real render run twice back to back, for the test only), against the same reference under the same
// load, is reported over the relative bound.
test("C3: a music graph twice as costly fails the loaded check", LONG, async (t) => {
  assert.equal(typeof load.doubledRender, "function", "tests/helpers/render-load.js has a doubled-cost stand-in");
  assert.equal(typeof load.compare, "function", "tests/helpers/render-load.js compares the graph with a doubled one under load");
  const top = await heaviest();
  const result = await load.compare(top.sheet, { bpm: top.bpm, candidate: load.doubledRender });
  t.diagnostic(`${label(top.preset)} at twice the cost under load: relative ${pct(result.relative)}`);
  assert.ok(result.relative >= load.RELATIVE_BOUND, `a doubled graph passes the loaded check at ${pct(result.relative)} of the reference`);
});
