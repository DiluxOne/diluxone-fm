const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const W = 1280;
const H = 720;

function pierWorld() {
  const FM = load(["estelita.js", "human.js", "pier.js"]);
  FM.pier.fisherman.clear();
  return FM;
}

// A person that only records what the pier asks of it.
function fakeHuman(FM) {
  return { look: { H: 1.75 / FM.estelita.UNIT_M }, hand: null, step() {}, draw() {} };
}

const inFrame = ([x, y]) => x >= 0 && x <= W && y >= 0 && y <= H;

test("the pier's root stands on the sand, whole, inside the frame", () => {
  const FM = pierWorld();
  const { METERS: M, project } = FM.pier;
  const outer = M.inner - M.width;
  // Every corner of the root, from the footings to the rail tops, is on screen.
  for (const X of [M.inner, outer]) for (const h of [0, M.deck, M.deck + M.rail]) assert.ok(inFrame(project(X, h, M.start)), `root corner ${X},${h} off screen`);
  // On the sand: below (nearer than) the mean foam line, above the dry sand.
  const [, y] = FM.pier.rootOnSand();
  assert.ok(y > FM.beach.SHORE + 15 && y < 590, `root at row ${y}`);
  // The stair reaches the sand.
  assert.ok(inFrame(project(M.stairX, 0, M.stairBase)));
});

test("the deck recedes to the vanishing point, its rails converging", () => {
  const FM = pierWorld();
  const { METERS: M, project, END } = FM.pier;
  const outer = M.inner - M.width;
  const near = Math.abs(project(M.inner, M.deck + M.rail, M.start)[0] - project(outer, M.deck + M.rail, M.start)[0]);
  const far = Math.abs(project(M.inner, M.deck + M.rail, END)[0] - project(outer, M.deck + M.rail, END)[0]);
  assert.ok(near > 200 && far < 12, `rails ${near} px apart at the root, ${far} px at the end`);
  const [x, y] = project(M.inner, M.deck, END);
  assert.ok(Math.hypot(x - 640, y - FM.space.HORIZON) < 25, "the end sits by the vanishing point");
  // Never over Estelita's beach: nothing of the pier comes below the foam line except its root.
  assert.ok(project(M.inner, 0, M.start + M.bent)[1] < FM.beach.SHORE);
});

test("every pile is anchored: the root on the sand, the rest in the water, none floating", () => {
  const FM = pierWorld();
  const { METERS: M, BENTS, project } = FM.pier;
  // The root row stands on the sand above the swash; the next ones are always out in the sea.
  const root = project(M.inner - 0.3, 0, BENTS[0])[1];
  const swashTop = FM.beach.SHORE + 10 + 46 * 0.5; // highest foam line at waves 0.5
  assert.ok(Math.abs(BENTS[0] - M.start) < 0.5, "a row of piles right at the root");
  assert.ok(root > FM.beach.SHORE, `root piles at row ${root}, on the sand`);
  // Even when the backwash pulls furthest down the beach (waves 0.5, ripple included).
  const lowestFoam = FM.beach.SHORE - (10 + 46 * 0.5) - 8;
  for (const Z of BENTS.slice(1)) assert.ok(project(0, 0, Z)[1] < lowestFoam, `piles at ${Z} m stand in the water`);
  assert.ok(root < swashTop + 30);
});

test("the deck is continuous from the root to the end, with no gap between piles", () => {
  const FM = pierWorld();
  const { METERS: M, BENTS, END } = FM.pier;
  assert.equal(M.start + M.length, END);
  // Rows of piles every bent at most, from the root to the end platform.
  for (let i = 1; i < BENTS.length; i++) {
    const gap = BENTS[i] - BENTS[i - 1];
    assert.ok(gap > 0 && gap <= M.bent + 1e-9, `gap of ${gap} m between piles`);
  }
  assert.ok(END - BENTS[BENTS.length - 1] < 1, "a row of piles under the end");
  // The deck's edges are straight lines in perspective: points along it stay on the line root → end.
  const a = FM.pier.deckAt(M.inner, M.start);
  const b = FM.pier.deckAt(M.inner, END);
  for (const Z of [20, 50, 120, 200]) {
    const [x, y] = FM.pier.deckAt(M.inner, Z);
    const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    assert.ok(Math.abs(cross) / Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01, `deck edge bends at ${Z} m`);
  }
  // The stair reaches the deck at the root, with no step up or down.
  assert.ok(M.stairBase < M.start);
});

test("the fisherman walks onto the pier, casts, fishes and walks back off", () => {
  const FM = pierWorld();
  const f = FM.pier.fisherman;
  const M = FM.pier.METERS;
  assert.equal(f.arrive(0, fakeHuman(FM), seeded(7)), true);
  assert.equal(f.arrive(0, fakeHuman(FM), seeded(7)), false, "only one fisherman");
  const states = [];
  const check = (s) => {
    if (s.Z > M.start + 0.01) assert.equal(s.h, M.deck, "feet on the deck");
    else assert.ok(s.h >= 0 && s.h <= M.deck && s.Z >= M.stairBase - 1e-9, "on the stair or the sand");
    if (s.h === M.deck) {
      // Feet on the deck between the rails, drawn where the deck is.
      assert.ok(s.X < M.inner && s.X > M.inner - M.width);
      assert.deepEqual(s.screen, FM.pier.deckAt(s.X, s.Z));
    }
  };
  let t = 0;
  for (; t < 120000; t += FRAME) {
    f.update(1 / 30, t);
    const s = f.state;
    check(s);
    if (states[states.length - 1] !== s.state) states.push(s.state);
    if (s.state === "fish") break;
  }
  assert.deepEqual(states, ["walk", "turn", "cast", "fish"]);
  const spot = f.state;
  assert.ok(spot.Z > 15 && spot.Z < 32, `fishing ${spot.Z} m out`);
  // He stays put while fishing and casts again now and then.
  for (const end = t + 100000; t < end; t += FRAME) {
    f.update(1 / 30, t);
    assert.equal(f.state.Z, spot.Z);
  }
  f.leave(t);
  let last = null;
  for (const end = t + 90000; t < end && f.present; t += FRAME) {
    f.update(1 / 30, t);
    if (f.state) {
      check(f.state);
      last = f.state;
    }
  }
  assert.equal(f.present, false, "he left");
  assert.ok(last.screen[0] < 0, "out of the frame on the left");
});

test("he turns back from wherever he is", () => {
  const FM = pierWorld();
  const f = FM.pier.fisherman;
  f.arrive(0, fakeHuman(FM), seeded(3));
  let t = 0;
  for (; f.state.Z < FM.pier.METERS.start + 4; t += FRAME) f.update(1 / 30, t);
  const Z = f.state.Z;
  f.leave(t);
  f.update(1 / 30, (t += FRAME));
  assert.ok(f.state.Z < Z, "walking back toward the beach");
  for (const end = t + 30000; t < end && f.present; t += FRAME) f.update(1 / 30, t);
  assert.equal(f.present, false);
});

test("the pier draws without a canvas cache, by day and at night, with the fisherman", () => {
  const FM = pierWorld();
  const P = { light: 1, skyBottom: "#cfe8f2", glow: "#fff6d8", sun: [560, 96, 1], sea: "#2f6f7a", seaNear: "#5f9c98", foam: "#ffffff" };
  FM.pier.fisherman.arrive(0, fakeHuman(FM), seeded(1));
  for (let t = 0; t < 3000; t += FRAME) {
    FM.pier.fisherman.update(1 / 30, t);
    FM.pier.draw(fakeContext(), P, t, 0.5);
    FM.pier.draw(fakeContext(), { ...P, light: 0.42, sun: [0, 0, 0] }, t, 1);
  }
});
