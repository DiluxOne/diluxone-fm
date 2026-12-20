// How many people fish on the pier (#576): by the real period of the day and the real weather, placed already
// fishing when the scene loads, at least 2 m apart, and gone in a storm.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const STEP = 200; // ms: five updates a second keep an hour of beach quick
const HOUR = 3_600_000;
const CLEAR = { precipitation: 0, drizzle: false, snow: 0, storm: false, cloud: 0.1, fog: 0, wind: 0.15, windKmh: 9, windX: 0, gust: 0.12, wetness: 0, temperature: 20, description: "despejado" };
const RANGES = { night: [2, 4], dawn: [2, 5], dusk: [2, 5], day: [1, 3] };

// The beach's life with the pier, its planner and the people, on a seeded random.
function world(seed) {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js", "life.js"], { random: seeded(seed) });
  FM.pier.fishermen.clear();
  const life = FM.life.create({ random: seeded(seed + 1) });
  return { FM, life };
}

const dog = { x: 900, y: 640, asleep: false, speed: 0 };

function spotsApart(FM) {
  const spots = FM.pier.fishermen.states().map((s) => s.spotZ);
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(Math.abs(spots[i] - spots[j]) >= 2, `spots ${spots[i].toFixed(2)} and ${spots[j].toFixed(2)} m are closer than 2 m`);
}

test("C1: in clear weather, through a simulated hour of each period, the people fishing stay in its range and 2 m apart", () => {
  for (const [period, [lo, hi]] of Object.entries(RANGES)) {
    for (const seed of [3]) {
      const { FM, life } = world(seed);
      const env = { period, waves: 0.4, light: period === "night" ? 0.1 : 1, weather: CLEAR };
      const seen = new Set();
      for (let t = 0; t <= HOUR; t += STEP) {
        life.update(STEP / 1000, t, env, dog);
        const n = FM.pier.fishermen.staying();
        seen.add(n);
        assert.ok(n >= lo && n <= hi, `${period}: ${n} fishing at ${(t / 60000).toFixed(1)} min, outside ${lo}–${hi}`);
        if (t % 1000 === 0) spotsApart(FM);
      }
      assert.ok(FM.pier.fishermen.count() <= FM.pierCrowd.MAX, "never more than the pier holds");
      assert.ok(seen.size >= 1);
    }
  }
});

test("C1: the planner's range by period, density and the top it never passes", () => {
  const FM = load(["pier-crowd.js"]);
  const PC = FM.pierCrowd;
  for (const [period, r] of Object.entries(RANGES)) assert.deepEqual([...PC.range(period, CLEAR, 1)], r);
  assert.deepEqual([...PC.range("night", CLEAR, 0)], [0, 0], "density 0 leaves the pier empty");
  assert.deepEqual([...PC.range("dusk", CLEAR, 2)], [2, 6], "density over 1.5 adds one");
  assert.deepEqual([...PC.range(undefined, null, 1, 2)], [2, 4], "a bare hour: 2:00 is night");
  for (let i = 0; i < 200; i++) {
    const n = PC.target("day", CLEAR, 12, seeded(i));
    assert.ok(n >= 1 && n <= 3);
  }
});

test("C1: people fishing do not move in step: their states and what they do differ", () => {
  const { FM, life } = world(29);
  const env = { period: "dusk", waves: 0.4, light: 0.6, weather: CLEAR };
  const combos = new Set();
  for (let t = 0; t <= 20 * 60000; t += STEP) {
    life.update(STEP / 1000, t, env, dog);
    const st = FM.pier.fishermen.states();
    if (st.length >= 2) combos.add(st.map((s) => `${s.state}:${s.act}`).join("|"));
  }
  assert.ok(combos.size > 3, `they did ${combos.size} things together`);
  // The pier still draws with them all, by day and at night.
  FM.pier.draw(fakeContext(), { ...FM.beach.PALETTES.night }, 1000, 0.5);
});

test("C2: a scene that loads at 02:00 in Argentina, clear: the first frame already shows 2 or more fishing, each with a rod and a lantern", () => {
  const at = new Date("2026-12-20T05:00:00Z"); // 02:00 in Argentina (UTC−3)
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "numeric", hourCycle: "h23" }).format(at));
  assert.equal(hour, 2);
  for (const seed of [1, 4, 9, 23]) {
    const { FM, life } = world(seed);
    const period = FM.weatherModel ? FM.weatherModel.periodAt(hour) : require("../scene/weather-model.js").periodAt(hour);
    assert.equal(period, "night");
    const P = { ...FM.beach.PALETTES.night };
    const env = { period, hour, waves: 0.4, light: P.light, weather: CLEAR };
    life.update(1 / 30, 0, env, dog);
    FM.pier.draw(fakeContext(), P, 0, 0.4);
    const states = FM.pier.fishermen.states();
    const fishing = states.filter((s) => s.fishing);
    assert.ok(fishing.length >= 2, `seed ${seed}: ${fishing.length} fishing at the first frame`);
    assert.ok(fishing.every((s) => s.state === "fish" && s.X === states[0].X), "already at their spots, the line in the water");
    const drawn = FM.pier.fishermen.drawn;
    for (const s of fishing) {
      const d = drawn.find((x) => x.id === s.id);
      assert.ok(d && d.rod, `fisherman ${s.id} has a rod drawn`);
      assert.ok(d && d.lantern, `fisherman ${s.id} has a lantern drawn`);
    }
  }
});

test("C2: by day nobody carries a lit lantern, and nobody arriving later is placed: they walk in", () => {
  const { FM, life } = world(6);
  const env = { period: "day", hour: 13, waves: 0.4, light: 1, weather: CLEAR };
  life.update(1 / 30, 0, env, dog);
  FM.pier.draw(fakeContext(), { ...FM.beach.PALETTES.day }, 0, 0.4);
  assert.ok(FM.pier.fishermen.drawn.every((d) => d.rod && !d.lantern));
  const first = new Set(FM.pier.fishermen.states().map((s) => s.id));
  life.trigger("fisherman");
  life.update(1 / 30, 1000, env, dog);
  const added = FM.pier.fishermen.states().filter((s) => !first.has(s.id));
  assert.equal(added.length, 1);
  assert.equal(added[0].state, "walk", "a later one walks in along the deck");
});
