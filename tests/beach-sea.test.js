// The wind on the sea (scene/beach.js drawSea): whitecaps, a short chop and streaks on the foam that grow with
// the real wind, are absent when it is calm, and ease to a new wind instead of jumping.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeContext } = require("./helpers/scene-sandbox.js");

const WAVES = 0.5;
const FRAME = 33;

function beachAt(wind) {
  const { beach } = loadBrowser(["space.js", "beach.js"]).FM;
  beach.setWeather({ cloud: 0.2, wind, windX: 0.6 });
  return beach;
}

// Draws frames of the sea every `step` ms from `t` for `ms`; returns the time after the last one.
function run(beach, t, ms, step = 250) {
  const ctx = fakeContext();
  for (let end = t + ms; t < end; t += step) beach.drawSea(ctx, beach.PALETTES.day, t, WAVES);
  return t;
}

// The calls one frame makes, counted by method.
function frame(beach, t) {
  const counts = {};
  const count = (name) => () => {
    counts[name] = (counts[name] || 0) + 1;
  };
  beach.drawSea(fakeContext({ ellipse: count("ellipse"), stroke: count("stroke"), moveTo: count("moveTo") }), beach.PALETTES.day, t, WAVES);
  return counts;
}

test("calm water has no whitecaps or chop; the windy sea, with the same waves and time, has both", () => {
  const calm = beachAt(0);
  const windy = beachAt(1);
  const t = run(calm, 1000, 60_000);
  run(windy, 1000, 60_000);
  assert.ok(calm.chop() < 0.01);
  assert.ok(windy.chop() > 0.99);
  const still = frame(calm, t);
  const rough = frame(windy, t);
  const swell = 5 + Math.round(WAVES * 3);
  assert.equal(still.ellipse || 0, 0, "no whitecaps when calm");
  assert.equal(still.stroke, swell, "only the swell lines when calm");
  assert.ok(rough.ellipse > 0, "whitecaps in the wind");
  assert.ok(rough.stroke >= swell + 2, "chop and foam streaks in the wind");
  assert.ok(rough.moveTo > still.moveTo + 10);
});
