// Estelita's moments on her own (#556, scene/whims.js): what she does alone between her quiet moments, chosen at
// random with weights by the hour, the weather and how tired she is.
const test = require("node:test");
const assert = require("node:assert/strict");
const whims = require("../scene/whims.js");

const CALM_STATES = ["watching_sea", "sitting"];

test("C1: a day alone in good weather is mostly calm, varied, and never the same thing twice in a row", () => {
  for (const seed of [1, 7, 42, 556]) {
    const day = whims.simulateDay(seed, { rain: false });
    assert.ok(day.awake > 12 * 3600 * 1000, `seed ${seed}: awake ${day.awake}`);
    // Calm: sitting, lying down or looking at the sea (her calm states and her calm whims).
    const calm = CALM_STATES.reduce((s, k) => s + (day.time[k] || 0), 0) + whims.CALM.reduce((s, k) => s + (day.time[k] || 0), 0);
    assert.equal(calm, day.calm, `seed ${seed}: the calm count adds up`);
    assert.ok(day.calm / day.awake >= 0.5, `seed ${seed}: calm ${(day.calm / day.awake).toFixed(3)} of her awake time`);
    const distinct = new Set(day.whims);
    assert.ok(distinct.size >= 6, `seed ${seed}: only ${[...distinct].join(", ")}`);
    for (const id of distinct) assert.ok(whims.WHIMS[id], id);
    for (let i = 1; i < day.whims.length; i++) assert.notEqual(day.whims[i], day.whims[i - 1], `seed ${seed}: ${day.whims[i]} twice in a row at ${i}`);
  }
});

test("C1: the same seed replays the same day", () => {
  assert.deepEqual(whims.simulateDay(9, { rain: false }).whims, whims.simulateDay(9, { rain: false }).whims);
});

test("C1: the catalog has the eight things of the list, each with a start, a middle and an end, and a fixed line", () => {
  assert.deepEqual(Object.keys(whims.WHIMS).sort(), ["dig", "gulls", "joy_run", "look_far", "roll", "scratch", "stick", "stretch"]);
  assert.deepEqual([...whims.LIVELY].sort(), ["dig", "gulls", "joy_run", "look_far", "roll", "stick"]);
  assert.deepEqual([...whims.CALM].sort(), ["scratch", "stretch"]);
  for (const [id, w] of Object.entries(whims.WHIMS)) {
    assert.ok(w.phases.length >= 3, id);
    for (const p of w.phases) assert.ok(typeof p.id === "string" && p.ms > 0, `${id}.${p.id}`);
    assert.match(w.line, /^Estelita /);
  }
});

test("C1: the autopilot's routine alone is at least 60% calm in every period", () => {
  const autopilot = require("../scene/autopilot.js");
  for (const [period, list] of Object.entries(autopilot.ROUTINE)) {
    const awake = list.filter((s) => s !== "sleeping");
    const calm = awake.filter((s) => CALM_STATES.includes(s));
    assert.ok(calm.length / awake.length >= 0.6, `${period}: ${calm.length}/${awake.length}`);
  }
});

test("C1: nextWhim never repeats the last one", () => {
  const rnd = whims.seeded(3);
  let last = null;
  for (let i = 0; i < 500; i++) {
    const id = whims.nextWhim({ hour: 9, rain: false, underUmbrella: false, energy: 0.8, last, liveliness: "lively" }, rnd);
    assert.ok(id);
    assert.notEqual(id, last);
    last = id;
  }
});
