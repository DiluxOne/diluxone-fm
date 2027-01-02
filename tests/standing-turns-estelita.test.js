// Estelita turns by stepping (#703): a paw on the sand stays where it is until it lifts, when she turns to someone and
// when she turns to her way before she walks. Measured with feet(), and against the four white toes she draws (the only
// ellipses of radius 2.8 in depth, scene/estelita.js `toes`).
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const { DT, TURNS, SLIDE_M, rad, wrap, assertStepped } = require("./helpers/standing-turns.js");

const H0 = -1.1; // the way she faces at first
const SPOT = [700, 600];
const WALKS = 4; // units/s: from here on she walks

// An Estelita standing at SPOT, facing H0. frame() runs one frame and gives her toes as drawn, in meters on the sand.
function scene() {
  const FM = load(["estelita.js"]);
  const { K, scaleAt } = FM.estelita;
  const dog = FM.estelita.create({ random: seeded(7) });
  const visitor = (phi, extra) => ({ kind: "visit", id: "v", x: SPOT[0] + 200 * Math.cos(phi), y: SPOT[1] + K * 200 * Math.sin(phi), spot: SPOT, gait: "trot", still: "stand", face: phi, wake: true, ...extra });
  const world = { interest: visitor(H0), t: 0 };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => world.interest, sights: () => ({ gull: null, person: null }) } };
  let drawn = [];
  const ctx = fakeContext({ ellipse: (x, y, rx, ry, rot) => ry === 2.8 && rot === 0 && drawn.push([x, y]) });
  const frame = () => {
    world.t += DT * 1000;
    dog.update(DT, world.t, env);
    drawn = [];
    dog.draw(ctx, world.t, env);
    const { x, y } = dog.sample();
    const s = scaleAt(y);
    return drawn.map(([a, b]) => FM.space.toGround(x + a * s, y + (b + 2.3) * s)); // a toe is drawn 2.3 units over its sole
  };
  for (let i = 0; i < 150; i++) frame();
  return { dog, world, frame, visitor };
}

// How many of her toes move in each frame, from the drawing alone: on the spot, one pair at a time.
function movingAtOnce(shots) {
  const most = [];
  for (let i = 1; i < shots.length; i++) {
    const still = shots[i].filter((p) => shots[i - 1].some((q) => Math.hypot(p.X - q.X, p.Z - q.Z) < 0.003)).length;
    most.push(4 - still);
  }
  return Math.max(...most);
}

// Every paw the reader says is on the sand is where a toe is drawn.
function assertAsDrawn(feet, toes) {
  for (const { id, X, Z, down } of feet) {
    if (!down) continue;
    const off = Math.min(...toes.map((p) => Math.hypot(p.X - X, p.Z - Z)));
    assert.ok(off < 0.01, `${id} is read ${(off * 100).toFixed(1)} cm from where it is drawn`);
  }
}

function watch(s, n, until = () => false) {
  const frames = [];
  const shots = [];
  for (let i = 0; i < n; i++) {
    const toes = s.frame();
    if (until()) break;
    shots.push(toes);
    if (typeof s.dog.feet !== "function") continue;
    frames.push(s.dog.feet());
    assertAsDrawn(frames.at(-1), toes);
  }
  return { frames, shots };
}

for (const deg of TURNS) {
  test(`turning ${deg}° to face someone, no paw on the sand slides and she ends facing them`, () => {
    const s = scene();
    s.world.interest = s.visitor(H0 + rad(deg));
    const { frames, shots } = watch(s, 120);
    assert.ok(movingAtOnce(shots) <= 2, `one pair of paws at a time, ${movingAtOnce(shots)} moved`);
    assertStepped(assert, frames, deg, 4, `${deg}°`);
    assert.ok(Math.abs(wrap(s.dog.sample().heading - H0 - rad(deg))) < 0.2, "she faces them");
  });

  test(`her way ${deg}° off, she turns to it in steps before she walks`, () => {
    const s = scene();
    const phi = H0 + rad(deg);
    s.world.interest = { ...s.visitor(phi, { spot: [SPOT[0] + 150 * Math.cos(phi), SPOT[1] + 0.32 * 150 * Math.sin(phi)], face: null }) };
    const { frames, shots } = watch(s, 120, () => s.dog.sample().x !== SPOT[0] && s.dog.info().speed > WALKS);
    assert.ok(shots.length > 3 && shots.length < 120, `she turned first, then walked (${shots.length} frames)`);
    assert.ok(movingAtOnce(shots) <= 2, `one pair of paws at a time, ${movingAtOnce(shots)} moved`);
    assertStepped(assert, frames, deg, 4, `to her way, ${deg}°`);
    for (let i = 0; i < 90; i++) s.frame();
    const at = s.dog.sample();
    assert.ok(Math.hypot(at.x - s.world.interest.spot[0], at.y - s.world.interest.spot[1]) < 15, "and she gets there");
  });
}
