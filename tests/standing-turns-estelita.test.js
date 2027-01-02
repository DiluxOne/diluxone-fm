// Estelita turns by stepping (#703): a paw on the sand stays where it is until it lifts, when she turns to someone and
// when she turns to her way before she walks. Measured with feet(), and against the four white toes she draws.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const { DT, TURNS, rad, wrap, toeCanvas, movingAtOnce, assertAsDrawn, assertStepped } = require("./helpers/standing-turns.js");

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
  const canvas = toeCanvas(fakeContext);
  const frame = () => {
    world.t += DT * 1000;
    dog.update(DT, world.t, env);
    dog.draw(canvas.ctx, world.t, env);
    const { x, y } = dog.sample();
    return canvas.take(FM, x, y, scaleAt(y));
  };
  for (let i = 0; i < 150; i++) frame();
  return { dog, world, frame, visitor };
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
    assertAsDrawn(assert, frames.at(-1), toes);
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
