// The piles of the real pier (#674, P1 of #663): round, leaning outward like an A, one frozen geometry in meters behind
// the drawing, near() and FM.pier.shape(), and the fixed parts kept in canvases made once.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers/scene-sandbox.js");

const LEAN = 7; // degrees
const TOP_H = 3.75; // m, under the block

// The real beach (its dune included) and the pier. A tree from before the shape fails here, on an assertion.
function world(options) {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js"], options);
  assert.equal(typeof FM.pier.shape, "function", "the pier says where its piles are");
  return FM;
}

// Screen point at depth Z → meters { X, h }.
function meters(FM, [x, y], Z) {
  const { FOCAL, HORIZON, CENTER_X, CAMERA_HEIGHT_M } = FM.space;
  return { X: ((x - CENTER_X) * Z) / FOCAL, h: CAMERA_HEIGHT_M - ((y - HORIZON) * Z) / FOCAL };
}

// A context that writes down every call and every write, in order: what was drawn, to compare or to look into.
function recorder() {
  const calls = [];
  const target = {};
  let gradients = 0;
  const ctx = new Proxy(target, {
    get(_, key) {
      if (key in target) return target[key];
      if (key === "createLinearGradient" || key === "createRadialGradient") {
        return (...args) => {
          const g = { id: ++gradients, stops: [], addColorStop: (at, color) => g.stops.push([at, color]), toJSON: () => [g.id, args, g.stops] };
          calls.push([key, g]);
          return g;
        };
      }
      return (...args) => void calls.push([key, ...args]);
    },
    set(_, key, value) {
      target[key] = value;
      calls.push(["set", key, value]);
      return true;
    },
  });
  return { ctx, calls };
}

// A document whose canvases write down what is drawn on each.
function fakeDocument() {
  const canvases = [];
  return {
    canvases,
    createElement(tag) {
      assert.equal(tag, "canvas");
      const { ctx, calls } = recorder();
      const canvas = { width: 0, height: 0, calls, getContext: () => ctx };
      canvases.push(canvas);
      return canvas;
    },
  };
}

const redrawn = (canvases) => canvases.map((c) => c.calls.filter(([key]) => key === "clearRect").length);
const points = (calls) => calls.filter(([key]) => key === "moveTo" || key === "lineTo").map(([, x, y]) => [x, y]);
const hasPoint = (list, [x, y]) => list.some(([a, b]) => Math.hypot(a - x, b - y) < 0.01);
const brightness = (color) => [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0); // of #rrggbb

test("both piles of every row lean outward by 7 degrees, their feet farther from the deck's center than their tops", () => {
  const FM = world();
  const { rows } = FM.pier.shape();
  assert.equal(rows.length, 17, "every row drawn one by one");
  rows.forEach((row, i) => {
    assert.equal(row.Z, FM.pier.BENTS[i], "near to far");
    assert.equal(row.inSea, row.Z > FM.pier.METERS.nearZ);
    assert.deepEqual([...row.piles].map((p) => p.side), ["outer", "inner"]);
    const [outer, inner] = row.piles;
    const center = (outer.top[0] + inner.top[0]) / 2;
    for (const [pile, out] of [[outer, -1], [inner, 1]]) {
      const lean = (Math.atan2((pile.foot[0] - pile.top[0]) * out, pile.foot[1] - pile.top[1]) * 180) / Math.PI;
      assert.ok(Math.abs(lean - LEAN) <= 0.5, `the ${pile.side} pile at ${row.Z} m leans ${lean} degrees outward`);
      assert.ok(Math.abs(pile.foot[0] - center) > Math.abs(pile.top[0] - center), `the ${pile.side} foot at ${row.Z} m opens out`);
      assert.ok(Math.abs(pile.width - (0.5 * FM.space.FOCAL) / row.Z) < 1e-9, "half a meter thick");
    }
  });
});

test("the tops are under the blocks at the deck's edges, and the feet on the ground: the dune's or the flat sand's", () => {
  const FM = world();
  const M = FM.pier.METERS;
  let onDune = 0;
  for (const row of FM.pier.shape().rows) {
    for (const pile of row.piles) {
      const top = meters(FM, pile.top, row.Z);
      const foot = meters(FM, pile.foot, row.Z);
      assert.ok(Math.abs(top.h - TOP_H) < 1e-6);
      assert.ok(Math.abs(top.X - (pile.side === "inner" ? M.inner - M.inset : M.inner - M.width + M.inset)) < 1e-6);
      const ground = row.inSea ? 0 : FM.beach.heightAt(foot.X, row.Z);
      assert.ok(Math.abs(foot.h - ground) < 0.001, `the ${pile.side} foot at ${row.Z} m is ${foot.h - ground} m off the ground`);
      if (ground > 0.1) onDune++;
    }
  }
  assert.ok(onDune >= 2, "some stand on the dune");
});

test("the geometry is frozen: one object, made at load", () => {
  const FM = world();
  const shape = FM.pier.shape();
  assert.equal(FM.pier.shape(), shape);
  const frozen = (o) => Object.isFrozen(o) && Object.values(o).every((v) => typeof v !== "object" || v === null || frozen(v));
  assert.ok(frozen(shape), "nothing in it can be moved");
});

test("near() stands at the inner feet, on the flat ground's row", () => {
  const FM = world();
  const sand = FM.pier.shape().rows.filter((row) => !row.inSea);
  const near = FM.pier.near();
  assert.equal(near.length, 2);
  for (const p of near) {
    const row = sand.find((r) => r.Z === p.Z);
    const foot = meters(FM, row.piles[1].foot, row.Z);
    assert.ok(Math.abs(p.X - foot.X) < 1e-6, `${p.id} is at its foot`);
    assert.deepEqual([p.x, p.y], [...FM.pier.project(p.X, 0, p.Z)]);
    assert.equal(p.r, 0.375);
  }
});

test("the fixed parts are kept: canvases made once, redrawn only when the light changes and at most twice a second", () => {
  const document = fakeDocument();
  const FM = world({ document });
  const day = FM.beach.PALETTES.day;
  const night = FM.beach.PALETTES.night;
  const near = FM.pier.near();
  const frame = (P, t) => {
    const { ctx, calls } = recorder();
    FM.pier.draw(ctx, P, t, 0.5);
    for (const p of near) p.draw(ctx);
    return calls;
  };
  const first = frame(day, 1000);
  const { canvases } = document;
  assert.equal(canvases.length, 2 + near.length, "behind and in front of the people fishing, and one for each near pile");
  assert.deepEqual(redrawn(canvases), canvases.map(() => 1));
  // Each near pile is copied from its own canvas, inside the frame, and its shaft is not drawn again.
  const copies = first.filter(([key]) => key === "drawImage");
  assert.equal(copies.length, canvases.length);
  assert.equal(new Set(copies.map(([, canvas]) => canvas)).size, canvases.length);
  for (const [, canvas, x, y] of copies) assert.ok(x >= 0 && y >= 0 && x + canvas.width <= 1280 && y + canvas.height <= 720);
  frame(day, 60000);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 1), "the same light: nothing is redrawn");
  frame(night, 60100);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 2), "another light: every part together");
  frame(day, 60500);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 2), "not twice within half a second");
  frame(day, 60700);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 3));
  assert.equal(canvases.length, 2 + near.length, "no canvas is made again");
});

test("with no canvas the same parts are drawn directly, and the same moment draws the same", () => {
  const FM = world();
  const P = FM.beach.PALETTES.day;
  const draw = () => {
    const { ctx, calls } = recorder();
    FM.pier.draw(ctx, P, 5000, 0.5);
    for (const p of FM.pier.near()) p.draw(ctx);
    return JSON.stringify(calls);
  };
  const once = draw();
  assert.ok(!once.includes("drawImage"));
  assert.equal(draw(), once, "nothing at random in the structure");
});

test("the piles are round, with a block on top up to the girder, and the far ones merge into a band that leans too", () => {
  const FM = world();
  const { project, END } = FM.pier;
  const { ctx, calls } = recorder();
  FM.pier.draw(ctx, FM.beach.PALETTES.day, 5000, 0.5);
  const [firstNear] = FM.pier.near();
  const before = calls.length;
  firstNear.draw(ctx);
  const pile = calls.slice(before);
  // Round: a dark edge, a lit side and a dark edge across the shaft.
  const shaft = pile.find(([key]) => key === "createLinearGradient")[1];
  const lights = shaft.stops.map(([, color]) => brightness(color));
  assert.ok(Math.max(...lights) > lights[0] * 1.2 && Math.max(...lights) > lights[lights.length - 1] * 1.2, `across the shaft: ${lights}`);
  // The block: 1 m wide and deep on the 0.5 m pile, from the pile's top to the girder.
  const X = FM.pier.METERS.inner - FM.pier.METERS.inset;
  const corners = points(pile);
  for (const x of [X - 0.5, X + 0.5]) for (const h of [TOP_H, 4.6]) assert.ok(hasPoint(corners, project(x, h, firstNear.Z - 0.5)), `the block's corner at ${x}, ${h}`);
  // The band at the end of the pier runs under the tops and over the feet.
  const all = points(calls);
  const footX = X + TOP_H * Math.tan((LEAN * Math.PI) / 180);
  assert.ok(hasPoint(all, project(X, TOP_H, END)));
  assert.ok(hasPoint(all, project(footX, 0, END)));
});
