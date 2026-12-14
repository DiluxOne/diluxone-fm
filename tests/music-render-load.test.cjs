// The loaded render test (#453): the heaviest genre at the lightest Audio quality renders well under real time while
// every core is busy. Its measure is the render's own CPU time (`process.cpuUsage`), the load being other processes,
// so the scheduler does not move it. The `test` script runs this file alone, in its own `node --test` after every
// other test file has finished (tests/suite-isolation.test.mts), so its load slows no other file. The `.cjs` keeps it
// out of the parallel glob.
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

test("C1: at the lightest Audio quality the heaviest genre still renders well under real time while every core is busy", LONG, async (t) => {
  assert.equal(typeof load.loaded, "function", "tests/helpers/render-load.js measures a render under load");
  assert.equal(load.LOADED_BUDGET, 0.3, "the loaded bound is 30% of real time");
  const top = await heaviest();
  const result = await load.loaded(top.sheet, { bpm: top.bpm });
  t.diagnostic(`${label(top.preset)} under load: ${pct(result.ratio)} of real time`);
  assert.ok(result.ratio < load.LOADED_BUDGET, `${label(top.preset)} under load takes ${pct(result.ratio)} of real time`);
});

// C3 (#453): the loaded check tells a costlier graph apart. The heaviest sheet rendered through a stand-in twice as
// costly (the real render run twice back to back, for the test only), under the same load, is reported over the
// bound. The whole demo, like the check: its first seconds are lighter, and 8 s of it doubled sits too near the bound.
test("C3: a music graph twice as costly fails the loaded check", LONG, async (t) => {
  assert.equal(typeof load.doubledRender, "function", "tests/helpers/render-load.js has a doubled-cost stand-in");
  const top = await heaviest();
  const result = await load.loaded(top.sheet, { bpm: top.bpm, render: load.doubledRender });
  t.diagnostic(`${label(top.preset)} at twice the cost under load: ${pct(result.ratio)} of real time`);
  assert.ok(result.ratio >= load.LOADED_BUDGET, `a doubled graph passes the loaded check at ${pct(result.ratio)} of real time`);
});
