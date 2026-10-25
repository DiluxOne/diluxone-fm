// One perspective for everyone: sizes measured from what actually gets drawn, at several depths.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers/scene-sandbox.js");
const { boundsContext } = require("./helpers/bounds-context.js");

const DEPTHS = [500, 560, 620, 690]; // ground rows, from near the water to the camera

function drawnHeight(draw) {
  const ctx = boundsContext();
  draw(ctx);
  return -ctx.box.minY; // everything stands on y = 0
}

test("Estelita is her size on screen: 0.76 m at the withers, about 1.06 m to the ear tips", () => {
  const FM = load(["estelita.js"]);
  const { space, estelita } = FM;
  for (const y of DEPTHS) {
    const withers = estelita.WITHERS_UNITS * estelita.scaleAt(y);
    assert.ok(Math.abs(withers / space.ppm(y) - 0.76) < 0.005, `withers at row ${y}: ${(withers / space.ppm(y)).toFixed(3)} m`);
    const ears = drawnHeight((ctx) => estelita.modelSheet(ctx, 0, 0, estelita.scaleAt(y), "stand", 0, 0, 1)) / space.ppm(y);
    assert.ok(ears > 0.98 && ears < 1.14, `ear tips at row ${y}: ${ears.toFixed(3)} m`);
  }
});

test("a standing adult is about 2.0–2.5 times her withers at the same depth, and fits the frame", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { space, estelita, human } = FM;
  const person = (m) => human.create({ ...human.randomLook(() => 0.5, false), H: m / estelita.UNIT_M, hat: "none", hairStyle: "short" });
  for (const y of DEPTHS) {
    const s = estelita.scaleAt(y);
    const withersPx = estelita.WITHERS_UNITS * s;
    for (const m of [1.55, 1.72, 1.9]) {
      const p = person(m);
      p.step(0, 0, "walk");
      const h = drawnHeight((ctx) => {
        ctx.scale(s, s);
        p.draw(ctx, { heading: 0, light: 1 });
      });
      assert.ok(Math.abs(h / space.ppm(y) - m) / m < 0.04, `a ${m} m person at row ${y} draws ${(h / space.ppm(y)).toFixed(2)} m`);
      const ratio = h / withersPx;
      assert.ok(ratio > m / 0.76 - 0.12 && ratio < m / 0.76 + 0.12, `ratio ${ratio.toFixed(2)} for ${m} m at row ${y}`);
      // The tallest person in the foreground keeps a margin above their head.
      if (m === 1.9) assert.ok(y - h > 40, `head at ${(y - h).toFixed(0)} px at row ${y}`);
    }
  }
});

test("other dogs are their breed's size on Estelita's rig", () => {
  const FM = load(["estelita.js"]);
  const { space, estelita } = FM;
  for (const [name, breed] of Object.entries(estelita.BREEDS)) {
    for (const y of DEPTHS) {
      const px = estelita.withersUnits(breed) * estelita.breedScale(breed) * estelita.scaleAt(y);
      assert.ok(Math.abs(px / space.ppm(y) - breed.withers) < 0.005, `${name} at row ${y}`);
    }
  }
});

test("ground and screen convert back and forth", () => {
  const { space } = load([]);
  for (const [x, y] of [[100, 480], [640, 600], [1200, 700]]) {
    const g = space.toGround(x, y);
    const [x2, y2] = space.fromGround(g.X, g.Z);
    assert.ok(Math.abs(x2 - x) < 1e-6 && Math.abs(y2 - y) < 1e-6);
  }
});
