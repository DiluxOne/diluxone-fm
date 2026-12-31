// Estelita's moments on her own (#556, scene/whims.js): what she does alone between her quiet moments, chosen at
// random with weights by the hour, the weather and how tired she is.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// scene/whims.js, asserted there first: without it every test here fails on that assertion, never on a missing module.
const WHIMS_FILE = path.join(__dirname, "..", "scene", "whims.js");
function loadWhims() {
  assert.ok(fs.existsSync(WHIMS_FILE), "scene/whims.js: Estelita's whims alone are there");
  return require(WHIMS_FILE);
}
const whims = new Proxy({}, { get: (_, key) => loadWhims()[key] });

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
  assert.ok(autopilot.ROUTINE, "the autopilot's routine is shared");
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

// ---- C2: night and rain ---------------------------------------------------------------------------------------

test("C2: an hour at night has none of the lively ones", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const from of [21, 22.5]) {
      const hour = whims.simulate(seed, { from, hours: 1, liveliness: "lively" });
      for (const id of hour.whims) assert.ok(whims.CALM.includes(id), `seed ${seed} at ${from}: ${id}`);
    }
  }
  for (let i = 0; i < 200; i++) {
    const id = whims.nextWhim({ hour: 23, energy: 1, liveliness: "lively" }, whims.seeded(i));
    assert.ok(whims.CALM.includes(id), id);
  }
});

test("C2: an hour of rain has none of the lively ones and never leaves the umbrella; away from it, nothing", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const hour = whims.simulate(seed, { from: 10, hours: 1, rain: true, liveliness: "lively" });
    assert.ok(hour.whims.length > 0, `seed ${seed}: she still stretches or scratches under the umbrella`);
    for (const id of hour.whims) assert.ok(whims.CALM.includes(id), `seed ${seed}: ${id}`);
    assert.equal(hour.leftUmbrella, false);
  }
  assert.equal(whims.nextWhim({ hour: 10, rain: true, underUmbrella: false, energy: 1 }, whims.seeded(1)), null);
});

test("C2: in the rain, on the Estelita model, she only does calm things and stays under the umbrella", () => {
  const { load, seeded } = require("./helpers/scene-sandbox.js");
  loadWhims();
  const FM = load(["whims.js", "estelita.js"], { beach: true });
  const events = [];
  FM.activity = { emit: (e) => events.push(e) };
  const U = FM.beach.UMBRELLA;
  const pole = FM.space.toGround(U[0], U[1]);
  const spot = FM.space.fromGround(pole.X - 0.25, Math.max(1, pole.Z - 0.45));
  const shelter = { kind: "visit", id: "shelter", shelter: true, x: U[0], y: U[1] + 60, spot, gait: "trot", wake: true, still: "down", face: Math.PI - 0.5 };
  const dog = FM.estelita.create({ random: seeded(5), liveliness: "lively" });
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, hour: 10, period: "day", life: { interest: () => shelter } };
  const shade = FM.space.FOOTPRINT.umbrellaShade + FM.space.FOOTPRINT.estelita;
  const FRAME = 1000 / 30;
  let refused = null;
  for (let i = 0; i < 30 * 3600; i++) {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    if (i === 30 * 120) refused = dog.whim("joy_run", t);
    if (i < 30 * 60) continue; // the walk there
    const [x, y] = dog.position;
    const g = FM.space.toGround(x, y);
    assert.ok(Math.hypot(g.X - pole.X, g.Z - pole.Z) < shade, `frame ${i}: out from under the umbrella at ${x.toFixed(0)},${y.toFixed(0)}`);
  }
  const done = events.filter((e) => e.kind === "estelita_whim").map((e) => e.whim);
  assert.ok(done.length > 0, "she still does calm things under the umbrella");
  for (const id of done) assert.ok(FM.whims.CALM.includes(id), id);
  assert.deepEqual({ ...refused }, { ok: false, reason: "rain" });
});
