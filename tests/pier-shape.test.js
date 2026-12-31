// The piles of the real pier (#674, P1 of #663): round, leaning outward like an A, one frozen geometry in meters behind
// the drawing, near() and FM.pier.shape(), and the fixed parts kept in canvases made once. And the bottom beam that joins
// the two piles of each row (#675, P2).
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
  const inSea = FM.pier.shape().rows.filter((row) => row.inSea).length;
  assert.equal(canvases.length, 2 + inSea + near.length, "behind and in front of the people fishing, and one for each row in the sea and each near pile");
  assert.deepEqual(redrawn(canvases), canvases.map(() => 1));
  // Each near pile is copied from its own canvas, inside the frame, and its shaft is not drawn again.
  const copies = first.filter(([key]) => key === "drawImage");
  assert.equal(copies.length, canvases.length);
  assert.equal(new Set(copies.map(([, canvas]) => canvas)).size, canvases.length);
  for (const [, canvas, ...at] of copies) {
    const [x, y] = at.length > 2 ? at.slice(4) : at; // a part copied down to a row says from where, then to where
    assert.ok(x >= 0 && y >= 0 && x + canvas.width <= 1280 && y + canvas.height <= 720);
  }
  frame(day, 60000);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 1), "the same light: nothing is redrawn");
  frame(night, 60100);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 2), "another light: every part together");
  frame(day, 60500);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 2), "not twice within half a second");
  frame(day, 60700);
  assert.deepEqual(redrawn(canvases), canvases.map(() => 3));
  assert.equal(canvases.length, 2 + inSea + near.length, "no canvas is made again");
});

test("with no canvas the same parts are drawn directly, and the same moment draws the same", () => {
  const FM = world();
  const P = FM.beach.PALETTES.day;
  FM.beach.shoreline(5000, 0.5); // the sea is drawn first in every frame, and moves its swell on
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

// The rows with their bottom beam. A tree from before it fails here, on an assertion.
function beamRows(FM) {
  const { rows } = FM.pier.shape();
  assert.ok(rows.every((row) => row.beam), "every row has its bottom beam");
  return rows;
}

test("C2: the bottom beam joins the two feet of each row, 0.15 m above the mean water in the sea and almost buried on the sand", () => {
  const FM = world();
  const rows = beamRows(FM);
  assert.equal(rows.length, 17);
  for (const { Z, inSea, piles, beam } of rows) {
    assert.ok(Object.isFrozen(beam) && Object.isFrozen(beam.from) && Object.isFrozen(beam.to), "nothing in it can be moved");
    assert.ok(Math.abs(beam.thickness - (0.5 * FM.space.FOCAL) / Z) < 1e-9, "half a meter thick");
    assert.equal(beam.from[0], piles[0].foot[0], `the beam at ${Z} m starts at the outer foot`);
    assert.equal(beam.to[0], piles[1].foot[0], `the beam at ${Z} m ends at the inner foot`);
    const from = meters(FM, beam.from, Z);
    const to = meters(FM, beam.to, Z);
    if (inSea) {
      for (const end of [from, to]) assert.ok(Math.abs(end.h - 0.15) < 1e-6, `its top at ${Z} m is ${end.h} m above the mean water`);
      continue;
    }
    // On the sand it is seen at both feet, and nowhere more than 0.1 m above the ground, the dune's included.
    for (let i = 0; i <= 200; i++) {
      const X = from.X + ((to.X - from.X) * i) / 200;
      const above = from.h + ((to.h - from.h) * i) / 200 - FM.beach.heightAt(X, Z);
      assert.ok(above <= 0.1, `the beam at ${Z} m is ${above} m above the sand at ${X}`);
      if (i % 200 === 0) assert.ok(above > 0, `the beam at ${Z} m is buried at its foot`);
    }
  }
});

test("C2: the beam is painted from foot to foot in each kept part, and it is no obstacle", () => {
  const document = fakeDocument();
  const FM = world({ document });
  const rows = beamRows(FM);
  const near = FM.pier.near();
  const { ctx } = recorder();
  FM.pier.draw(ctx, FM.beach.PALETTES.day, 1000, 0.5);
  // A part's canvas, found by its corners: the beam's are in one canvas only.
  const holding = (corners) => document.canvases.filter((c) => corners.every((p) => hasPoint(points(c.calls), p)));
  for (const { Z, beam } of rows.filter((row) => row.inSea)) {
    const down = ([x, y]) => [x, y + beam.thickness];
    const kept = holding([beam.from, beam.to, down(beam.to), down(beam.from)]);
    assert.equal(kept.length, 1, `the beam at ${Z} m, whole, in the strip of its row`);
    const [{ calls, width, height }] = kept;
    const [, dx, dy] = calls.find(([key]) => key === "translate");
    for (const [x, y] of [beam.from, down(beam.to)]) assert.ok(x + dx >= 0 && y + dy >= 0 && x + dx <= width && y + dy <= height, `the beam at ${Z} m fits its strip`);
    // Both piles stand over its ends.
    assert.equal(calls.filter(([key]) => key === "ellipse").length, 2);
  }
  // On the sand it is in the kept part of the near pile it reaches, and the footprints are the piles' alone.
  assert.equal(near.length, 2);
  for (const p of near) {
    const { beam, piles } = rows.find((row) => row.Z === p.Z);
    assert.equal(holding([beam.to]).length, 1, `the beam at ${p.Z} m`);
    assert.deepEqual([p.x, p.y, p.r], [...FM.pier.project(p.X, 0, p.Z), 0.375]);
    assert.equal(p.x, piles[1].foot[0], "at the inner foot, as with no beam");
  }
});

const FRAME = 1000 / 30;
const BEAM_TOP = 0.15; // m, above the mean water

// A minute of the pier drawn at 30 frames a second, the sea advanced first in each frame as the scene does. each(water,
// calls) gets what FM.pier.water() says of the frame and what was drawn on the scene.
function minute(FM, waves, each) {
  assert.equal(typeof FM.pier.water, "function", "the pier says where its water is");
  for (let i = 1; i <= 30 * 60; i++) {
    const t = i * FRAME;
    FM.beach.shoreline(t, waves);
    const { ctx, calls } = recorder();
    FM.pier.draw(ctx, FM.beach.PALETTES.day, t, waves);
    each(FM.pier.water(), calls);
  }
}

// Checks that in this frame the concrete of every sea row ends exactly at its water: cuts are the parts shown down to a
// row of the screen ([{ y, h, height }], height of the whole part), one for each sea row.
function noGap(FM, water, cuts) {
  const { rows } = FM.pier.shape();
  for (const { Z, h, y } of water) {
    const row = rows.find((r) => r.Z === Z);
    assert.ok(Math.abs(y - FM.pier.project(0, h, Z)[1]) < 1e-9, "the height and the row of the screen are the same water");
    const cut = cuts.filter((c) => Math.abs(c.y + c.h - y) < 1e-9 && c.y < FM.pier.project(0, 0.3, Z)[1]);
    assert.equal(cut.length, 1, `the row at ${Z} m is shown down to its water at ${y}`);
    assert.ok(cut[0].h < cut[0].height, `the water at ${Z} m is above the end of what is kept`);
    assert.ok(row.beam.from[1] + row.beam.thickness > y, `the beam at ${Z} m reaches down into the water`);
  }
}

test("C3: the beam in the sea is never covered at waves 0.2, and covered and uncovered at 0.8, with no gap to the water", () => {
  for (const waves of [0.2, 0.8, 1]) {
    const FM = world({ document: fakeDocument() });
    const sea = [...beamRows(FM)].filter((row) => row.inSea);
    const range = new Map(sea.map((row) => [row.Z, [Infinity, -Infinity]]));
    minute(FM, waves, (water, calls) => {
      assert.deepEqual([...water].map((w) => w.Z), sea.map((row) => row.Z), "one for each row in the sea, near to far");
      for (const { Z, h } of water) {
        const seen = range.get(Z);
        seen[0] = Math.min(seen[0], h);
        seen[1] = Math.max(seen[1], h);
      }
      const cuts = calls.filter(([key, , ...at]) => key === "drawImage" && at.length === 8).map(([, canvas, , , , , , y, , h]) => ({ y, h, height: canvas.height }));
      assert.equal(cuts.length, sea.length);
      noGap(FM, water, cuts);
    });
    for (const [Z, [low, high]] of range) {
      assert.ok(low < 0 && high > 0, `the water rises and falls at ${Z} m`);
      if (waves === 0.2) assert.ok(high < BEAM_TOP, `the beam at ${Z} m is covered at waves 0.2: ${high} m`);
      else assert.ok(high > BEAM_TOP && low < BEAM_TOP, `the beam at ${Z} m is covered and uncovered at waves ${waves}: ${low} to ${high} m`);
    }
  }
});

test("C3: with no canvas the foot of each row is drawn down to its water, clipped alike", () => {
  const FM = world();
  const sea = beamRows(FM).filter((row) => row.inSea);
  minute(FM, 0.8, (water, calls) => {
    const cuts = calls.filter(([key]) => key === "rect").map(([, , y, , h]) => ({ y, h, height: Infinity }));
    assert.ok(cuts.length >= sea.length);
    noGap(FM, water, cuts);
  });
});

test("C3: the water at the piles follows the sea's swell, and water() gives copies of the last frame's", () => {
  const FM = world();
  assert.equal(typeof FM.pier.water, "function", "the pier says where its water is");
  assert.equal(FM.pier.water().length, 0, "no frame yet");
  const draw = (t, waves) => FM.pier.draw(recorder().ctx, FM.beach.PALETTES.day, t, waves);
  FM.beach.shoreline(1000, 0.8);
  draw(1000, 0.8);
  const { phase } = FM.beach.swell();
  const first = FM.pier.water();
  for (const { Z, h } of first) assert.ok(Math.abs(h - 0.22 * Math.sin(phase + 0.45 * Z)) < 1e-9, `the swell at ${Z} m`);
  first[0].h = 9;
  assert.notEqual(FM.pier.water()[0].h, 9, "a reader cannot move it");
  // The sea stands still: so does the water at the piles, whatever the time says.
  first[0].h = FM.pier.water()[0].h;
  draw(3000, 0.8);
  assert.deepEqual(FM.pier.water(), first);
  // A change of waves only changes how high it goes, never where in the swell it is.
  draw(3000, 0.2);
  FM.pier.water().forEach(({ h }, i) => assert.ok(Math.abs(h / first[i].h - 0.1 / 0.22) < 1e-9));
  // The sea moves on, and the water at the piles with it.
  FM.beach.shoreline(3200, 0.8);
  assert.ok(FM.beach.swell().phase > phase);
  draw(3200, 0.8);
  assert.notEqual(FM.pier.water()[0].h, first[0].h);
});
