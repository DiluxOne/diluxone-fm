const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");

const { frameMath } = loadBrowser(["frame-math.js"]).FM;
const PALETTES = { day: { name: "day" }, night: { name: "night" }, dusk: { name: "dusk" } };
const mixPalette = (from, to, k) => ({ from, to, k });
const fader = () => frameMath.paletteFader({ PALETTES, mixPalette, fadeMs: 1000 });
const smooth = (k) => k * k * (3 - 2 * k);
const plain = (v) => JSON.parse(JSON.stringify(v)); // the boxes come from the vm context's realm

test("the first frame starts already faded into its period", () => {
  const palette = fader();
  assert.deepEqual(palette("day", 5000), { from: PALETTES.day, to: PALETTES.day, k: 1 });
});

test("a new period fades in over fadeMs with a smoothstep, and k stays clamped at 1 after it", () => {
  const palette = fader();
  palette("day", 0);
  // The frame that sees the change still paints the old palette; the fade starts from it.
  const start = palette("night", 0);
  assert.deepEqual(start, { from: PALETTES.day, to: PALETTES.day, k: 1 });
  const quarter = palette("night", 250);
  assert.equal(quarter.from, start);
  assert.equal(quarter.to, PALETTES.night);
  assert.equal(quarter.k, smooth(0.25));
  assert.equal(palette("night", 500).k, 0.5);
  assert.equal(palette("night", 1000).k, 1);
  assert.equal(palette("night", 60000).k, 1);
});

test("a change mid-fade starts the next fade from wherever the last one had got to", () => {
  const palette = fader();
  palette("day", 0);
  palette("night", 0);
  const mid = palette("dusk", 500); // half way to night, and dusk is asked for
  assert.equal(mid.to, PALETTES.night);
  assert.equal(mid.k, 0.5);
  const next = palette("dusk", 750);
  assert.equal(next.from, mid);
  assert.equal(next.to, PALETTES.dusk);
  assert.equal(next.k, smooth(0.25));
});

test("the guard boxes cover Estelita and only the people standing near her", () => {
  const ppm = (y) => y / 10; // 50 px per metre at y 500
  const near = { x: 650, y: 500 }; // 50 px away, inside 2.5 m (125 px)
  const far = { x: 900, y: 400 };
  const boxes = plain(frameMath.guards([600, 500], [near, far], ppm));
  assert.deepEqual(boxes, [
    { x: 600 - 0.8 * 50, y: 500 - 1.05 * 50, w: 1.6 * 50, h: 1.15 * 50 },
    { x: 650 - 0.45 * 50, y: 500 - 1.95 * 50, w: 0.9 * 50, h: 2 * 50 },
  ]);
  assert.equal(frameMath.guards([600, 500], [], ppm).length, 1);
  // Right on the edge still counts as next to her.
  assert.equal(frameMath.guards([600, 500], [{ x: 725, y: 500 }], ppm).length, 2);
});

test("it loads on `this` when there is no self, as old browsers do", () => {
  const ctx = loadBrowser(["frame-math.js"], { self: undefined });
  assert.equal(typeof ctx.FM.frameMath.guards, "function");
});
