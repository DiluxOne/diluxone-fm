// When a setting reaches the air (#529, A11): next to each setting that applies at a block or vote boundary, the
// control center says "Se aplica en m:ss" from the live block clock, or "al próximo bloque" without one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator } = require("./helpers/simulator-page");

const ui = () => openSimulator({ scripts: ["ui.js"] }).window.FMUI;

test("C3: with 12 minutes left in the block, the label says it applies in 12:00", () => {
  const now = Date.UTC(2026, 11, 18, 21, 0, 0);
  assert.equal(ui().applyLabel({ endsAt: now + 12 * 60_000 }, now), "Se aplica en 12:00");
  assert.equal(ui().applyLabel({ endsAt: now + 65_000 }, now), "Se aplica en 1:05");
  // The boundary just passed: never a negative time.
  assert.equal(ui().applyLabel({ endsAt: now - 5_000 }, now), "Se aplica en 0:00");
});

test("C3: without a live block clock, it applies at the next block", () => {
  for (const block of [null, undefined, {}, { endsAt: "soon" }]) assert.equal(ui().applyLabel(block, Date.now()), "Se aplica al próximo bloque");
});
