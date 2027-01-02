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

test("in front of someone who stays still she turns once to face them, and stays", () => {
  const s = scene();
  const phi = H0 + rad(120);
  // They stand there 20 seconds after she faces them, shifting their weight: seen from her, up to 6 degrees to each side.
  const who = (t) => s.visitor(phi + rad(6) * Math.sin(t / 900), { face: undefined, still: "alert" });
  for (let i = 0; i < 90; i++) {
    s.world.interest = who(s.world.t);
    s.frame();
  }
  const faced = s.dog.sample().heading;
  assert.ok(Math.abs(wrap(faced - phi)) < 0.4, `she faces them, ${wrap(faced - phi).toFixed(2)} rad off`);
  const seen = [];
  for (let i = 0; i < 20 * 30; i++) {
    s.world.interest = who(s.world.t);
    s.frame();
    seen.push({ body: s.dog.sample().heading, head: s.dog.sample().head });
  }
  const most = Math.max(...seen.map((x) => Math.abs(wrap(x.body - faced))));
  assert.ok(most < rad(10), `her body turned ${((most * 180) / Math.PI).toFixed(1)} degrees again`);
  // The head does the rest.
  const reach = (k) => Math.max(...seen.map((x) => x[k])) - Math.min(...seen.map((x) => x[k]));
  assert.ok(reach("head") > rad(6), `her head follows them, over ${reach("head").toFixed(2)} rad`);
  // Someone who goes round her gets one turn, all the way, and she settles again.
  s.world.interest = s.visitor(phi + rad(60), { still: "alert" });
  for (let i = 0; i < 90; i++) s.frame();
  assert.ok(Math.abs(wrap(s.dog.sample().heading - phi - rad(60))) < 0.2, "then she turns to them");
});

// The same with the beach's own visitor, for every kind of visit she waits through by them.
for (const kind of ["greet", "treat", "pet"]) {
  test(`a visitor who stays 20 seconds by her (${kind}) is faced once`, () => {
    const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(3) });
    const life = FM.life.create({ random: seeded(5) });
    FM.life.setDensity(0);
    const dog = FM.estelita.create({ random: seeded(6) });
    const env = { estelita: "watching_sea", waves: 0.3, bpm: 84, light: 1, period: "day", life };
    const ctx = fakeContext();
    let t = 0;
    const frame = () => {
      t += DT * 1000;
      dog.update(DT, t, env);
      life.update(DT, t, env, dog.info());
      dog.draw(ctx, t, env);
    };
    FM.life.interaction({ kind, name: "Ana" });
    const visit = () => (life.entities.find((e) => e.visit) || {}).visit;
    for (let i = 0; i < 60 * 30 && !(visit() && visit().state === "with"); i++) frame();
    assert.equal(visit() && visit().state, "with", "she is by them");
    for (let i = 0; i < 30; i++) frame();
    const faced = dog.sample().heading;
    let most = 0;
    for (let i = 0; i < 20 * 30; i++) {
      Object.assign(visit(), { since: t, given: 0 }); // they stay, asking nothing else
      frame();
      most = Math.max(most, Math.abs(wrap(dog.sample().heading - faced)));
    }
    assert.ok(most < rad(10), `her body turned ${((most * 180) / Math.PI).toFixed(1)} degrees again`);
  });
}
