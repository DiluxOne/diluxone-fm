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
    const human = FM.human.create({ ...FM.human.randomLook(rnd, true), shorts: false, sleeves: "long", hat: "cap", umbrella: null });
    assert.equal(F.place(30_000, human, rnd), true, `a spot for person ${i + 1}`);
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
