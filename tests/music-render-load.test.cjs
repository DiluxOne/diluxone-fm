// The loaded render test (#453): the heaviest genre at the lightest Audio quality renders well under real time while
// every core is busy. The `test` script runs this file alone, in its own `node --test` after every other test file
// has finished (tests/suite-isolation.test.mts): its measure is the wall clock under a load of its own, which the
// parallel files would inflate and which would slow them down. The `.cjs` keeps it out of the parallel glob.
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

test("C1: at the lightest Audio quality the heaviest genre still renders well under real time while every core is busy", LONG, async (t) => {
  assert.equal(typeof load.loaded, "function", "tests/helpers/render-load.js measures a render under load");
  assert.equal(load.LOADED_BUDGET, 0.45, "the loaded bound is 45% of real time");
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
