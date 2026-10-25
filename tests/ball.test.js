// Fetch: the ball sits on her mouth while she carries it, and on the person's hand at the throw and the pickup.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const FM = load(["estelita.js", "human.js", "life.js"]);
const { ball: B, space } = FM;

const dog = { x: 600, y: 520, head: [640, 480], headHeading: 0, body: { mouth: { x: 655, y: 492 } } };
const person = { x: 500, y: 515, dir: 1, hand: [520, 470] };

test("the anchors are the rig's mouth point and the figure's hand point", () => {
  const m = B.mouthAnchor(dog);
  assert.deepEqual([m.x, m.y, m.row], [655, 492, 520]);
  const h = B.handAnchor(person);
  assert.deepEqual([h.x, h.y, h.row], [520, 470, 515]);
  const far = B.mouthAnchor({ x: 600, y: 520, head: [640, 480], headHeading: 0 });
  assert.ok(far.x > 640 && far.y > 480, "without the rig it still sits just ahead of the head");
  const chest = B.handAnchor({ x: 500, y: 515, dir: 1 });
  assert.ok(chest.y < 515 && chest.x > 500, "a chest-high guess before the figure is drawn");
});

test("a throw starts exactly on the hand, rises, lands on the sand and throws a shadow on the ground", () => {
  const target = space.toGround(800, 540);
  const ball = B.release(person, target, 0, "p1");
  const first = B.pose(ball, { dog, person, t: 0 });
  assert.ok(Math.hypot(first.x - 520, first.y - 470) < 0.5, `leaves the hand: ${first.x},${first.y}`);
  let peak = Infinity;
  for (let t = 0; t <= ball.dur; t += 20) {
    const q = B.pose(ball, { dog, person, t });
    assert.ok(q.y <= q.sy - q.r + 1e-6, "never under the ground");
    peak = Math.min(peak, q.y - q.sy);
  }
  assert.ok(peak < -0.5 * space.ppm(530), `a real arc: ${peak}`);
  const end = B.pose(ball, { dog, person, t: ball.dur });
  assert.ok(Math.abs(end.x - 800) < 0.5 && Math.abs(end.sy - 540) < 0.5, "lands on the target");
  assert.ok(Math.abs(end.y - (end.sy - end.r)) < 0.5, "resting on the sand");
  assert.equal(B.step(ball, ball.dur).state, "ground");
});

test("carried: exactly on the mouth; the grab and the lift close in on the mouth and the hand", () => {
  let ball = { state: "ground", since: 0, X: 1, Z: 6, by: "p1" };
  ball = B.grab(ball, 0);
  assert.equal(B.step(ball, B.GRAB_MS - 1).state, "grab");
  const grabEnd = B.pose(ball, { dog, person, t: B.GRAB_MS });
  assert.ok(Math.hypot(grabEnd.x - 655, grabEnd.y - 492) < 0.5, "the grab ends on the mouth");
  ball = B.step(ball, B.GRAB_MS);
  assert.equal(ball.state, "carried");
  const moved = { ...dog, x: 700, body: { mouth: { x: 757, y: 497 } } };
  const q = B.pose(ball, { dog: moved, person, t: 999 });
  assert.deepEqual([q.x, q.y], [757, 497], "follows her mouth");
  const dropped = B.drop(ball, dog, person, 1000);
  assert.equal(dropped.state, "drop");
  assert.ok(Math.hypot(B.pose(dropped, { dog, person, t: 1000 }).x - 655, B.pose(dropped, { dog, person, t: 1000 }).y - 492) < 3, "leaves the mouth");
  const landed = B.step(dropped, 1000 + B.DROP_MS);
  assert.equal(landed.state, "ground");
  const me = space.toGround(person.x, person.y);
  assert.ok(Math.abs(landed.X - me.X) < Math.abs(space.toGround(655, 520).X - me.X), "lands between her and their feet");
  const lifting = B.lift(landed, 2000);
  const done = B.pose(lifting, { dog, person, t: 2000 + B.LIFT_MS });
  assert.ok(Math.hypot(done.x - 520, done.y - 470) < 0.5, "the lift ends on the hand");
  assert.equal(B.step(lifting, 2000 + B.LIFT_MS), null);
});

test("a full game of fetch: no floating ball, none far from the mouth or the hand", () => {
  const life = FM.life.create({ random: seeded(3) });
  const d = FM.estelita.create({ random: seeded(4) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  const ctx = fakeContext({});
  const seen = new Set();
  let carried = 0;
  let worstMouth = 0;
  let worstFloat = 0;
  let nearHand = Infinity;
  for (let i = 0; i < 30 * 150; i++) {
    const t = i * FRAME;
    if (i === 0) FM.life.interaction({ kind: "play", name: "Ana" });
    d.update(1 / 30, t, env);
    life.update(1 / 30, t, env, d.info());
    if (i % 3 === 0) {
      life.draw(ctx, t, env, "back", d.info().y);
      d.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", d.info().y);
    }
    const b = life.ball;
    if (!b || b.x === undefined) continue;
    seen.add(b.state);
    if (b.state === "carried") {
      carried++;
      const m = FM.ball.mouthAnchor(d.info());
      worstMouth = Math.max(worstMouth, Math.hypot(b.x - m.x, b.y - m.y));
    }
    if (b.state === "ground") worstFloat = Math.max(worstFloat, Math.abs(b.y - (b.shadowY - b.r)));
    const p = life.entities.find((e) => e.visit);
    if (p && p.hand && (b.state === "flying" || b.state === "lift")) nearHand = Math.min(nearHand, Math.hypot(b.x - p.hand[0], b.y - p.hand[1]));
  }
  for (const s of ["flying", "ground", "grab", "carried", "drop", "lift"]) assert.ok(seen.has(s), `ball ${s}: ${[...seen]}`);
  assert.ok(carried > 10, `carried frames ${carried}`);
  assert.ok(worstMouth < 1, `carried ball ${worstMouth.toFixed(1)} px from her mouth`);
  assert.ok(worstFloat < 0.5, `resting ball floats ${worstFloat.toFixed(1)} px`);
  assert.ok(nearHand < 8, `at the throw or the pickup the ball comes within ${nearHand.toFixed(1)} px of the hand`);
});
