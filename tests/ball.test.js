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

test("a throw with the hand's movement rises as steeply as the hand, within bounds; without it, the fixed arc", () => {
  const target = space.toGround(800, 540);
  const plain = B.release(person, target, 0, "p1");
  assert.equal(plain.apex, undefined, "no launch: the arc as before");
  for (const launch of [{ x: 6, y: -6 }, { x: 8, y: -2 }, { x: 6, y: -9 }]) {
    const ball = B.release(person, target, 0, "p1", launch);
    assert.ok(ball.apex >= B.APEX_RANGE_M[0] && ball.apex <= B.APEX_RANGE_M[1], `apex ${ball.apex}`);
    const first = B.pose(ball, { dog, person, t: 0 });
    assert.ok(Math.hypot(first.x - 520, first.y - 470) < 0.5, "still leaves the hand");
    const next = B.pose(ball, { dog, person, t: 5 });
    const off = Math.abs(Math.atan2(next.y - first.y, next.x - first.x) - Math.atan2(launch.y, launch.x));
    assert.ok(off < 0.05, `its first movement follows the hand: ${off.toFixed(3)} rad`);
    assert.equal(B.pose(ball, { dog, person, t: ball.dur }).x, B.pose(plain, { dog, person, t: plain.dur }).x, "and it lands on the same spot");
  }
});

test("carried: taken only with the mouth on it, exactly on the mouth; lifted only with the hand on it", () => {
  // The touch rule is FM.ball.take (sand → mouth) and FM.ball.lift (sand → hand), both on TOUCH_PX: their absence
  // fails here on an assertion, not on calling something that is not there.
  assert.equal(typeof B.TOUCH_PX, "number", "FM.ball.TOUCH_PX");
  assert.equal(typeof B.take, "function", "FM.ball.take");
  assert.equal(typeof B.lift, "function", "FM.ball.lift");
  let ball = { state: "ground", since: 0, X: 1, Z: 6, by: "p1" };
  const lying = B.pose(ball, { dog, person, t: 0 });
  const over = (x, y) => ({ ...dog, body: { mouth: { x, y } } });
  assert.equal(B.take(ball, over(lying.x + 12, lying.y), lying, 0), ball, "a mouth 12 px away does not take it");
  assert.equal(B.take(ball, over(lying.x + B.TOUCH_PX + 0.5, lying.y), lying, 0), ball, "nor just past TOUCH_PX");
  ball = B.take(ball, over(lying.x + 2, lying.y - 2), lying, 100);
  assert.equal(ball.state, "carried", "a mouth on it takes it");
  const moved = { ...dog, x: 700, body: { mouth: { x: 757, y: 497 } } };
  const q = B.pose(ball, { dog: moved, person, t: 999 });
  assert.deepEqual([q.x, q.y], [757, 497], "follows her mouth");
  const dropped = B.drop(ball, dog, person, 1000);
  assert.equal(dropped.state, "drop");
  const first = B.pose(dropped, { dog, person, t: 1000 });
  assert.ok(Math.hypot(first.x - 655, first.y - 492) < 0.5, "the drop starts exactly on the mouth");
  const landed = B.step(dropped, 1000 + B.DROP_MS);
  assert.equal(landed.state, "ground");
  const me = space.toGround(person.x, person.y);
  assert.ok(Math.abs(landed.X - me.X) < Math.abs(space.toGround(655, 520).X - me.X), "lands between her and their feet");
  const at = B.pose(landed, { dog, person, t: 2000 });
  assert.equal(B.lift(landed, { ...person, hand: [at.x + 10, at.y] }, at), landed, "a hand 10 px away does not lift it");
  assert.equal(B.lift(landed, { ...person, hand: [at.x + 1, at.y + 1] }, at), null, "a hand on it lifts it");
  assert.equal(B.take({ ...landed, state: "flying" }, over(at.x, at.y), at, 0).state, "flying", "nothing takes it in the air");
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
    if (p && p.hand && b.state === "flying") nearHand = Math.min(nearHand, Math.hypot(b.x - p.hand[0], b.y - p.hand[1]));
  }
  for (const s of ["flying", "ground", "carried", "drop"]) assert.ok(seen.has(s), `ball ${s}: ${[...seen]}`);
  assert.ok(carried > 10, `carried frames ${carried}`);
  assert.ok(worstMouth < 1, `carried ball ${worstMouth.toFixed(1)} px from her mouth`);
  assert.ok(worstFloat < 0.5, `resting ball floats ${worstFloat.toFixed(1)} px`);
  assert.ok(nearHand < 8, `at the throw the ball comes within ${nearHand.toFixed(1)} px of the hand`);
});

// ---- #312: the ball changes anchor only on contact -------------------------------------------------------

const TOUCH = () => B.TOUCH_PX;
const MAX_STEP_PX = 40; // the fastest the ball moves on screen in one frame: a throw's arc, a running dog's mouth

// A full game of fetch, frame by frame at 30 fps, drawn every frame like the live scene. Each frame, right after
// the beach's update (before drawing), it records where the ball is and on what: "hand" (a person has it),
// "sand" (on its arc or resting on the sand) or "mouth" (a dog carries it), with every anchor's position now.
function playFetch({ friend, seconds, seed }) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const d = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  const ctx = fakeContext({});
  const frames = [];
  for (let i = 0; i < 30 * seconds; i++) {
    const t = i * FRAME;
    if (i === 0) {
      if (friend) FM.life.trigger("friend", { friend: { temperament: "playful", plan: ["ball"] } });
      else FM.life.interaction({ kind: "play", name: "Ana" });
    }
    d.update(1 / 30, t, env);
    life.update(1 / 30, t, env, d.info());
    frames.push(observe(FM, life, d, friend, t));
    life.draw(ctx, t, env, "back", d.info().y);
    d.draw(ctx, t, env);
    life.draw(ctx, t, env, "front", d.info().y);
  }
  return { frames, FM, life };
}

const played = new Map();
function game(g) {
  if (!played.has(g.name)) played.set(g.name, playFetch(g));
  return played.get(g.name);
}

function observe(FM, life, d, friend, t) {
  const at = (p) => (p ? { x: p[0], y: p[1] } : null);
  if (friend) {
    const f = life.friend;
    if (!f || f.routine !== "ball") return { t, kind: null };
    const owner = life.entities.find((e) => e.kind === "person" && e.friendSession);
    const dog = life.entities.find((e) => e.kind === "dog" && e.friendSession);
    const b = f.ball;
    const hand = owner && at(owner.hand);
    const mouths = { her: FM.ball.mouthAnchor(d.info()), friend: dog && dog.body ? FM.ball.mouthAnchor(dog) : null };
    if (!b) return { t, kind: "hand", pos: hand, hand };
    const kind = b.state === "carried" ? "mouth" : "sand";
    const feet = owner && FM.space.toGround(owner.x, owner.y);
    return { t, kind, state: b.state, pos: { x: b.x, y: b.y }, sy: b.shadowY, feet, hand, mouth: b.carrier ? mouths[b.carrier] : null, mouths, carrier: b.carrier };
  }
  const p = life.entities.find((e) => e.visit);
  if (!p) return { t, kind: null };
  const hand = at(p.hand);
  const b = life.ball;
  const mouth = FM.ball.mouthAnchor(d.info());
  if (!b) return { t, kind: p.ball ? "hand" : null, pos: hand, hand, mouth, mouths: { her: mouth } };
  return { t, kind: b.state === "carried" ? "mouth" : "sand", state: b.state, pos: { x: b.x, y: b.y }, sy: b.shadowY, feet: FM.space.toGround(p.x, p.y), hand, mouth, mouths: { her: mouth }, carrier: b.state === "carried" ? "her" : null };
}

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Every change of anchor, with the two anchors' positions in that frame.
function changes(frames) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const [was, now] = [frames[i - 1], frames[i]];
    if (!was.kind || !now.kind || was.kind === now.kind) continue;
    // The old anchor where it is now: the sand where the ball lay, the hand or the mouth that had it.
    const from = was.kind === "sand" ? was.pos : was.kind === "hand" ? now.hand : now.mouths[was.carrier];
    const to = now.kind === "hand" ? now.hand : now.pos;
    out.push({ t: now.t, from: was.kind, to: now.kind, fromState: was.state, toState: now.state, gap: from && to ? gap(from, to) : Infinity });
  }
  return out;
}

const GAMES = [{ name: "Estelita and a visitor", friend: false, seconds: 150, seed: 3 }, { name: "a friend dog and its owner", friend: true, seconds: 150, seed: 21 }];

for (const g of GAMES) {
  test(`C1: ${g.name}: the ball changes anchor only where the two anchors touch, and never jumps`, () => {
    assert.equal(typeof B.TOUCH_PX, "number", "FM.ball.TOUCH_PX");
    assert.ok(B.TOUCH_PX > 0 && B.TOUCH_PX <= 6, `a few pixels: ${B.TOUCH_PX}`);
    const { frames } = game(g);
    const moves = changes(frames);
    const kinds = new Set(moves.map((m) => `${m.from}>${m.to}`));
    for (const k of ["hand>sand", "sand>mouth", "mouth>sand", "sand>hand"]) assert.ok(kinds.has(k), `the game shows ${k}: ${[...kinds]}`);
    for (const m of moves) assert.ok(m.gap <= TOUCH(), `${m.from} → ${m.to} at ${(m.t / 1000).toFixed(2)} s with the anchors ${m.gap.toFixed(1)} px apart`);
    let worst = 0;
    for (let i = 1; i < frames.length; i++) {
      const [a, b] = [frames[i - 1], frames[i]];
      if (a.pos && b.pos && a.kind && b.kind) worst = Math.max(worst, gap(a.pos, b.pos));
    }
    assert.ok(worst <= MAX_STEP_PX, `the ball moved ${worst.toFixed(1)} px in one frame`);
  });
}

// The ball's story, one step per change of state: "held" (in a hand), "flying", "ground", "carried", "drop".
function story(frames) {
  const steps = [];
  for (const f of frames) {
    if (!f.kind) continue;
    const step = f.kind === "hand" ? "held" : f.state;
    if (steps[steps.length - 1] !== step) steps.push(step);
  }
  return steps;
}

for (const g of GAMES) {
  test(`C2: ${g.name}: every return is a drop at the person's feet and a pickup with the hand on the ball, never a jump to the hand`, () => {
    assert.equal(typeof B.TOUCH_PX, "number", "FM.ball.TOUCH_PX");
    const { frames } = game(g);
    const steps = story(frames);
    const returns = [];
    for (let i = 0; i < steps.length; i++) if (steps[i] === "carried") returns.push(steps.slice(i, i + 4).join(" → "));
    assert.ok(returns.length >= 2, `at least two returns: ${steps.join(" → ")}`);
    for (const r of returns.slice(0, -1)) assert.equal(r, "carried → drop → ground → held", "a return");
    const last = returns[returns.length - 1];
    assert.ok("carried → drop → ground → held".startsWith(last), `the last return, maybe cut by the end of the game: ${last}`);
    assert.ok(!steps.join(" ").includes("carried held"), "never carried → held");
    // At each lift, the person's hand is on the ball.
    let lifts = 0;
    for (let i = 1; i < frames.length; i++) {
      const [was, now] = [frames[i - 1], frames[i]];
      if (was.state !== "ground" || now.kind !== "hand") continue;
      lifts++;
      assert.ok(now.hand && gap(now.hand, was.pos) <= B.TOUCH_PX, `the hand ${now.hand ? gap(now.hand, was.pos).toFixed(1) : "?"} px from the ball at the lift (${(now.t / 1000).toFixed(2)} s)`);
    }
    assert.ok(lifts >= 2, `lifts: ${lifts}`);
    // Dropped at their feet: where it lands, the person can reach it crouching (within a meter of their feet).
    for (let i = 1; i < frames.length; i++) {
      if (frames[i - 1].state !== "drop" || frames[i].state !== "ground" || !frames[i].feet) continue;
      const at = space.toGround(frames[i].pos.x, frames[i].sy);
      assert.ok(Math.hypot(at.X - frames[i].feet.X, at.Z - frames[i].feet.Z) < 1, "lands at their feet");
    }
  });
}

// ---- C3: a throw lands inside the scene, on dry sand, within a person's throw -------------------------------

const W = 1280;

test("C3: aimThrow keeps every landing on dry sand on screen and within MAX_THROW_M of the thrower's feet", () => {
  assert.equal(typeof B.aimThrow, "function", "FM.ball.aimThrow");
  assert.ok(B.MAX_THROW_M >= 5 && B.MAX_THROW_M <= 15, `a person's throw: ${B.MAX_THROW_M} m`);
  const rnd = seeded(312);
  const bounds = { left: 110, right: W - 110, top: 520, bottom: 536 };
  for (let i = 0; i < 2000; i++) {
    // Throwers anywhere on the lane (some at the edges), targets anywhere, near or very far.
    const from = space.toGround(60 + rnd() * (W - 120), 500 + rnd() * 66);
    const target = { X: from.X + (rnd() - 0.5) * 60, Z: Math.max(1, from.Z + (rnd() - 0.5) * 30) };
    const at = B.aimThrow(from, target, bounds);
    const [x, y] = space.fromGround(at.X, at.Z);
    assert.ok(x >= bounds.left - 0.5 && x <= bounds.right + 0.5, `x ${x.toFixed(1)}`);
    assert.ok(y >= bounds.top - 0.5 && y <= bounds.bottom + 0.5, `row ${y.toFixed(1)}`);
    const reach = Math.hypot(at.X - from.X, at.Z - from.Z);
    const inside = space.fromGround(from.X, from.Z);
    const fromIn = inside[0] >= bounds.left && inside[0] <= bounds.right && inside[1] >= bounds.top && inside[1] <= bounds.bottom;
    if (fromIn) assert.ok(reach <= B.MAX_THROW_M + 1e-6, `${reach.toFixed(2)} m from their feet`);
  }
  // A throw already short and on the sand lands where it was aimed.
  const from = space.toGround(640, 528);
  const near = space.toGround(800, 530);
  const same = B.aimThrow(from, near, bounds);
  assert.ok(Math.abs(same.X - near.X) < 1e-6 && Math.abs(same.Z - near.Z) < 1e-6, "untouched");
});

test("C3: in the games, every throw lands inside the scene on dry sand, within MAX_THROW_M of the thrower", () => {
  assert.equal(typeof B.MAX_THROW_M, "number", "FM.ball.MAX_THROW_M");
  let throws = 0;
  for (const g of [...GAMES, { name: "another visitor", friend: false, seconds: 60, seed: 8 }, { name: "another friend", friend: true, seconds: 80, seed: 33 }]) {
    const { frames, FM } = game(g);
    const dry = FM.life.dryLine({ waves: 0.5 });
    let feet = null;
    for (let i = 1; i < frames.length; i++) {
      const [was, now] = [frames[i - 1], frames[i]];
      if (was.kind === "hand" && now.state === "flying") feet = now.feet;
      if (was.state !== "flying" || now.state !== "ground") continue;
      throws++;
      const x = now.pos.x;
      assert.ok(x >= 110 && x <= W - 110, `${g.name}: lands at x ${x.toFixed(0)}`);
      assert.ok(now.sy >= dry && now.sy <= FM.life.LANE_BOTTOM, `${g.name}: lands on row ${now.sy.toFixed(0)}, dry sand is ${dry.toFixed(0)}..${FM.life.LANE_BOTTOM}`);
      const at = space.toGround(x, now.sy);
      const reach = Math.hypot(at.X - feet.X, at.Z - feet.Z);
      assert.ok(reach <= B.MAX_THROW_M + 0.05, `${g.name}: lands ${reach.toFixed(1)} m from the thrower's feet`);
    }
  }
  assert.ok(throws >= 8, `throws: ${throws}`);
});

// ---- #553: a ball on the dune is brought back too --------------------------------------------------------

// She alone on the real beach (the dune included) with a ball resting on the sand at ground point (x, row), asked for
// it as the beach does in a fetch: ms from the start until her mouth is on it (null: never in `seconds`), and the most
// her mouth moved on screen in one frame once she stood over it.
function reachBall({ x, row, from, seconds, fps }) {
  const F = load(["estelita.js", "human.js", "life.js"], { beach: true });
  const g = F.space.toGround(x, row);
  const ball = { state: "ground", since: 0, X: g.X, Z: g.Z };
  const at = F.ball.pose(ball, { t: 0 });
  let asked = false;
  const life = {
    obstacles: () => [],
    interest(dx, dy) {
      const base = { kind: "visit", id: "ball", person: "p1", wake: true, x: at.x, y: at.sy, gait: "run", still: "stand", face: null };
      if (!asked) return { ...base, spot: [from, 560], gait: "trot" };
      return { ...base, spot: F.estelita.pickupSpot(dx, dy, [x, row], F.estelita.scaleAt(row)), pickup: [at.x, at.y] };
    },
  };
  const d = F.estelita.create({ random: seeded(5) });
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  const ctx = fakeContext({});
  let start = 0;
  let last = null;
  let jump = 0;
  for (let i = 0; i < fps * (12 + seconds); i++) {
    const t = (i * 1000) / fps;
    d.update(1 / fps, t, env);
    d.draw(ctx, t, env);
    const info = d.info();
    if (!asked && Math.abs(info.x - from) < 8 && info.speed < 5) {
      asked = true;
      start = t;
    } else if (asked) {
      const m = F.ball.mouthAnchor(info);
      if (last && info.speed === 0) jump = Math.max(jump, Math.hypot(m.x - last.x, m.y - last.y));
      last = m;
      if (F.ball.take(ball, info, at, t).state === "carried") return { ms: t - start, jump };
    }
  }
  assert.ok(asked, "she got to where she starts from");
  return { ms: null, jump };
}

test("#553: she takes the ball wherever a throw may leave it, on the dune too, from both sides", () => {
  const missed = [];
  for (const fps of [30, 12]) {
    for (const x of [110, 150, 177, 200, 230, 260, 320, 500, 900]) {
      for (const row of [536, 560, 600]) {
        for (const from of x < 300 ? [480, 620] : [x - 200, x + 200]) {
          const got = reachBall({ x, row, from, seconds: 12, fps });
          if (got.ms === null || got.ms > 8000) missed.push(`(${x}, ${row}) from x ${from} at ${fps} fps: ${got.ms === null ? "never" : `${Math.round(got.ms)} ms`}`);
          if (fps === 30) assert.ok(got.jump <= 12, `(${x}, ${row}) from x ${from}: her mouth jumps ${got.jump.toFixed(1)} px in a frame`);
        }
      }
    }
  }
  assert.deepEqual(missed, []);
});
