// The beach's palette mixing, the dune's height and lean, and the dune painted into its cached map.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeContext } = require("./helpers/scene-sandbox.js");

function beachWorld(globals = {}) {
  return loadBrowser(["space.js", "beach.js"], globals).FM;
}

test("mixing two palettes blends colors, numbers and arrays, and k=0 / k=1 give each palette back", () => {
  const { beach } = beachWorld();
  const a = { c: "#000000", n: 0, arr: [0, 10] };
  const b = { c: "#ffffff", n: 10, arr: [10, 30] };
  assert.deepEqual(JSON.parse(JSON.stringify(beach.mixPalette(a, b, 0.5))), { c: "#808080", n: 5, arr: [5, 20] });
  assert.equal(beach.mixPalette(a, b, 0).c, "#000000");
  assert.equal(beach.mixPalette(a, b, 1).c, "#ffffff");
});

test("the dune rises from nothing at its edge to its top at the middle, and is flat elsewhere", () => {
  const { beach } = beachWorld();
  const D = beach.DUNE;
  assert.equal(beach.heightAt(D.X, D.Z), D.top);
  assert.equal(beach.heightAt(D.X + D.rx, D.Z), 0, "its edge");
  assert.equal(beach.heightAt(D.X + D.rx * 3, D.Z), 0, "beyond it");
  assert.ok(beach.heightAt(D.X + D.rx * 0.5, D.Z) < D.top);
});

test("a figure on the dune is lifted, on flat sand it is not, and the slope leans toward the rising side", () => {
  const { beach, space } = beachWorld();
  const D = beach.DUNE;
  const [mx, my] = space.fromGround(D.X, D.Z);
  assert.ok(beach.liftAt(mx, my) > 0);
  const [fx, fy] = space.fromGround(D.X + 20, D.Z);
  assert.equal(beach.liftAt(fx, fy), 0);
  const [lx, ly] = space.fromGround(D.X - D.rx * 0.5, D.Z);
  const [rx, ry] = space.fromGround(D.X + D.rx * 0.5, D.Z);
  assert.ok(beach.slopeAt(lx, ly) > 0, "rising to the right on the left flank");
  assert.ok(beach.slopeAt(rx, ry) < 0, "falling on the right flank");
});

// A canvas with a 2D context that keeps what is put into its image.
function canvasDocument() {
  const canvases = [];
  return {
    canvases,
    createElement() {
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          const ctx = fakeContext({
            createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: (img) => (canvas.image = img),
          });
          return ctx;
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  };
}

test("the dune is painted once into a cached map, opaque in its middle and clear outside, and repainted when the light changes", () => {
  const document = canvasDocument();
  const FM = beachWorld({ document });
  const draws = [];
  const ctx = fakeContext({ drawImage: (...a) => draws.push(a) });
  const day = { ...FM.beach.PALETTES.day };
  FM.beach.draw(ctx, day, 0, 0.5);
  const canvas = document.canvases.find((c) => c.image);
  assert.ok(canvas, "the map was painted");
  assert.equal(draws.length, 1, "and drawn onto the scene");
  const px = canvas.image.data;
  const alphas = new Set();
  for (let i = 3; i < px.length; i += 4) alphas.add(px[i]);
  assert.ok(alphas.has(0), "clear outside the dune");
  assert.ok(alphas.has(255), "opaque in the dune");
  const first = canvas.image;
  FM.beach.draw(ctx, day, 100, 0.5); // same light, within the repaint delay: kept
  assert.equal(canvas.image, first);
  FM.beach.draw(ctx, FM.beach.PALETTES.night, 5000, 0.5);
  assert.notEqual(canvas.image, first, "a new light repaints it");
});
