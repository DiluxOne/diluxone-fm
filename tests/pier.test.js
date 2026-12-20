const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const W = 1280;
const H = 720;

// The real beach (dune height field included), the people and the pier.
function world(extra = []) {
  const FM = load(["beach.js", "estelita.js", "human.js", "pier.js", ...extra]);
  FM.pier.fisherman.clear();
  return FM;
}

// A person that only records what the pier asks of it.
function fakeHuman(FM) {
  return { look: { H: 1.75 / FM.estelita.UNIT_M }, hand: null, step() {}, draw() {} };
}

const inFrame = ([x, y]) => x >= 0 && x <= W && y >= 0 && y <= H;

test("the pier is tall: we look up at its underside and a person walks under its beams", () => {
  const FM = world();
  const M = FM.pier.METERS;
  const under = M.deck - M.slab;
  assert.ok(M.deck >= 5, `deck at ${M.deck} m`);
  assert.ok(under > FM.space.CAMERA_HEIGHT_M, "the underside is above the camera");
  // The lowest part over the beach is the cap block on each pile: a tall walker clears it with room to spare.
  const clearance = under - M.girder - M.beam - M.cap.h;
  assert.ok(clearance > FM.space.SIZE.adult[1] + 1, `${clearance} m under the caps`);
});

test("its landward start is out of the frame, and it runs along the left edge to the horizon", () => {
  const FM = world();
  const { METERS: M, project, END } = FM.pier;
  for (const X of [M.inner, M.inner - M.width]) for (const h of [M.deck - M.slab, M.deck + M.rail]) assert.ok(!inFrame(project(X, h, M.start)), `start corner ${X},${h} on screen`);
  // Converging rails: far apart near the camera, a few pixels at the end, by the vanishing point.
  const [x, y] = project(M.inner, M.deck, END);
  assert.ok(Math.hypot(x - 640, y - FM.space.HORIZON) < 25);
  // The whole pier stays on the left half: never over Estelita's beach or the center.
  for (let Z = M.start; Z <= END; Z += 5) assert.ok(project(M.inner, 0, Z)[0] < 640);
});

test("no staircase: nothing of the pier stands in the walking lane but its piles", () => {
  const FM = world();
  const M = FM.pier.METERS;
  assert.equal(M.stairBase, undefined);
  assert.equal(M.stairX, undefined);
});

test("every pile is anchored: on the sand or the dune near the beach, in the water beyond", () => {
  const FM = world();
  const { METERS: M, BENTS, project } = FM.pier;
  for (let i = 1; i < BENTS.length; i++) assert.ok(BENTS[i] - BENTS[i - 1] <= M.bent + 1e-9, "no gap between rows of piles");
  // The piles among the figures stand on the ground, lifted only by the dune under them.
  const near = FM.pier.near();
  assert.ok(near.length >= 1, "at least one pile on the beach in the frame");
  for (const p of near) {
    assert.ok(p.Z <= M.nearZ);
    assert.deepEqual([p.x, p.y], [...project(p.X, 0, p.Z)], "its ground point is on the flat beach");
    assert.ok(p.y > FM.beach.SHORE - 5 && p.y < H, `pile ${p.id} stands on the beach (row ${p.y})`);
  }
  // The rest stand in the swash or the sea, above the dry shoreline.
  for (const Z of BENTS.filter((z) => z > M.nearZ)) assert.ok(project(0, 0, Z)[1] < FM.beach.SHORE, `piles at ${Z} m stand in the water`);
});

test("the piles on the sand are sorted by depth with the figures, and everyone walks around them", () => {
  const FM = world(["life.js"]);
  const life = FM.life.create({ random: seeded(5) });
  const ids = life.obstacles().map((o) => o.id);
  for (const p of FM.pier.near()) assert.ok(ids.includes(p.id), `${p.id} is a footprint`);
  // A pile further than Estelita is drawn behind her, a nearer one in front.
  const P = { ...FM.beach.PALETTES.day, light: 1 };
  FM.pier.draw(fakeContext(), P, 0, 0.5);
  const pile = FM.pier.near()[0];
  const calls = [];
  const original = pile.draw;
  pile.draw = (ctx) => calls.push("pile");
  try {
    const env = { period: "day", waves: 0.5, light: 1, palette: P };
    life.draw(fakeContext(), 0, env, "back", pile.y + 20);
    assert.deepEqual(calls, ["pile"], "behind a dog standing nearer");
    calls.length = 0;
    life.draw(fakeContext(), 0, env, "front", pile.y + 20);
    assert.deepEqual(calls, []);
    life.draw(fakeContext(), 0, env, "front", pile.y - 20);
    assert.deepEqual(calls, ["pile"], "in front of a dog standing further");
  } finally {
    pile.draw = original;
  }
});

test("walkers cross the beach under the pier without walking through its piles", () => {
  const FM = world(["life.js"]);
  const life = FM.life.create({ random: seeded(9) });
  const env = { period: "day", waves: 0.5, light: 1 };
  const dog = { x: 900, y: 640, asleep: false, speed: 0 };
  const piles = FM.pier.near().map((p) => ({ ...FM.space.toGround(p.x, p.y), r: p.r, id: p.id }));
  let underDeck = 0;
  for (let i = 0; i < 30 * 60 * 6; i++) {
    const t = i * FRAME;
    if (i % (30 * 20) === 0) life.trigger(["person", "jogger", "leash", "dog"][(i / 600) % 4]);
    life.update(1 / 30, t, env, dog);
    for (const e of life.entities) {
      if (e.kind !== "person") continue;
      const g = FM.space.toGround(e.x, e.y);
      if (g.X < FM.pier.METERS.inner && g.X > FM.pier.METERS.inner - FM.pier.METERS.width) underDeck++;
      for (const p of piles) assert.ok(Math.hypot(g.X - p.X, g.Z - p.Z) > p.r, `a walker went through ${p.id}`);
    }
  }
  assert.ok(underDeck > 0, "someone walked under the deck");
});

test("the fisherman is already on the deck: he walks out, casts, fishes and walks back out of the frame", () => {
  const FM = world();
  const f = FM.pier.fisherman;
  const M = FM.pier.METERS;
  assert.equal(f.arrive(0, fakeHuman(FM), seeded(7)), true);
  // Another one may come too (#576), to a spot of their own: the first one's view is what this test follows.
  assert.equal(f.arrive(0, fakeHuman(FM), seeded(8)), true, "a second one walks in too");
  const [one, two] = FM.pier.fishermen.states();
  assert.ok(Math.abs(one.spotZ - two.spotZ) >= 2, "each at their own spot");
  // He first shows up already walking on the deck, out of the frame (head included): never climbing stairs.
  const first = f.state;
  const head = FM.pier.project(first.X, first.h + 1.9, first.Z);
  assert.ok(!inFrame(first.screen) && !inFrame(head), "he enters from outside the frame");
  const states = [];
  const check = (s) => {
    assert.equal(s.h, M.deck, "feet on the deck");
    assert.ok(s.X < M.inner && s.X > M.inner - M.width, "between the rails");
    assert.deepEqual(s.screen, FM.pier.deckAt(s.X, s.Z));
  };
  let t = 0;
  for (; t < 120000; t += FRAME) {
    f.update(1 / 30, t);
    check(f.state);
    if (states[states.length - 1] !== f.state.state) states.push(f.state.state);
    if (f.state.state === "fish") break;
  }
  assert.deepEqual(states, ["walk", "turn", "cast", "fish"]);
  const spot = f.state;
  for (const end = t + 100000; t < end; t += FRAME) {
    f.update(1 / 30, t);
    assert.equal(f.state.Z, spot.Z, "he stays put while fishing");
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
  assert.ok(!inFrame(last.screen), "out of the frame");
});

test("he turns back from wherever he is", () => {
  const FM = world();
  const f = FM.pier.fisherman;
  f.arrive(0, fakeHuman(FM), seeded(3));
  let t = 0;
  for (; f.state.Z < 15; t += FRAME) f.update(1 / 30, t);
  const Z = f.state.Z;
  f.leave(t);
  f.update(1 / 30, (t += FRAME));
  assert.ok(f.state.Z < Z, "walking back toward the beach");
  for (const end = t + 30000; t < end && f.present; t += FRAME) f.update(1 / 30, t);
  assert.equal(f.present, false);
});

test("the pier draws without a canvas cache, by day and at night, with the fisherman and the near piles", () => {
  const FM = world();
  const P = { ...FM.beach.PALETTES.day };
  FM.pier.fisherman.arrive(0, fakeHuman(FM), seeded(1));
  for (let t = 0; t < 3000; t += FRAME) {
    FM.pier.fisherman.update(1 / 30, t);
    FM.pier.draw(fakeContext(), P, t, 0.5);
    FM.pier.draw(fakeContext(), FM.beach.PALETTES.night, t, 1);
    FM.pier.drawShade(fakeContext(), P);
    for (const p of FM.pier.near()) p.draw(fakeContext());
  }
});
