// The other dogs of the beach turn by stepping, like Estelita (#703): a paw on the sand stays where it is until it
// lifts. A loose dog turns to her on the spot, every breed at its own size, and a friend all through its visit.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");
const { DT, TURNS, SLIDE_M, rad, wrap, toeCanvas, movingAtOnce, assertAsDrawn, assertStepped, slides } = require("./helpers/standing-turns.js");

const AT = [640, 620];
const ENV = { estelita: "watching_sea", bpm: 84, period: "day", waves: 0.4, light: 1 };
const FILES = ["estelita.js", "human.js", "life.js"];

// A dog of that breed standing on the sand with Estelita by it, whom it turns to wherever she is. The breed wears white
// toes, so where its paws are drawn can be told from the drawing. frame() gives them, in meters.
function scene(breed) {
  const FM = load(FILES, { random: seeded(3) });
  const life = FM.life.create({ random: seeded(5) });
  FM.life.setDensity(0);
  const canvas = toeCanvas(fakeContext);
  const her = { x: 0, y: 0, heading: 0, speed: 0, still: "stand", asleep: false, r: 0.42 };
  const put = (phi, [x, y] = AT) => Object.assign(her, { x: x + 190 * Math.cos(phi), y: y + FM.estelita.K * 190 * Math.sin(phi) });
  put(0);
  FM.life.trigger("dog");
  let t = 0;
  const step = () => life.update(DT, (t += DT * 1000), ENV, her);
  step();
  const d = life.entities.find((e) => e.kind === "dog");
  Object.assign(d, { rig: FM.estelita.createRig({ ...FM.estelita.BREEDS[breed], toes: true }, seeded(8)), x: AT[0], y: AT[1], heading: 0, vx: 0, lane: AT[1], met: true, pauseUntil: Infinity, nextBark: Infinity });
  const frame = () => {
    step();
    for (const layer of ["back", "front"]) life.draw(canvas.ctx, t, ENV, layer, her.y);
    return canvas.take(FM, d.x, d.y, FM.estelita.scaleAt(d.y) * d.rig.scale);
  };
  for (let i = 0; i < 60; i++) frame();
  return { d, life, frame, put: (phi) => put(phi, [d.x, d.y]) };
}

for (const breed of ["lab", "dachshund", "shepherd"]) {
  for (const deg of TURNS) {
    test(`a ${breed} turning ${deg}° on the spot steps round: no paw on the sand slides`, () => {
      const s = scene(breed);
      const from = s.d.heading;
      s.put(from + rad(deg));
      const frames = [];
      const shots = [];
      for (let i = 0; i < 120; i++) {
        shots.push(s.frame());
        if (typeof s.life.feet !== "function") continue;
        frames.push(s.life.feet());
        assertAsDrawn(assert, frames.at(-1), shots.at(-1));
      }
      assert.ok(movingAtOnce(shots) <= 2, `one pair of paws at a time, ${movingAtOnce(shots)} moved`);
      assertStepped(assert, frames, deg, 4, `${breed}, ${deg}°`);
      assert.ok(Math.abs(wrap(s.d.heading - from - rad(deg))) < 0.1, "it faces her");
    });
  }
}

test("a small turn is a look: the dog's paws stay and its head turns", () => {
  const s = scene("lab");
  const from = s.d.heading;
  s.put(from + rad(15));
  const frames = [];
  for (let i = 0; i < 60; i++) {
    s.frame();
    frames.push(s.life.feet());
  }
  assert.ok(Math.abs(s.d.heading - from) < 0.01, "the body stays");
  assert.ok(Object.values(slides(frames)).every((f) => f.lifts === 0 && f.worst < 0.005), "the paws too");
  assert.ok(wrap(s.d.rig.signature.head - from) > rad(10), "the head turns to her");
});

// A friend's whole visit: in every moment the friend is stopped, turning on the spot, none of its paws on the sand slides.
test("a friend at play never slides a paw while it stands", () => {
  const FM = load(FILES, { random: seeded(21) });
  const life = FM.life.create({ random: seeded(11) });
  FM.life.setDensity(0);
  const her = FM.estelita.create({ random: seeded(12) });
  FM.life.trigger("friend", { friend: { breed: "lab", temperament: "calm", plan: ["bows", "circles"] } });
  const env = { ...ENV, life };
  const ctx = fakeContext();
  let t = 0;
  let frames = [];
  let turned = 0;
  let up = 0;
  let at = null; // where it was in the last frame
  let was = null;
  const done = () => {
    for (const [id, { worst }] of Object.entries(slides(frames))) assert.ok(worst <= SLIDE_M, `${(t / 1000).toFixed(1)} s: ${id} slid ${(worst * 100).toFixed(1)} cm`);
    frames = [];
  };
  for (let i = 0; i < 30 * 180; i++) {
    t += DT * 1000;
    her.update(DT, t, env);
    life.update(DT, t, env, her.info());
    for (const layer of ["back", "front"]) life.draw(ctx, t, env, layer, her.position[1]);
    const d = life.entities.find((e) => e.kind === "dog" && e.friendSession);
    // On its feet: getting up from a bow or from lying, its paws come back under it (1 s at the most).
    const upright = Boolean(d) && ["stand", "alert"].includes(d.rig.still);
    up = upright ? up + DT : 0;
    const stands = up > 1 && d.vx === 0 && Boolean(at) && Math.hypot(d.x - at[0], d.y - at[1]) < 0.3;
    at = d ? [d.x, d.y] : null;
    if (stands && was) turned += Math.abs(wrap(d.heading - was));
    was = stands ? d.heading : null;
    if (stands) frames.push(life.feet().filter((f) => f.id.startsWith(`dog:${d.id}:`)));
    else done();
  }
  done();
  assert.ok(turned > Math.PI, `it turned on the spot ${turned.toFixed(1)} rad in all`);
});
