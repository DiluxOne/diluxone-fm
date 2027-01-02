// The piles of the real pier (#674, P1 of #663): round, leaning outward like an A, one frozen geometry in meters behind
// the drawing, near() and FM.pier.shape(), and the fixed parts kept in canvases made once. And the bottom beam that joins
// the two piles of each row (#675, P2), the railing (#676, P3). And its clean concrete, the piles and the bottom beams
// (#705, P1 of #704), the blocks and the girder (#706, P2): no mark on any of it but the water's band.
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

// The railing's posts (#676, P3). A tree from before them fails here, on an assertion.
function railPosts(FM) {
  const { posts } = FM.pier.shape();
  assert.ok(posts?.length > 0, "the pier says where its railing posts are");
  return posts;
}

// Every polygon filled with a flat color that lets the concrete through: the marks on it. [{ color: { r, g, b, a }, points }]
function marksIn(calls) {
  const out = [];
  let color = null;
  let path = [];
  for (const [key, ...args] of calls) {
    if (key === "set" && args[0] === "fillStyle") color = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(args[1]);
    else if (key === "beginPath") path = [];
    else if (key === "moveTo" || key === "lineTo") path.push(args);
    else if (key === "fill" && color) {
      const [r, g, b, a] = color.slice(1).map(Number);
      out.push({ color: { r, g, b, a }, points: path });
    }
  }
  return out;
}

test("C2 (#705): what is kept of the piles and the bottom beams is clean concrete, with no mark on it", () => {
  const document = fakeDocument();
  const FM = world({ document });
  const { rows } = FM.pier.shape();
  const near = FM.pier.near();
  FM.pier.draw(recorder().ctx, FM.beach.PALETTES.day, 1000, 0.5);
  const { canvases } = document;
  const sea = rows.filter((row) => row.inSea);
  const strips = canvases.slice(2, canvases.length - near.length);
  assert.equal(strips.length, sea.length);
  strips.forEach(({ calls }, i) => {
    assert.equal(calls.filter(([key]) => key === "ellipse").length, 2, "a strip with its two piles");
    assert.equal(marksIn(calls).length, 0, `the foot of the row at ${sea[i].Z} m has no mark`);
  });
  // The other parts hold the rest of the piles, and the blocks and the girder, which have none either (#706).
  for (const [name, { calls }] of [["behind the people fishing", canvases[0]], ...near.map((p, i) => [p.id, canvases[canvases.length - near.length + i]])]) {
    assert.equal(marksIn(calls).length, 0, `${name}: no mark`);
  }
});

test("C1 (#706): no fixed part of the pier has a stain, a rust streak, a drip or moss, by day, at sunset, at night or wet", () => {
  const MOMENTS = [["by day", "day", 0], ["at sunset", "dusk", 0], ["at night", "night", 0], ["wet", "day", 1]];
  for (const [when, palette, wetness] of MOMENTS) {
    const document = fakeDocument();
    const FM = world({ document });
    FM.weather = { current: () => ({ fog: 0, wetness }) };
    const near = FM.pier.near();
    FM.pier.draw(recorder().ctx, FM.beach.PALETTES[palette], 1000, 0.5);
    const names = [
      "the far piles, the blocks and the beams",
      "the girder and the railing",
      ...FM.pier.shape().rows.filter((row) => row.inSea).map(({ Z }) => `the foot of the row at ${Z} m`),
      ...near.map((p) => p.id),
    ];
    assert.equal(document.canvases.length, names.length);
    const marks = document.canvases.flatMap(({ calls }, i) => {
      assert.ok(calls.some(([key]) => key === "fill"), `${names[i]}, ${when}: its concrete is painted`);
      return marksIn(calls).map(({ color: { r, g, b, a } }) => `${names[i]}: rgba(${r},${g},${b},${a})`);
    });
    assert.deepEqual(marks, [], `${when}, every polygon that lets the concrete show through`);
  }
});

test("C2 (#705): the only mark on a row in the sea is the water's band, even, as high on both piles, and no crest cuts it", () => {
  const BAND = 0.18; // m
  const colors = new Set();
  for (const waves of [0.2, 0.8, 1]) {
    const document = fakeDocument();
    const FM = world({ document });
    const sea = FM.pier.shape().rows.filter((row) => row.inSea);
    const foam = parseInt(FM.beach.PALETTES.day.foam.slice(1), 16);
    const isFoam = ({ color: { r, g, b } }) => r * 65536 + g * 256 + b === foam;
    let ends = null; // the lowest row of the screen the back part paints of each pile in the sea
    minute(FM, waves, (water, calls) => {
      ends = ends || sea.map(({ Z, piles }) => piles.map(({ top, foot, width }) => {
        const own = document.canvases[0].calls.filter(([key, x, y, rx]) => key === "ellipse" && Math.abs(rx - width / 2) < 1e-9 && Math.abs(x - (foot[0] + ((top[0] - foot[0]) * (y - foot[1])) / (top[1] - foot[1]))) < 1e-6);
        assert.equal(own.length, 1, `one pile at ${Z} m behind the people fishing`);
        return own[0][2] + own[0][4];
      }));
      // Each row, far to near, from the copy of its strip to the next copy.
      const copies = calls.flatMap(([key], i) => (key === "drawImage" ? [i] : []));
      assert.equal(copies.length, sea.length + 2);
      sea.forEach(({ Z, piles, beam }, i) => {
        const nth = sea.length - 1 - i;
        const own = calls.slice(copies[nth] + 1, copies[nth + 1]);
        const { h, y } = water[i];
        for (const [, x, top, w, tall] of own.filter(([key]) => key === "fillRect")) assert.ok(top > y && tall > 0 && w >= 0, `a reflection at ${Z} m is on the water, at ${x}`);
        const bands = marksIn(own).filter((mark) => mark.points.length && !isFoam(mark));
        const edges = bands.map(({ color, points }) => {
          colors.add(JSON.stringify(color));
          const ys = points.map((p) => p[1]);
          const top = Math.min(...ys);
          assert.ok(Math.abs(Math.max(...ys) - y) < 1e-6, `the band at ${Z} m starts at the water`);
          const edge = points.filter((p) => Math.abs(p[1] - top) < 1e-9).map((p) => p[0]);
          assert.equal(edge.length, 2, `its top edge at ${Z} m is level, with no step`);
          return { from: Math.min(...edge), to: Math.max(...edge), top, h: meters(FM, [0, top], Z).h };
        });
        const onPile = piles.map(({ top, foot, width }, side) => {
          const mine = edges.filter(({ from, to, top: at }) => {
            const axis = foot[0] + ((top[0] - foot[0]) * (at - foot[1])) / (top[1] - foot[1]);
            return Math.abs(from - axis + width / 2) < 1e-6 && Math.abs(to - axis - width / 2) < 1e-6;
          });
          assert.equal(mine.length, 1, `one band across the ${piles[side].side} pile at ${Z} m`);
          assert.ok(Math.abs(mine[0].h - h - BAND) < 1e-6, `up to ${mine[0].h - h} m over the water`);
          assert.ok(mine[0].top >= ends[i][side] - 1e-9, `the band at ${Z} m goes up to ${mine[0].h} m, under what is painted over it`);
          return mine[0];
        });
        assert.ok(Math.abs(onPile[0].top - onPile[1].top) < 1e-9, `as high on both piles at ${Z} m`);
        const onBeam = edges.filter((edge) => !onPile.includes(edge));
        assert.equal(onBeam.length, h < BEAM_TOP ? 1 : 0, `the beam's own band at ${Z} m, while it is out of the water`);
        for (const edge of onBeam) {
          assert.ok(Math.abs(edge.h - Math.min(h + BAND, BEAM_TOP)) < 1e-6, `the beam's band at ${Z} m stops at ${edge.h} m`);
          assert.ok(edge.from > beam.from[0] && edge.to < beam.to[0], "between the two piles");
        }
      });
    });
  }
  assert.equal(colors.size, 1, `one color and opacity: ${[...colors]}`);
  const { r, g, b, a } = JSON.parse([...colors][0]);
  assert.ok(r + g + b < 150 && a > 0 && a < 1, "darker than the concrete, which shows through");
});

// The pier in meters as it was before its concrete was cleaned (#705), written by hand and never read from the scene: what
// makes it prettier moves and resizes nothing. Points are [X, h]; a beam's are on its top edge, a post's is the middle of
// its foot; lamps are the globes' centers and radii (0.16 m, and 0.7 px at least on the screen: the two farthest).
const IN_SEA = {
  piles: [{ side: "outer", top: [-8.05, 3.75], foot: [-8.510442, 0], width: 0.5 }, { side: "inner", top: [-4.55, 3.75], foot: [-4.089558, 0], width: 0.5 }],
  beam: { from: [-8.510442, 0.15], to: [-4.089558, 0.15], thickness: 0.5 },
};
const SHAPE_BEFORE = {
  rows: [
    {
      Z: 2.5,
      piles: [{ side: "outer", top: [-8.05, 3.75], foot: [-8.482958, 0.223843], width: 0.5 }, { side: "inner", top: [-4.55, 3.75], foot: [-4.179028, 0.728672], width: 0.5 }],
      beam: { from: [-8.482958, 0.303843], to: [-4.179028, 0.808672], thickness: 0.5 },
    },
    {
      Z: 7,
      piles: [{ side: "outer", top: [-8.05, 3.75], foot: [-8.488895, 0.175485], width: 0.5 }, { side: "inner", top: [-4.55, 3.75], foot: [-4.170165, 0.656494], width: 0.5 }],
      beam: { from: [-8.488895, 0.255485], to: [-4.170165, 0.736494], thickness: 0.5 },
    },
    { Z: 11.5, piles: IN_SEA.piles, beam: { from: [-8.510442, 0.08], to: [-4.089558, 0.08], thickness: 0.5 } },
    ...[16, 20.5, 25, 29.5, 34, 38.5, 43, 47.5, 52, 56.5, 61, 65.5, 70, 74.5].map((Z) => ({ Z, ...IN_SEA })),
  ],
  posts: [
    ...[10, 13, 16, 19, 22, 25, 28].map((Z) => ({ Z, foot: [-4.4, 5.4], width: 0.2, height: 1, lamp: false })),
    { Z: 31, foot: [-4.525, 5.4], width: 0.45, height: 1, lamp: true },
    ...[34, 37, 40, 43, 46, 49, 52, 55, 58].map((Z) => ({ Z, foot: [-4.4, 5.4], width: 0.2, height: 1, lamp: false })),
    ...[61, 91, 121, 151, 181, 211, 241, 271.5].map((Z) => ({ Z, foot: [-4.525, 5.4], width: 0.45, height: 1, lamp: true })),
  ],
  // On every row: the corners of the front face, half a meter before the row, and of the side toward the beach.
  blocks: [
    { side: "outer", front: [[-8.55, 4.6], [-7.55, 4.6], [-7.55, 3.75], [-8.55, 3.75]], back: [[-7.55, 4.6], [-7.55, 3.75]], deep: 0.5 },
    { side: "inner", front: [[-5.05, 4.6], [-4.05, 4.6], [-4.05, 3.75], [-5.05, 3.75]], back: [[-4.05, 4.6], [-4.05, 3.75]], deep: 0.5 },
  ],
  lamps: [
    ...[31, 61, 91, 121, 151, 181, 211].map((Z) => ({ Z, globe: [-4.9, 9.158], r: 0.16 })),
    { Z: 241, globe: [-4.9, 9.139125], r: 0.175729 },
    { Z: 271.5, globe: [-4.9, 9.112437], r: 0.197969 },
  ],
};

test("C3 (#705): the piles, the blocks, the beams, the posts and the lamps are where they were, of the same size", () => {
  const document = fakeDocument();
  const FM = world({ document });
  const { FOCAL } = FM.space;
  const shape = FM.pier.shape();
  const close = (a, b, what) => assert.ok(Math.abs(a - b) < 2e-6, `${what}: ${a} m, and it was ${b}`);
  const at = (point, [X, h], Z, what) => {
    const now = meters(FM, point, Z);
    close(now.X, X, `${what}, across`);
    close(now.h, h, `${what}, its height`);
  };
  assert.deepEqual([...shape.rows].map((row) => row.Z), SHAPE_BEFORE.rows.map((row) => row.Z));
  SHAPE_BEFORE.rows.forEach(({ Z, piles, beam }, i) => {
    const now = shape.rows[i];
    assert.deepEqual([...now.piles].map((p) => p.side), piles.map((p) => p.side));
    piles.forEach((pile, j) => {
      at(now.piles[j].top, pile.top, Z, `the top of the ${pile.side} pile at ${Z} m`);
      at(now.piles[j].foot, pile.foot, Z, `the foot of the ${pile.side} pile at ${Z} m`);
      close((now.piles[j].width * Z) / FOCAL, pile.width, `the ${pile.side} pile at ${Z} m is as thick`);
    });
    at(now.beam.from, beam.from, Z, `the beam at ${Z} m, at the outer foot`);
    at(now.beam.to, beam.to, Z, `the beam at ${Z} m, at the inner foot`);
    close((now.beam.thickness * Z) / FOCAL, beam.thickness, `the beam at ${Z} m is as thick`);
  });
  assert.deepEqual([...shape.posts].map(({ Z, lamp }) => [Z, lamp]), SHAPE_BEFORE.posts.map(({ Z, lamp }) => [Z, lamp]));
  SHAPE_BEFORE.posts.forEach(({ Z, foot, width, height }, i) => {
    const now = shape.posts[i];
    at([now.x, now.y], foot, Z, `the post at ${Z} m`);
    close((now.width * Z) / FOCAL, width, `the post at ${Z} m is as wide`);
    close((now.height * Z) / FOCAL, height, `the post at ${Z} m is as tall`);
  });

  // And what is painted is there too: the piles and their beam, the blocks, and the lamps' globes.
  const near = FM.pier.near();
  FM.pier.draw(recorder().ctx, FM.beach.PALETTES.day, 1000, 0.5);
  const kept = document.canvases.map(({ calls }) => ({ calls, points: points(calls) }));
  const [back, front] = kept;
  const strips = kept.slice(2, kept.length - near.length);
  const project = ([X, h], Z) => FM.pier.project(X, h, Z);
  // Corners written to the sixth decimal of a meter: at 2.5 m from the camera that is far less than hasPoint's hundredth of a pixel.
  const painted = (part, corners, Z, what) => corners.forEach((corner) => assert.ok(hasPoint(part.points, project(corner, Z)), `${what}: its corner at ${corner}`));
  SHAPE_BEFORE.rows.forEach(({ Z, piles, beam }, i) => {
    const { inSea } = shape.rows[i];
    for (const { side, top: [X, h], width } of piles) {
      const sprite = near.findIndex((p) => p.Z === Z);
      const part = side === "outer" || inSea ? back : kept[kept.length - near.length + sprite];
      if (part !== back && sprite < 0) continue; // out of the frame: not drawn
      painted(part, [[X - width / 2, h], [X + width / 2, h]], Z, `the top of the ${side} pile at ${Z} m`);
      const block = SHAPE_BEFORE.blocks.find((b) => b.side === side);
      painted(part, block.front, Z - block.deep, `the front of the ${side} block at ${Z} m`);
      painted(part, block.back, Z + block.deep, `the side of the ${side} block at ${Z} m`);
    }
    if (!inSea) return;
    const { from, to, thickness } = beam;
    painted(strips[i - 3], [from, to, [to[0], to[1] - thickness], [from[0], from[1] - thickness]], Z, `the beam at ${Z} m`);
  });
  const globes = front.calls.filter(([key]) => key === "arc").reverse(); // painted far to near
  assert.equal(globes.length, SHAPE_BEFORE.lamps.length);
  SHAPE_BEFORE.lamps.forEach(({ Z, globe, r }, i) => {
    const [, x, y, radius] = globes[i];
    at([x, y], globe, Z, `the lamp at ${Z} m`);
    close((radius * Z) / FOCAL, r, `the lamp at ${Z} m is as big`);
  });
});

test("the railing: whitewashed posts 0.2 m thick every 3 m, a wider block at every lamp, one frozen list", () => {
  const FM = world();
  const posts = railPosts(FM);
  const M = FM.pier.METERS;
  const frozen = (o) => Object.isFrozen(o) && Object.values(o).every((v) => typeof v !== "object" || v === null || frozen(v));
  assert.ok(frozen(posts), "nothing in it can be moved");
  const lamps = [31, 61, 91, 121, 151, 181, 211, 241, FM.pier.END - 1];
  const single = Array.from({ length: 18 }, (_, i) => 10 + 3 * i);
  assert.deepEqual([...posts].map((p) => p.Z), [...single, ...lamps.slice(2)], "near to far: every post drawn one by one, then the lamps' blocks");
  for (const { Z, x, y, width, height, lamp } of posts) {
    assert.equal(lamp, lamps.includes(Z), `a lamp at ${Z} m`);
    const wide = lamp ? 0.45 : 0.2;
    const s = FM.space.FOCAL / Z;
    assert.ok(Math.abs(width - wide * s) < 1e-9 && Math.abs(height - M.rail * s) < 1e-9, `the post at ${Z} m is ${width / s} by ${height / s} m`);
    const foot = meters(FM, [x, y], Z);
    assert.ok(Math.abs(foot.h - M.deck) < 1e-6, `the post at ${Z} m stands on the deck`);
    assert.ok(Math.abs(foot.X + wide / 2 - M.inner) < 1e-6, `the post at ${Z} m is flush with the deck's edge`);
  }
});

test("C4 (#705): with the same light, fog and wetness, 100 frames draw the fixed concrete and its posts once, and drawing it twice gives the same", () => {
  const run = (options) => {
    const FM = world(options);
    railPosts(FM);
    FM.weather = { current: () => ({ fog: 0.2, wetness: 0.5 }) };
    return FM;
  };
  const frame = (FM, t) => {
    const { ctx, calls } = recorder();
    FM.beach.shoreline(t, 0.5);
    FM.pier.draw(ctx, FM.beach.PALETTES.day, t, 0.5);
    for (const p of FM.pier.near()) p.draw(ctx);
    return calls;
  };
  const first = fakeDocument();
  const FM = run({ document: first });
  const { canvases } = first;
  frame(FM, 1000);
  const made = canvases.map(({ calls }) => calls.length);
  const levels = new Set();
  for (let i = 1; i < 100; i++) {
    const calls = frame(FM, 1000 + i * 100);
    levels.add(FM.pier.water()[0].h);
    assert.ok(marksIn(calls).length > 0, "the water's band is painted in each frame, on the scene");
  }
  assert.ok(levels.size > 50, "while the water moves");
  assert.deepEqual(redrawn(canvases), canvases.map(() => 1), "ten seconds of the same light: every part drawn once");
  assert.deepEqual(canvases.map(({ calls }) => calls.length), made, "and nothing is added to what is kept: the water's band is not in it");

  // What is kept has the posts, in front of the people fishing: the face toward the camera and the one toward the beach.
  const { project, METERS: M } = FM.pier;
  const [, front] = canvases;
  const inFront = points(front.calls);
  for (const { Z, lamp } of railPosts(FM)) {
    const w = lamp ? 0.45 : 0.2;
    for (const [X, z] of [[M.inner - w, Z - w / 2], [M.inner, Z - w / 2], [M.inner, Z + w / 2]]) {
      for (const h of [M.deck, M.deck + M.rail]) assert.ok(hasPoint(inFront, project(X, h, z)), `the corner of the post at ${Z} m: ${X}, ${h}`);
    }
  }

  // Another run of the same scene draws the same, call by call, and so does a second draw with no canvas.
  const second = fakeDocument();
  frame(run({ document: second }), 1000);
  assert.equal(JSON.stringify(second.canvases.map((c) => c.calls)), JSON.stringify(canvases.map((c) => c.calls)));
  const bare = run();
  bare.beach.shoreline(5000, 0.5); // the sea stands still between the two draws: one and the same moment
  const draw = () => {
    const { ctx, calls } = recorder();
    bare.pier.draw(ctx, bare.beach.PALETTES.day, 5000, 0.5);
    for (const p of bare.pier.near()) p.draw(ctx);
    return JSON.stringify(calls);
  };
  const once = draw();
  assert.ok(once.includes("rgba("));
  assert.equal(draw(), once, "nothing at random in the structure");
});
