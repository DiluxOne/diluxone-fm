// #524, C1: the calibration's frozen inventory is one preset's, rendered from a fixed seed, so it is the same on every
// run and every runner. INVENTORY_PRESET's demo sheet (seed 1) rendered twice for INVENTORY_SECONDS at the lightest
// Audio quality builds the same nodes and automation both times, and they are the frozen ones (regenerated with
// `node scripts/render-inventory.mjs` after a change to the graph or the engine). One preset only: the files that
// render every preset run alone (tests/suite-isolation.test.mts).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const HELPER = path.join(__dirname, "helpers", "render-inventory.js");
// Absent before #524: the test says so on an assertion rather than failing to load.
const inv = fs.existsSync(HELPER) ? require(HELPER) : {};

test("C1: the seeded inventory preset builds the same inventory twice, and it is the frozen one", { timeout: 5 * 60_000 }, async (t) => {
  assert.equal(typeof inv.presetInventory, "function", "tests/helpers/render-inventory.js counts what a preset's render builds");
  assert.ok(inv.INVENTORY_PRESET && inv.INVENTORY_PRESET.genre, "tests/helpers/render-inventory.js names the inventory preset");
  const audio = require("./helpers/web-audio.js");
  const name = audio.label(inv.INVENTORY_PRESET);
  const first = await inv.presetInventory(audio, inv.INVENTORY_PRESET);
  const second = await inv.presetInventory(audio, inv.INVENTORY_PRESET);
  t.diagnostic(`${name} builds ${JSON.stringify(inv.sorted(first.nodes))}`);
  assert.deepEqual(inv.sorted(second.nodes), inv.sorted(first.nodes), "two renders of the seeded sheet build the same nodes");
  assert.deepEqual(inv.sorted(second.automation), inv.sorted(first.automation), "two renders of the seeded sheet make the same automation calls");
  const hint = "run `node scripts/render-inventory.mjs` and paste its block into tests/helpers/render-inventory.js";
  assert.deepEqual(inv.sorted(first.nodes), inv.sorted(inv.NODE_INVENTORY), `the frozen node inventory is ${name}'s: ${hint}`);
  assert.deepEqual(inv.sorted(first.automation), inv.sorted(inv.AUTOMATION_INVENTORY), `the frozen automation inventory is ${name}'s: ${hint}`);
});
