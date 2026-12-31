// A visitor throws the ball with the whole body (#553): a throw plan (FM.human.throwPlan) picks an underarm toss or
// an overarm throw, and the pose (legs, arms) moves the hand, the torso, the other arm and the front foot along it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FM = load(["estelita.js", "human.js"]);
const HEIGHTS_M = [1.5, 1.75, 1.95];
const STYLES = { underarm: 2, overarm: 9 }; // a short toss and a long throw, in meters to the landing spot

function person(heightM, seed) {
  const look = FM.human.randomLook(seeded(seed), false);
  look.H = heightM / FM.estelita.UNIT_M;
  return FM.human.create(look);
}

// A few plans of each style, each drawn from its own stream (the person's own luck).
function plans(style) {
  assert.equal(typeof FM.human.throwPlan, "function", "FM.human.throwPlan");
  const out = [];
  for (let seed = 1; out.length < 3 && seed < 100; seed++) {
    const plan = FM.human.throwPlan(seeded(seed), { distM: STYLES[style] });
    if (plan.style === style) out.push(plan);
  }
  assert.equal(out.length, 3, `three ${style} plans`);
  return out;
}

// The arm chain in the shoulders' frame, turned into the body's own frame (f toward the target, l lateral, h up).
const toBody = ([f, l, h], yaw) => [f * Math.cos(yaw) - l * Math.sin(yaw), f * Math.sin(yaw) + l * Math.cos(yaw), h];

function pose(man, plan, k) {
  const o = { heading: 0, ball: true, throwK: k, throwPlan: plan };
  const legs = man.legs(o);
  const arms = man.arms(o).map((a) => ({ side: a.side, holds: a.holds, S: toBody(a.S, legs.shoulderYaw), E: toBody(a.E, legs.shoulderYaw), W: toBody(a.W, legs.shoulderYaw) }));
  return { legs, arms, hand: arms.find((a) => a.side === 1) };
}

test("C1: at the release the hand is in front of the shoulder, moving toward the target at about its fastest", () => {
  for (const style of Object.keys(STYLES)) {
    for (const plan of plans(style)) {
      assert.ok(plan.release > 0.2 && plan.release < 0.8, `release ${plan.release}`);
      assert.ok(plan.durMs > 600 && plan.durMs < 2000, `duration ${plan.durMs}`);
      for (const [i, heightM] of HEIGHTS_M.entries()) {
        const man = person(heightM, 10 + i);
        const H = man.look.H;
        const dk = 0.002;
        const forward = (k) => pose(man, plan, k).hand.W[0];
        let fastest = 0;
        for (let k = dk; k <= 1 - dk; k += dk) fastest = Math.max(fastest, (forward(k + dk) - forward(k - dk)) / (2 * dk));
        const r = plan.release;
        const atRelease = (forward(r + dk) - forward(r - dk)) / (2 * dk);
        const at = pose(man, plan, r).hand;
        const label = `${style} ${heightM} m`;
        assert.ok(at.W[0] - at.S[0] > 0.05 * H, `${label}: hand ${((at.W[0] - at.S[0]) / H).toFixed(3)} H in front of the shoulder`);
        assert.ok(fastest > 0, `${label}: the hand moves toward the target`);
        assert.ok(atRelease >= 0.8 * fastest, `${label}: at the release ${atRelease.toFixed(1)} of the swing's fastest ${fastest.toFixed(1)}`);
        assert.equal(pose(man, plan, r - 0.01).hand.holds, "ball", `${label}: the ball is in the hand before the release`);
        assert.equal(pose(man, plan, r + 0.01).hand.holds, null, `${label}: and gone after it`);
      }
    }
  }
});

test("C1: the style comes from the distance, the person's own stream varies timing and height", () => {
  assert.equal(typeof FM.human.throwPlan, "function", "FM.human.throwPlan");
  for (let seed = 1; seed < 40; seed++) {
    assert.equal(FM.human.throwPlan(seeded(seed), { distM: 2 }).style, "underarm");
    assert.equal(FM.human.throwPlan(seeded(seed), { distM: 9 }).style, "overarm");
  }
  const durations = new Set();
  const lifts = new Set();
  for (let seed = 1; seed < 10; seed++) {
    const plan = FM.human.throwPlan(seeded(seed), { distM: 9 });
    durations.add(Math.round(plan.durMs));
    lifts.add(plan.lift.toFixed(3));
    assert.ok(Math.abs(plan.lift) <= 0.08, `hand height within 8% of H: ${plan.lift}`);
  }
  assert.ok(durations.size > 3 && lifts.size > 3, "each person throws a little differently");
  const a = FM.human.throwPlan(seeded(7), { distM: 5 });
  const b = FM.human.throwPlan(seeded(7), { distM: 5 });
  assert.deepEqual(a, b, "the same stream gives the same throw");
});

// ---- C2: the ball's first movement continues the hand's ------------------------------------------------

const FRAME = 1000 / 30;
const angleBetween = (a, b) => {
  const d = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
  return Math.abs(d) * (180 / Math.PI);
};

// The throwing hand on screen, as drawn for a person standing at (x, y) facing `heading`, at k of the throw.
function handOnScreen(man, plan, k, x, y, heading) {
  const o = { heading, ball: true, throwK: k, throwPlan: plan };
  const yaw = man.legs(o).shoulderYaw;
  const W = man.arms(o).find((a) => a.side === 1).W;
  const s = FM.estelita.scaleAt(y);
  const [px, py] = FM.human.project(W[0], W[1], W[2], heading + yaw);
  return [x + px * s, y + py * s];
}

test("C2: released straight from the hand, the ball starts on it and moves the way it moves (both styles)", () => {
  const FMB = load(["estelita.js", "human.js", "life.js"]);
  const B = FMB.ball;
  assert.equal(B.release.length >= 5, true, "FM.ball.release takes the hand's movement (launch)");
  const K = FMB.estelita.K;
  for (const style of Object.keys(STYLES)) {
    for (const plan of plans(style)) {
      for (const heading of [0, 0.35, -0.35, Math.PI]) {
        const man = person(1.75, 3);
        const x = 600;
        const y = 540;
        const frameK = FRAME / plan.durMs;
        const before = handOnScreen(man, plan, plan.release - 2 * frameK, x, y, heading);
        const hand = handOnScreen(man, plan, plan.release - frameK, x, y, heading);
        const launch = { x: hand[0] - before[0], y: hand[1] - before[1] };
        // The landing spot STYLES[style] meters ahead of them, the way they face.
        const ppm = FMB.space.ppm(y);
        const spot = [x + Math.cos(heading) * STYLES[style] * ppm, y + Math.sin(heading) * K * STYLES[style] * ppm];
        const target = FMB.space.toGround(spot[0], spot[1]);
        const thrower = { x, y, dir: Math.cos(heading) >= 0 ? 1 : -1, hand };
        const ball = B.release(thrower, target, 0, "p", launch);
        const first = B.pose(ball, { person: thrower, t: 0 });
        const next = B.pose(ball, { person: thrower, t: FRAME });
        const label = `${style} heading ${heading.toFixed(2)}`;
        assert.ok(Math.hypot(first.x - hand[0], first.y - hand[1]) <= B.TOUCH_PX, `${label}: starts on the hand`);
        const turn = angleBetween([launch.x, launch.y], [next.x - first.x, next.y - first.y]);
        assert.ok(turn <= 35, `${label}: its first movement is ${turn.toFixed(1)}° off the hand's`);
      }
    }
  }
});

test("C2: in a play visit the ball leaves the drawn hand and keeps its movement", () => {
  const styles = new Set();
  let throws = 0;
  for (const seed of [3, 5, 8, 13]) {
    const FMV = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed + 100) });
    const life = FMV.life.create({ random: seeded(seed) });
    const d = FMV.estelita.create({ random: seeded(seed + 1) });
    FMV.life.setDensity(0);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
    const ctx = fakeContext({});
    let pending = null;
    let wasFlying = false;
    for (let i = 0; i < 30 * 60 && throws < 12; i++) {
      const t = i * FRAME;
      if (i === 0) FMV.life.interaction({ kind: "play", name: "Ana" });
      d.update(1 / 30, t, env);
      life.update(1 / 30, t, env, d.info());
      const b = life.ball;
      const p = life.entities.find((e) => e.visit);
      const v = life.visiting;
      if (pending && b && b.x !== undefined) {
        const turn = angleBetween(pending.launch, [b.x - pending.first[0], b.y - pending.first[1]]);
        assert.ok(turn <= 35, `${pending.style}: the ball's first movement is ${turn.toFixed(1)}° off the hand's`);
        pending = null;
      }
      const flying = Boolean(b && b.state === "flying");
      if (flying && !wasFlying && p && p.hand && p.handPrev) {
        throws++;
        styles.add(v.style);
        assert.ok(Math.hypot(b.x - p.hand[0], b.y - p.hand[1]) <= FMV.ball.TOUCH_PX, `the ball starts on the hand: ${b.x},${b.y} vs ${p.hand}`);
        pending = { first: [b.x, b.y], launch: [p.hand[0] - p.handPrev[0], p.hand[1] - p.handPrev[1]], style: v.style };
      }
      wasFlying = flying;
      life.draw(ctx, t, env, "back", d.info().y);
      d.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", d.info().y);
    }
  }
  assert.ok(throws >= 4, `throws seen: ${throws}`);
  assert.ok([...styles].every((s) => s === "underarm" || s === "overarm"), `styles: ${[...styles]}`);
});

// ---- C3: a whole throw, frame by frame ------------------------------------------------------------------

const MAX_JOINT_STEP = 0.12; // the most any joint moves in one frame at 30 fps, as a share of the height

test("C3: a whole throw at 30 fps moves every joint smoothly; the torso turns, the front foot steps, the other arm moves", () => {
  assert.equal(typeof FM.human.throwPlan, "function", "FM.human.throwPlan");
  for (const style of Object.keys(STYLES)) {
    for (const plan of plans(style)) {
      for (const [i, heightM] of HEIGHTS_M.entries()) {
        const man = person(heightM, 20 + i);
        const H = man.look.H;
        const frames = Math.ceil(plan.durMs / FRAME);
        const joints = [];
        const yaws = [];
        const front = [];
        const other = [];
        for (let n = 0; n <= frames; n++) {
          const k = Math.min(1, (n * FRAME) / plan.durMs);
          const { legs, arms } = pose(man, plan, k);
          const at = {};
          for (const a of arms) for (const name of ["S", "E", "W"]) at[`${name}${a.side}`] = a[name];
          for (const ft of legs.feet) {
            const l = ft.side * 0.05 * H;
            at[`hip${ft.side}`] = [ft.hip[0], l, ft.hip[1]];
            at[`knee${ft.side}`] = [ft.knee[0], l, ft.knee[1]];
            at[`ankle${ft.side}`] = [ft.ankle[0], l, ft.ankle[1]];
          }
          joints.push(at);
          yaws.push(legs.shoulderYaw);
          front.push(legs.feet.find((f) => f.side === -1).f);
          other.push(arms.find((a) => a.side === -1).W);
        }
        const label = `${style} ${heightM} m`;
        let worst = { step: 0 };
        for (let n = 1; n < joints.length; n++) {
          for (const name of Object.keys(joints[n])) {
            const [a, b] = [joints[n - 1][name], joints[n][name]];
            const step = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / H;
            if (step > worst.step) worst = { step, name, n };
          }
        }
        assert.ok(worst.step <= MAX_JOINT_STEP, `${label}: ${worst.name} jumps ${worst.step.toFixed(3)} H at frame ${worst.n}`);
        assert.ok(Math.max(...yaws) - Math.min(...yaws) >= 0.3, `${label}: the shoulders turn ${(Math.max(...yaws) - Math.min(...yaws)).toFixed(2)} rad`);
        assert.ok(Math.max(...front) - front[0] >= 0.08 * H, `${label}: the front foot steps ${((Math.max(...front) - front[0]) / H).toFixed(3)} H`);
        const moved = Math.max(...other.map((w) => Math.hypot(w[0] - other[0][0], w[1] - other[0][1], w[2] - other[0][2])));
        assert.ok(moved >= 0.1 * H, `${label}: the other arm moves ${(moved / H).toFixed(3)} H`);
        // It ends where it began: standing, the arms down.
        for (const name of Object.keys(joints[0])) {
          const [a, b] = [joints[0][name], joints[joints.length - 1][name]];
          assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < 0.01 * H, `${label}: ${name} back where it started`);
        }
      }
    }
  }
});

// ---- C4: standing and facing the landing spot before the wind-up ---------------------------------------

test("C4: after picking the ball up they stand and turn to the landing spot before the wind-up begins", () => {
  let swings = 0;
  let afterPickup = 0;
  let aimed = 0;
  for (const seed of [3, 7, 11]) {
    const FMV = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed + 200) });
    const life = FMV.life.create({ random: seeded(seed) });
    const d = FMV.estelita.create({ random: seeded(seed + 1) });
    FMV.life.setDensity(0);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
    const ctx = fakeContext({});
    let was = null;
    let throws = 0;
    let aimFrom = null;
    for (let i = 0; i < 30 * 120; i++) {
      const t = i * FRAME;
      if (i === 0) FMV.life.interaction({ kind: "play", name: "Ana" });
      d.update(1 / 30, t, env);
      life.update(1 / 30, t, env, d.info());
      const v = life.visiting;
      const p = life.entities.find((e) => e.visit);
      const step = v && v.kind === "play" ? v.step : null;
      if (step === "aim") aimed++;
      if (step === "aim" && was !== "aim") aimFrom = t;
      if (step === "swing" && was !== "swing") {
        swings++;
        if (throws > 0) afterPickup++;
        throws++;
        const [tx, ty] = FMV.space.fromGround(p.visit.target.X, p.visit.target.Z);
        const toSpot = Math.atan2((ty - p.y) / FMV.estelita.K, tx - p.x);
        const off = Math.abs(Math.atan2(Math.sin(toSpot - p.heading), Math.cos(toSpot - p.heading))) * (180 / Math.PI);
        assert.ok(p.crouch < 0.05, `throw ${throws} (seed ${seed}): standing (crouch ${p.crouch.toFixed(3)}) when the wind-up begins`);
        assert.ok(off <= 20, `throw ${throws} (seed ${seed}): facing the landing spot within 20°, ${off.toFixed(1)}° off`);
        assert.ok(v.throwK < 0.05, `the wind-up only begins now: throwK ${v.throwK}`);
        // Never a wait for ever: the aim gives way to the swing within its fallback (1.5 s, then the quicker turn).
        assert.ok(aimFrom !== null && t - aimFrom <= 3000 + FRAME, `throw ${throws} (seed ${seed}): aimed for ${aimFrom === null ? "?" : Math.round(t - aimFrom)} ms`);
      }
      was = step;
      life.draw(ctx, t, env, "back", d.info().y);
      d.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", d.info().y);
    }
  }
  assert.ok(swings >= 6, `throws seen: ${swings}`);
  assert.ok(afterPickup >= 3, `throws right after a pickup: ${afterPickup}`);
  assert.ok(aimed > 0, "they aim first (the aim step)");
});

// The tug's grab (#553): it ends in a run only when the mouths, measured, never settle on the stick. With the dogs
// not drawn there is nothing measured, and the cap must not end it (it shifted the beach's seeded luck).
test("a tug's grab gives up on mouths that never settle, and never on mouths nobody measured", () => {
  const grabs = (drawn) => {
    const F = load(["estelita.js", "human.js", "life.js"]);
    const anchor = F.ball.mouthAnchor;
    // Hers is always read a stick and a half off, so the two never settle on the stick's length.
    F.ball.mouthAnchor = (dog) => {
      const m = anchor(dog);
      return dog.breed ? m : { ...m, y: m.y - 1.5 * F.friends.STICK_M * F.space.ppm(m.row) };
    };
    const life = F.life.create({ random: seeded(13) });
    const d = F.estelita.create({ random: seeded(14) });
    F.life.setDensity(0);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
    const ctx = fakeContext({});
    let since = null;
    for (let i = 0; i < 30 * 80; i++) {
      const t = (i * 1000) / 30;
      if (i === 0) F.life.trigger("friend", { friend: { temperament: "playful", plan: ["tug"] } });
      d.update(1 / 30, t, env);
      life.update(1 / 30, t, env, d.info());
      if (drawn) {
        life.draw(ctx, t, env, "back", d.info().y);
        d.draw(ctx, t, env);
        life.draw(ctx, t, env, "front", d.info().y);
      }
      const f = life.entities.find((e) => e.kind === "dog" && e.friendSession);
      const r = f && f.friendSession.phase === "play" ? f.friendSession.routine : null;
      if (!r || r.name !== "tug" || !r.mode) continue;
      if (since === null) since = t;
      if (r.mode !== "grab") return { mode: r.mode, ms: t - since };
      if (t - since > 10000) return { mode: "grab", ms: t - since };
    }
    return null;
  };
  const measured = grabs(true);
  assert.ok(measured, "a tug began");
  assert.equal(measured.mode, "run", "the grab ends in a run");
  assert.ok(measured.ms > 5900 && measured.ms < 6200, `after 6 s: ${Math.round(measured.ms)} ms`);
  const unmeasured = grabs(false);
  assert.ok(unmeasured, "a tug began, with nothing drawn");
  assert.equal(unmeasured.mode, "grab", `with no mouths measured the grab went to ${unmeasured.mode} after ${Math.round(unmeasured.ms)} ms`);
});
