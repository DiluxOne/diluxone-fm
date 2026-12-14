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

test("C1: at the lightest Audio quality the heaviest genre still renders well under real time while every core is busy", LONG, async (t) => {
  assert.equal(typeof load.loaded, "function", "tests/helpers/render-load.js measures a render under load");
  assert.equal(load.LOADED_BUDGET, 0.7, "the loaded bound is 70% of real time");
  const top = await load.heaviest();
  const result = await load.loaded(top.sheet, { bpm: top.bpm });
  t.diagnostic(`${label(top.preset)} under load: ${pct(result.ratio)} of real time`);
  assert.ok(result.ratio < load.LOADED_BUDGET, `${label(top.preset)} under load takes ${pct(result.ratio)} of real time`);
});
