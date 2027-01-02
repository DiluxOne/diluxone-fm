// The light on the people fishing on the pier (#662): they carry no lantern, so the only halos are the lamp posts',
// and at night the lamp posts light the figures themselves with a warm tint on their own pixels.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { paintContext, parseColor } = require("./helpers/weather-scene.js");
const { PRESETS, periodAt } = require("../scene/weather-model.js");

// A canvas context that records every fill and stroke, with the blend it was painted with.
function recorder() {
  const ctx = paintContext();
  const push = ctx.ops.push.bind(ctx.ops);
  ctx.ops.push = (op) => push({ ...op, blend: ctx.globalCompositeOperation || "source-over" });
  return ctx;
}

const person = (FM, rnd) => FM.human.create({ ...FM.human.randomLook(rnd, true), shorts: false, sleeves: "long", hat: "cap", umbrella: null });

// The real beach under a weather preset, with `n` people fishing at their spots. canvases: the offscreen ones the
// scene made, each with its recorder.
function world(preset, n) {
  const canvases = [];
  const document = {
    createElement() {
      const ctx = recorder();
      const canvas = { width: 0, height: 0, ctx, getContext: () => ctx };
      canvases.push(canvas);
      return canvas;
    },
  };
  const FM = load(["weather-model.js", "sky-weather.js", "estelita.js", "human.js", "pier.js"], { beach: true, random: seeded(5), document });
  FM.skyWeather.set({ type: "weather", ...PRESETS[preset], forced: true });
  for (let t = 0; t < 30_000; t += 50) FM.skyWeather.update(0.05, t);
  const F = FM.pier.fishermen;
  const rnd = seeded(11);
  F.clear();
  for (let i = 0; i < n; i++) {
    assert.equal(F.place(30_000, person(FM, rnd), rnd), true, `a spot for person ${i + 1}`);
  }
  for (let t = 30_000; t < 31_000; t += 100) F.update(0.1, t);
  return { FM, canvases };
}

// Everything one draw of the pier paints at an hour, on the scene and on its offscreen canvases.
function paint({ FM, canvases }, hour) {
  const ctx = recorder();
  FM.pier.draw(ctx, FM.skyWeather.adjust(FM.beach.PALETTES[periodAt(hour)]), 31_000, 0.4);
  return [ctx, ...canvases.map((c) => c.ctx)].flatMap((c) => c.ops);
}

// The canvases the pier keeps for itself: the layers behind and in front of the people, one for each row of piles in the
// sea and one for each near pile.
const own = ({ FM }) => 2 + FM.pier.shape().rows.filter((row) => row.inSea).length + FM.pier.near().length;

const halos = (ops) => ops.filter((o) => o.fillStyle && o.fillStyle.kind === "radial").map((o) => o.fillStyle.coords.slice(0, 2).map(Math.round).join(","));

// Where each lamp post's halo is centred on screen: every lampEvery meters from lampFirst, and one at the end.
function posts(FM) {
  const { METERS: M, END, project } = FM.pier;
  const Zs = [];
  for (let Z = M.lampFirst; Z < END - M.head.length; Z += M.lampEvery) Zs.push(Z);
  return [...Zs, END - 1].map((Z) => project(M.inner - 0.6, M.deck + M.lampHeight - 0.1, Z).map(Math.round).join(","));
}

test("C1: at 02:00, clear or cloudy, the pier draws one halo per lit lamp post, the same with 0 and with 6 people fishing", () => {
  for (const preset of ["dia_soleado", "nublado"]) {
    const empty = world(preset, 0);
    const full = world(preset, 6);
    assert.equal(full.FM.pier.fishermen.count(), 6);
    const lamps = posts(empty.FM);
    assert.ok(lamps.length > 1);
    assert.deepEqual(halos(paint(empty, 2)), lamps, `${preset}: the empty pier has a halo at each lamp post`);
    assert.deepEqual(halos(paint(full, 2)), lamps, `${preset}: 6 people fishing add no halo`);
    const drawn = [...full.FM.pier.fishermen.drawn];
    assert.equal(drawn.length, 6);
    for (const d of drawn) assert.deepEqual(Object.entries(d).map(([k]) => k), ["id", "rod"], `${preset}: nobody has a lantern`);
  }
});

// The warm tints painted on figures: fills in the lamps' colour that land only on what is already drawn.
const tints = (ops) => ops.filter((o) => o.blend === "source-atop").map((o) => parseColor(o.fillStyle));
const isWarm = (c) => typeof c === "string" && /^rgba\(255,\s*2[01]\d,/.test(c); // the lamps' glow, their reflections and a lantern

test("C4: at midday, with the lamps off, 3 people fishing are drawn with no tint, no lantern and no halo; the same 3 at night have their tint", () => {
  const day = world("dia_soleado", 3);
  const ops = paint(day, 12);
  assert.deepEqual([...day.FM.pier.fishermen.drawn].map((d) => Object.entries(d).map(([k]) => k)), [["id", "rod"], ["id", "rod"], ["id", "rod"]], "drawn, with no lantern");
  assert.deepEqual(halos(ops), []);
  assert.deepEqual(tints(ops), []);
  assert.deepEqual(ops.filter((o) => isWarm(o.fillStyle)), [], "nothing in the lamps' colour");
  assert.equal(day.canvases.length, own(day), "no canvas but the pier's own: the figures go straight onto the scene");

  // The control: the same recorder sees a tint per person at night, as strong as their distance to the lamp posts says.
  const night = world("dia_soleado", 3);
  const seen = tints(paint(night, 2));
  const people = [...night.FM.pier.fishermen.states()].sort((a, b) => b.Z - a.Z); // drawn far to near
  assert.deepEqual(seen.map(({ r, g, b }) => [r, g, b]), people.map(() => [255, 214, 140]));
  people.forEach((p, i) => assert.ok(Math.abs(seen[i].a - 0.8 * night.FM.pier.lampLight(p.Z, 1)) < 1e-9, `the tint at Z ${p.Z.toFixed(1)} m is ${seen[i].a}`));
  assert.equal(night.canvases.length, own(night) + 1, "one shared canvas for them all");
});

test("the lamps' light on somebody: whole at a post, falling evenly to 0.6 at 15 m, never lower, and in step with the lamps' level", () => {
  const { FM } = world("dia_soleado", 0);
  const { lampLight, METERS: M } = FM.pier;
  assert.equal(typeof lampLight, "function");
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(lampLight(M.lampFirst, 1), 1);
  near(lampLight(M.lampFirst + M.lampEvery, 1), 1);
  near(lampLight(M.lampFirst - 7.5, 1), 0.8);
  near(lampLight(M.lampFirst + 7.5, 1), 0.8);
  near(lampLight(M.lampFirst + 15, 1), 0.6);
  near(lampLight(M.lampFirst - 25, 1), 0.6);
  near(lampLight(M.lampFirst - 7.5, 0.5), 0.4);
  assert.equal(lampLight(M.lampFirst, 0), 0);
});

test("somebody still out of the frame, and a scene that can make no canvas, are drawn at night with no tint", () => {
  const walking = world("dia_soleado", 0);
  walking.FM.pier.fishermen.arrive(31_000, person(walking.FM, seeded(4)), seeded(2));
  assert.deepEqual(tints(paint(walking, 2)), [], "at the landward end, above the frame");
  assert.equal(walking.canvases.length, own(walking));
  for (let t = 31_000; t < 45_000; t += 100) walking.FM.pier.fishermen.update(0.1, t);
  assert.equal(tints(paint(walking, 2)).length, 1, "walking on the deck in the frame, the lamps light them");

  const bare = load(["weather-model.js", "sky-weather.js", "estelita.js", "human.js", "pier.js"], { beach: true, random: seeded(5) });
  bare.pier.fishermen.place(0, person(bare, seeded(4)), seeded(3));
  const ctx = recorder();
  bare.pier.draw(ctx, bare.beach.PALETTES.night, 0, 0.4);
  assert.deepEqual(tints(ctx.ops), []);
  assert.equal(bare.pier.fishermen.drawn.length, 1);
  // One figure alone, for a mask: only while they are there.
  const [{ id }] = bare.pier.fishermen.states();
  const alone = recorder();
  assert.equal(bare.pier.fishermen.drawFigure(alone, id), true);
  assert.ok(alone.ops.length > 5, "the body and the rod");
  bare.pier.fishermen.clear();
  assert.equal(bare.pier.fishermen.drawFigure(recorder(), id), false);
});
