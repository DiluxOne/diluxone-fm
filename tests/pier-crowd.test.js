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
  assert.ok(FM.pierCrowd, "the pier's crowd has its planner (scene/pier-crowd.js)");
  assert.ok(FM.pier.fishermen, "the pier keeps a list of the people fishing");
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
  assert.ok(PC, "the pier's crowd has its planner (scene/pier-crowd.js)");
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

test("C2: a scene that loads at 02:00 in Argentina, clear: the first frame already shows 2 or more fishing, each with a rod and no lantern", () => {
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
      assert.deepEqual(Object.keys(d).sort(), ["id", "rod"], `fisherman ${s.id} carries no lantern (#662)`);
    }
  }
});

test("C2: by day everyone has a rod and no lantern, and nobody arriving later is placed: they walk in", () => {
  const { FM, life } = world(6);
  const env = { period: "day", hour: 13, waves: 0.4, light: 1, weather: CLEAR };
  life.update(1 / 30, 0, env, dog);
  FM.pier.draw(fakeContext(), { ...FM.beach.PALETTES.day }, 0, 0.4);
  assert.ok(FM.pier.fishermen.drawn.every((d) => d.rod && !("lantern" in d)));
  const first = new Set(FM.pier.fishermen.states().map((s) => s.id));
  life.trigger("fisherman");
  life.update(1 / 30, 1000, env, dog);
  const added = FM.pier.fishermen.states().filter((s) => !first.has(s.id));
  assert.equal(added.length, 1);
  assert.equal(added[0].state, "walk", "a later one walks in along the deck");
});

// A night with people fishing, then the weather given: what the pier does over the next hour.
function weatherTurns(seed, weather) {
  const { FM, life } = world(seed);
  const env = { period: "night", hour: 23, waves: 0.4, light: 0.1, weather: CLEAR };
  let t = 0;
  for (; t <= 60_000; t += STEP) life.update(STEP / 1000, t, env, dog);
  const before = FM.pier.fishermen.staying();
  assert.ok(before >= 2, "people fishing before the weather turns");
  env.weather = weather;
  return { FM, life, env, t, before };
}

test("C3: a storm, wind from 50 km/h or gusts from 70 km/h: everyone reels in and walks off, and nobody comes for the next hour", () => {
  const cases = {
    storm: { ...CLEAR, storm: true, precipitation: 0.8, windKmh: 30, gust: 0.4, description: "tormenta" },
    wind: { ...CLEAR, windKmh: 50, gust: 0.5 },
    gusts: { ...CLEAR, windKmh: 30, gust: 70 / 90 },
  };
  for (const [name, weather] of Object.entries(cases)) {
    const { FM, life, env, t: from } = weatherTurns(11, weather);
    let t = from + STEP;
    life.update(STEP / 1000, t, env, dog);
    assert.equal(FM.pier.fishermen.staying(), 0, `${name}: everyone is on their way out`);
    const leaving = FM.pier.fishermen.states();
    assert.ok(leaving.every((s) => s.leaving && (s.state === "reel" || s.state === "walk")), `${name}: they reel in and walk`);
    let gone = null;
    for (t += STEP; t <= from + HOUR; t += STEP) {
      life.update(STEP / 1000, t, env, dog);
      assert.equal(FM.pier.fishermen.staying(), 0, `${name}: somebody came back in the storm at ${((t - from) / 60000).toFixed(1)} min`);
      if (gone === null && FM.pier.fishermen.count() === 0) gone = t;
    }
    assert.ok(gone !== null && gone - from < 60_000, `${name}: they are off the pier within a minute`);
    life.trigger("fisherman"); // not even the dev center's button brings one into a storm
    life.update(STEP / 1000, (t += STEP), env, dog);
    assert.equal(FM.pier.fishermen.count(), 0);
    // It passes: people come back.
    env.weather = CLEAR;
    for (const end = t + 20 * 60000; t <= end; t += STEP) life.update(STEP / 1000, t, env, dog);
    assert.ok(FM.pier.fishermen.staying() >= 1, `${name}: they come back once it passes`);
  }
});

test("C3: in rain alone 1 or 2 stay, in a hood and a raincoat, never under an umbrella", () => {
  for (const seed of [11, 12, 13]) {
    const rain = { ...CLEAR, precipitation: 0.5, cloud: 1, description: "lluvia" };
    const { FM, life, env, t: from } = weatherTurns(seed, rain);
    for (let t = from + STEP; t <= from + HOUR; t += STEP) {
      life.update(STEP / 1000, t, env, dog);
      const n = FM.pier.fishermen.staying();
      assert.ok(n >= 1 && n <= 2, `seed ${seed}: ${n} fishing in the rain at ${((t - from) / 60000).toFixed(1)} min`);
      if (t % 5000 === 0) {
        for (const s of FM.pier.fishermen.states().filter((x) => !x.leaving)) {
          assert.equal(s.look.hat, "hood", "a hood up");
          assert.equal(s.look.raincoat, true, "a raincoat");
          assert.equal(s.look.umbrella, null, "never an umbrella");
        }
      }
    }
  }
});

test("C3: below 8 °C one fewer at the top, in warm clothes; with no reading the hour alone decides", () => {
  const FM = load(["pier-crowd.js"]);
  const PC = FM.pierCrowd;
  assert.ok(PC, "the pier's crowd has its planner (scene/pier-crowd.js)");
  assert.deepEqual([...PC.range("dawn", { ...CLEAR, temperature: 6 }, 1)], [2, 4]);
  assert.deepEqual([...PC.range("day", { ...CLEAR, temperature: 6 }, 1)], [1, 2]);
  assert.deepEqual([...PC.range("night", { ...CLEAR, storm: true, temperature: null, description: null }, 1)], [2, 4], "no reading: the hour alone");
  assert.deepEqual([...PC.range("night", null, 1)], [2, 4]);
  const { FM: F2, life } = world(5);
  const env = { period: "night", hour: 3, waves: 0.4, light: 0.1, weather: { ...CLEAR, temperature: 5 } };
  life.update(1 / 30, 0, env, dog);
  const st = F2.pier.fishermen.states();
  assert.ok(st.length >= 2 && st.length <= 3);
  for (const s of st) {
    assert.equal(s.look.hat, "beanie");
    assert.equal(s.look.warm, true);
    assert.equal(s.look.sleeves, "long");
  }
});
