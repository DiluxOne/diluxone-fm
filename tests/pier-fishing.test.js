// The fisherman's tackle on the pier: the cast, the float and the splash, re-casting, and reeling in.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const { SLIDE_M, slides, wrap } = require("./helpers/standing-turns.js");

const FRAME = 1000 / 30;

// A person that only records what the pier asks of it.
function fakeHuman(FM) {
  return { look: { H: 1.75 / FM.estelita.UNIT_M }, hand: null, step() {}, room: () => Infinity, draw() {} };
}

// Counts what one draw of the pier paints: the string (a curve), the float (an arc) and the splash (an ellipse).
function paint(FM, t) {
  const seen = { ellipse: 0, arc: 0, quad: 0 };
  const ctx = fakeContext({ ellipse: () => seen.ellipse++, arc: () => seen.arc++, quadraticCurveTo: () => seen.quad++ });
  FM.pier.draw(ctx, { ...FM.beach.PALETTES.day }, t, 0.5);
  return seen;
}

// What the fisherman adds to that: the same draw with nobody on the pier is the baseline.
function tackle(FM, t) {
  const now = paint(FM, t);
  const base = paint(emptyPier, t);
  return { ellipse: now.ellipse - base.ellipse, arc: now.arc - base.arc, quad: now.quad - base.quad };
}
const emptyPier = load(["beach.js", "estelita.js", "human.js", "pier.js"]);

// A fisherman that has just started casting.
function fishingWorld(seed = 7) {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js"]);
  const f = FM.pier.fisherman;
  f.clear();
  f.arrive(0, fakeHuman(FM), seeded(seed));
  let t = 0;
  while (f.state.state !== "cast") f.update(1 / 30, (t += FRAME));
  return { FM, f, t };
}

test("casting: the string is out and the sinker flies, then it lands: a float bobs and a splash fades", () => {
  const { FM, f, t: castAt } = fishingWorld();
  let t = castAt + 300;
  f.update(1 / 30, t);
  let s = tackle(FM, t);
  assert.equal(s.quad, 1, "the string from the rod tip");
  assert.equal(s.arc, 0, "no float while the sinker flies");
  while (f.state.state === "cast") f.update(1 / 30, (t += FRAME));
  assert.equal(f.state.state, "fish");
  const fishAt = t;
  s = tackle(FM, fishAt + 100);
  assert.equal(s.ellipse, 1, "a splash where the sinker landed");
  assert.equal(s.arc, 1, "the float on the swell");
  s = tackle(FM, fishAt + 1500);
  assert.equal(s.ellipse, 0, "the splash is gone after 1.2 s");
  assert.equal(s.arc, 1);
});

test("while fishing he casts again after a while, and never moves", () => {
  const { f, t: t0 } = fishingWorld(11);
  let t = t0;
  while (f.state.state !== "fish") f.update(1 / 30, (t += FRAME));
  const spot = f.state;
  const kinds = new Set();
  for (const end = t + 100_000; t < end; t += FRAME) {
    f.update(1 / 30, t);
    kinds.add(f.state.state);
    assert.equal(f.state.Z, spot.Z);
    assert.equal(f.state.X, spot.X);
  }
  assert.deepEqual([...kinds].sort(), ["cast", "fish"], "he alternates casting and fishing");
});

test("leaving while fishing: he reels in, then walks back and is gone", () => {
  const { FM, f, t: t0 } = fishingWorld(5);
  let t = t0;
  while (f.state.state !== "fish") f.update(1 / 30, (t += FRAME));
  f.leave(t);
  f.leave(t); // asking twice changes nothing
  f.update(1 / 30, (t += FRAME));
  assert.equal(f.state.state, "reel");
  assert.equal(f.state.leaving, true);
  const s = tackle(FM, t + 800);
  assert.equal(s.quad, 1, "the string is still drawn while he reels it in");
  assert.equal(s.ellipse, 0, "no splash while reeling");
  const seen = [];
  for (const end = t + 120_000; t < end && f.present; t += FRAME) {
    f.update(1 / 30, t);
    if (f.state && seen[seen.length - 1] !== f.state.state) seen.push(f.state.state);
  }
  assert.deepEqual(seen, ["reel", "walk"]);
  assert.equal(f.present, false);
});

test("a fisherman who is walking has no tackle in the water", () => {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js"]);
  const f = FM.pier.fisherman;
  f.clear();
  f.arrive(0, fakeHuman(FM), seeded(2));
  f.update(1 / 30, FRAME);
  const s = tackle(FM, FRAME);
  assert.equal(s.quad, 0);
  assert.equal(s.arc, 0);
});

test("got to their place, whoever comes to fish turns to the sea in steps: no foot on the deck slides (#703)", () => {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js"], { random: seeded(3) });
  const U = FM.estelita.UNIT_M;
  const human = FM.human.create({ ...FM.human.randomLook(seeded(2), false), H: 1.75 / U });
  assert.ok(human.soles, "the figure says where its feet are");
  const f = FM.pier.fisherman;
  const feet = []; // on each frame, from the legs the pier moved: where each foot is on the deck, in meters
  let turned = 0;
  let was = null;
  const step = human.step;
  human.step = (dt, speed, style, at) => {
    step(dt, speed, style, at);
    if (f.state.state === "walk") return;
    if (was !== null) turned += Math.abs(wrap(at.heading - was));
    was = at.heading;
    const [c, s] = [Math.cos(at.heading), Math.sin(at.heading)];
    feet.push(human.soles({}).map(({ foot, f: ahead, l, down }) => ({ id: foot, X: (at.x + ahead * c - l * s) * U, Z: (at.y / FM.estelita.K + ahead * s + l * c) * U, down })));
  };
  f.clear();
  f.arrive(0, human, seeded(7));
  for (let t = FRAME; f.state.state !== "fish"; t += FRAME) f.update(1 / 30, t);
  assert.ok(turned > Math.PI / 3, `they turned ${turned.toFixed(2)} rad on the spot`);
  for (const [foot, { worst }] of Object.entries(slides(feet))) {
    assert.ok(worst <= SLIDE_M, `the ${foot} foot slid ${(worst * 100).toFixed(1)} cm on the deck`);
    assert.ok(feet.some((now) => !now.find((x) => x.id === foot).down), `the ${foot} foot never stepped`);
  }
});
