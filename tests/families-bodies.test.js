// The beach groups' ball game with the whole body (#668, part P1 of #650): a pass is thrown with the turn and the step
// of #553 (a child's shorter) and caught, or missed, with both hands. And the contracts it brings: FM.bodyMoves
// (scene/body-moves.js), the figure's `body` and joints (scene/human.js), the throw plan's child option,
// FM.ball.retarget (scene/ball.js) and the groups' state (hands, move, caught).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;
const DT = 1 / 30;
const NOON = new Date("2027-01-14T18:00:00Z"); // 15:00 in Argentina
const CLEAR = { temperature: 25, precipitation: 0, windKmh: 10, storm: false };
const gap = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---- a real group that throws ---------------------------------------------------------------------------------------

// A beach with one group playing ball by hand, drawn every frame. want(group) picks the group (its people); seeds go
// up until one fits. Each member's figure keeps the options and the transform it was last drawn with (m.drawn).
function game(want, { waves = 0.5, beach = false, from = 1 } = {}) {
  for (let seed = from; seed < from + 200; seed++) {
    const FM = load(["estelita.js", "human.js", "ball.js", "families.js"], { random: seeded(seed + 5000), beach });
    const fam = FM.families.create({ random: seeded(seed), stayS: [600, 600] });
    const env = { period: "day", waves, light: 1, weather: CLEAR };
    const dog = { x: 60, y: 640, asleep: true, speed: 0, r: 0.42 };
    const g = fam.spawn(0, env, dog, { date: NOON, weather: CLEAR }, "ball", true);
    if (!g || g.mode !== "throw" || !want(g)) continue;
    const w = { FM, fam, env, dog, g, seed, t: 0, draws: 0, ctx: {} };
    const at = { x: 0, y: 0, s: 1 };
    const canvas = fakeContext({
      translate(x, y) { Object.assign(at, { x, y }); },
      scale(s) { at.s = s; },
    });
    for (const m of g.members) {
      const draw = m.human.draw;
      m.human.draw = (ctx, o) => {
        draw(ctx, o);
        m.drawn = { o, ...at };
      };
    }
    // One frame: the update, what `each` sees before anything is drawn, then the drawing.
    w.frame = (draw = true) => {
      w.t += FRAME;
      fam.update(DT, w.t, env, dog, { date: NOON, weather: CLEAR, busy: false, near: [], visitors: [], visiting: false, ...w.ctx });
      w.state = fam.state.groups.find((x) => x.id === g.id);
      if (draw) for (const [, paint] of fam.items(canvas, w.t, env, () => true)) paint();
      return w.state;
    };
    // Runs until done(state) is true.
    w.until = (what, done, frames = 6000) => {
      for (let i = 0; i < frames; i++) if (done(w.frame())) return w.state;
      return assert.fail(`seed ${seed}: never ${what} in ${frames} frames`);
    };
    return w;
  }
  return assert.fail("no group fits");
}

// Where the drawing put the two hands of m, in screen pixels: the tips of the hands it drew, from the canvas calls.
function drawnHands(m) {
  const { o, x, y, s } = m.drawn;
  const tips = [];
  const calls = recorder();
  m.human.draw(calls.ctx, o); // the same options again: the figure draws the same
  m.drawn = { o, x, y, s };
  for (const [name, a] of calls.list) if (name === "ellipse" && near(a[2], 0.036 * m.human.look.H) && near(a[3], 0.022 * m.human.look.H)) tips.push([x + (a[0] + Math.cos(a[4]) * 0.015 * m.human.look.H) * s, y + (a[1] + Math.sin(a[4]) * 0.015 * m.human.look.H) * s]);
  assert.equal(tips.length, 2, "both hands are drawn");
  return tips;
}
const near = (a, b) => Math.abs(a - b) < 1e-9;
const closest = (p, tips) => Math.min(...tips.map((q) => gap(p, q)));

// A canvas that records every call and every value set, in order.
function recorder() {
  const list = [];
  const ctx = new Proxy({}, {
    get: (_, key) => (key === "globalAlpha" ? 1 : (...a) => void list.push([key, a])),
    set: (_, key, v) => (list.push([key, [v]]), true),
  });
  return { ctx, list };
}

// ---- C1: the throw --------------------------------------------------------------------------------------------------

for (const who of ["an adult", "a child"]) {
  test(`C1: ${who} of a group throws with the turn and the step, and the ball leaves the drawn hand`, () => {
    const child = who === "a child";
    // Two throwers at least: whoever has the ball passes it, so in a while everyone throws.
    const w = game((g) => g.members.some((m) => m.child === child));
    const { FM, g } = w;
    let checked = 0;
    for (let i = 0; i < 12 && checked < 3; i++) {
      w.until("a throw", (s) => s.members.some((m) => m.move === "throw"));
      const id = w.state.members.find((m) => m.move === "throw").id;
      const m = g.members.find((x) => x.id === id);
      const samples = [];
      let released = null;
      let chosen = null;
      while (w.state.members.find((x) => x.id === id).move === "throw") {
        const { o } = m.drawn;
        const { shoulderYaw, feet } = m.human.legs(o);
        samples.push({ k: o.throwK, yaw: shoulderYaw, step: feet.find((f) => f.side === -1).f / m.human.look.H });
        chosen = o.throwPlan;
        const { ball } = w.state;
        const hands = w.state.members.find((x) => x.id === id).hands;
        const tips = drawnHands(m);
        for (const side of [1, -1]) assert.ok(closest(hands[side], tips) < 1e-6, "the state's hands are the drawn ones");
        if (!released && ball.state === "arc") {
          released = { frame: samples.length, off: closest([ball.x, ball.y], tips) };
          assert.ok(gap([ball.x, ball.y], hands[1]) <= FM.ball.TOUCH_PX, "it leaves the throwing hand");
        } else if (!released) assert.ok(gap([ball.x, ball.y], hands[1]) < 1e-6, "until then the ball is in the hand");
        w.frame();
      }
      if (m.child !== child) continue;
      checked++;
      const label = `seed ${w.seed}, throw ${i} of ${samples.length} frames`;
      assert.ok(released, `${label}: the ball left`);
      assert.ok(released.off <= FM.ball.TOUCH_PX, `${label}: ${released.off.toFixed(1)} px from the hand`);
      assert.ok(samples[0].k < 0.15 && samples.at(-1).k > 0.9, `${label}: the whole throw shows`);
      const before = samples.slice(0, released.frame);
      const after = samples.slice(released.frame);
      assert.ok(Math.max(...before.map((s) => s.yaw)) > 0.2, `${label}: the shoulders turn away first`);
      assert.ok(Math.min(...after.map((s) => s.yaw)) < -0.1, `${label}: then toward the one it goes to`);
      const steps = samples.map((s) => s.step);
      assert.ok(Math.max(...steps) - steps[0] > 0.1, `${label}: the front foot steps`);
      assert.ok(Math.abs(steps.at(-1) - steps[0]) < 0.03, `${label}: and comes back`);
      // A child's is shorter: 0.85 of a grown-up's, whose easy toss takes 1050 ms ±10% and a long throw 1600.
      const pace = chosen.durMs / ((chosen.style === "overarm" ? 1600 : 1050) * (child ? 0.85 : 1));
      assert.ok(pace > 0.89 && pace < 1.11, `${label}: ${chosen.durMs} ms`);
    }
    assert.ok(checked >= 3, `throws of ${who} seen: ${checked}`);
  });
}

test("C1: the thrower faces whom they pass to before winding up", () => {
  const w = game((g) => g.members.length > 2);
  let throws = 0;
  let was = null;
  for (let i = 0; i < 6000 && throws < 6; i++) {
    const s = w.frame();
    const m = s.members.find((x) => x.move === "throw");
    if (m && was !== m.id) {
      throws++;
      const to = w.g.members.find((x) => x.id === w.g.ball.to);
      const err = m.heading - Math.atan2(-(to.Z - m.Z), to.X - m.X);
      assert.ok(Math.abs(Math.atan2(Math.sin(err), Math.cos(err))) <= 0.5 + 1e-9, `winding up ${err.toFixed(2)} rad off`);
    }
    was = m ? m.id : null;
  }
  assert.equal(throws, 6);
});

test("C1: a wind-up cut short goes back down with the ball in the hand, never a snap", () => {
  for (const cut of ["a visit", "the group gathers"]) {
    const w = game(() => true);
    const { FM, g } = w;
    w.until("winding up", (s) => s.members.some((m) => m.move === "throw") && w.g.members.some((m) => m.drawn.o.throwK > 0.25));
    const m = g.members.find((x) => x.throw);
    let k = m.drawn.o.throwK;
    let hand = plain(m.hands[1]);
    if (cut === "a visit") {
      w.dog.y = m.y;
      w.ctx = { visiting: true, busy: true, visitors: [{ x: 1200, y: m.y }, { x: 20, y: m.y }] };
    } else g.stay = 0;
    for (let i = 0; k > 0; i++) {
      assert.ok(i < 60, `${cut}: it ends`);
      const from = m.x;
      const s = w.frame();
      const next = m.drawn.o.throwK || 0;
      assert.ok(next < k && k - next < 0.06, `${cut}: throwK ${k.toFixed(2)} → ${next.toFixed(2)}`);
      if (next > 0) assert.equal(s.ball.state, "held", `${cut}: the ball stays in the hand`);
      const now = s.members.find((x) => x.id === m.id).hands[1];
      assert.ok(gap(now, hand) - Math.abs(m.x - from) < 0.12 * m.Hm * FM.space.ppm(m.y) + 6, `${cut}: the hand moved ${gap(now, hand).toFixed(0)} px`);
      hand = now;
      k = next;
    }
    if (cut === "the group gathers") assert.equal(w.frame().ball, null, "then it goes in the bag");
  }
});

test("a child's throw plan takes 0.85 of the time, from the same three draws; without `child` it is the same plan", () => {
  const { throwPlan } = load(["estelita.js", "human.js"]).human;
  for (let seed = 1; seed <= 30; seed++) {
    for (const distM of [2, 5, 9]) {
      let draws = 0;
      const own = seeded(seed);
      const counted = () => (draws++, own());
      const child = plain(throwPlan(counted, { distM, child: true }));
      assert.equal(draws, 3);
      const plan = plain(throwPlan(seeded(seed), { distM }));
      assert.deepEqual(plain(throwPlan(seeded(seed), { distM, child: false })), plan);
      assert.ok(Math.abs(child.durMs - 0.85 * plan.durMs) <= 1, `${child.durMs} of ${plan.durMs} ms`);
      assert.deepEqual({ ...child, durMs: 0 }, { ...plan, durMs: 0 }, "the rest is the same");
    }
  }
  assert.deepEqual(plain(throwPlan(seeded(4), { distM: 3 })).durMs, 1015, "today's own plan");
});

// ---- the figure's body and joints -----------------------------------------------------------------------------------

function figure(FM, seed = 3) {
  return FM.human.create(FM.human.randomLook(seeded(seed), false, false, { beach: seed % 2 === 0 }));
}

// Every kind of figure the scene draws, as canvas calls. The digest below was recorded from the code before #668.
function digest(extra = {}) {
  const FM = load(["estelita.js", "human.js"], { random: seeded(77) });
  const plans = [2, 9].map((distM) => FM.human.throwPlan(seeded(distM), { distM }));
  const gesture = FM.human.greeting(seeded(5), 1);
  const poses = [
    {}, { ball: true, throwK: 0 }, { crouch: 0.5 }, { crouch: 1, pet: 0.4, reach: [20, 4, 12] }, { crouch: 1, pick: [18, 2, 2], pickK: 0.7, ball: true },
    { wave: 1, waveT: 1.3 }, { wave: 0.6, gesture, time: 1.9 }, { clap: 1, time: 2 }, { holdOut: true }, { prop: "mate", time: 3 }, { prop: "chair" },
    { prop: "chair", sit: 1, time: 4 }, { sit: 0.5, time: 5 }, { crouch: 1, offer: 1 }, { prop: "flashlight", light: 0.4 }, { lookTurn: 0.5 },
    ...[0.1, 0.3, 0.45, 0.55, 0.7, 0.9].flatMap((throwK) => plans.map((throwPlan) => ({ ball: true, throwK, throwPlan }))),
  ];
  const hash = crypto.createHash("sha256");
  for (let seed = 1; seed <= 4; seed++) {
    for (const [speed, style] of [[0, "walk"], [60, "walk"], [220, "jog"]]) {
      const man = figure(FM, seed);
      for (let i = 0; i < 20; i++) man.step(DT, speed, style, 0);
      for (const pose of poses) {
        for (const heading of [0, 0.9, Math.PI, -1.2]) {
          const { ctx, list } = recorder();
          man.draw(ctx, { heading, light: 1, ...pose, ...extra });
          for (const [name, a] of list) hash.update(`${String(name)}(${a.map((v) => (typeof v === "number" ? (Math.round(v * 1e4) / 1e4 + 0).toString() : String(v))).join(",")})\n`);
        }
      }
    }
  }
  return hash.digest("hex");
}
const BEFORE = "8a3faad85e76cc07b49c9b32de96eb413fd5e65afd98668610f4a909d7dfcfd7";

test("without `body` every figure is drawn exactly as before it (#668), and so with a body of amount 0", () => {
  assert.equal(digest(), BEFORE);
  assert.equal(digest({ body: { amount: 0, hands: { 1: [0.3, 0, 0.9] }, lean: 1, lie: 1 } }), BEFORE);
});

test("`body` moves the joints it names, and only over what the figure does; `joints` are the ones drawn", () => {
  const FM = load(["estelita.js", "human.js"], { random: seeded(9) });
  const man = figure(FM, 4);
  assert.equal(typeof man.joints, "function", "the figure's joints");
  const { H } = man.look;
  const j = (body, o = {}) => plain(man.joints({ heading: 0.3, ...o, ...(body && { body }) }));
  const own = j(null);
  const at = (p, q, what) => assert.ok(gap(p, q) < 1e-6 * H, `${what}: ${p.map((v) => (v / H).toFixed(3))}, not ${q.map((v) => (v / H).toFixed(3))}`);
  const h = (p) => p.map((v) => v * H);

  // The hands and the soles, where it says; the rest stays.
  const hands = { 1: [0.2, 0.05, 0.7], "-1": [0.22, -0.02, 0.6] };
  const caught = j({ hands });
  for (const side of [1, -1]) at(caught.hands[side], h(hands[side]), `hand ${side}`);
  at(caught.head, own.head, "the head stays");
  at(caught.ankles[1], own.ankles[1], "the feet stay");
  const turnedHands = j({ hands, shoulderYaw: 0.5, lean: 0.1, knees: 0.05 });
  for (const side of [1, -1]) at(turnedHands.hands[side], h(hands[side]), `hand ${side}, turned and leaning`);
  const feet = j({ feet: { 1: [0.12, 0.08, 0.1], "-1": [0, -0.05, 0] } });
  at(feet.ankles[1], h([0.12, 0.08, 0.145]), "a foot up: its ankle 0.045 over the sole");
  at(feet.ankles[-1], h([0, -0.05, 0.045]), "the other on the sand");
  for (const [name, x] of [["leg", feet], ["leg squatting", j({ knees: 0.15 })]]) {
    for (const side of [1, -1]) {
      assert.ok(Math.abs(gap(x.hips[side], x.knees[side]) / H - 0.225) < 0.01, `${name}: the thigh keeps its length`);
      assert.ok(Math.abs(gap(x.knees[side], x.ankles[side]) / H - 0.235) < 0.01, `${name}: and the shin`);
    }
  }
  // The trunk.
  assert.ok(Math.abs(own.hips[1][2] - j({ knees: 0.1 }).hips[1][2] - 0.1 * H) < 1e-6, "knees: the hips go down by it");
  const shift = j({ shift: [0.03, 0.04] });
  for (const part of ["hips", "shoulders"]) at(shift[part][1], own[part][1].map((v, i) => v + [0.03, 0.04, 0][i] * H - (i === 2 ? own[part][1][2] - shift[part][1][2] : 0)), `shift: the ${part}`);
  at(shift.ankles[1], own.ankles[1], "shift: the feet stay");
  assert.ok(j({ lean: 0.3 }).neck[0] - own.neck[0] > 0.05 * H, "lean: the neck forward");
  assert.ok(own.shoulders[1][0] - j({ shoulderYaw: 0.5 }).shoulders[1][0] > 0.03 * H, "shoulderYaw: the shoulder back");
  assert.ok(j({ pelvisYaw: 0.5 }).hips[1][0] - own.hips[1][0] > 0.01 * H, "pelvisYaw: the hip turns");
  assert.ok(Math.abs(own.head[2] - j({ head: { dip: 0.03 } }).head[2] - 0.03 * H) < 1e-6, "head.dip: it nods");
  const calls = (o) => {
    const { ctx, list } = recorder();
    man.draw(ctx, { heading: 0.3, ...o });
    return JSON.stringify(list);
  };
  assert.equal(calls({ body: { head: { turn: 0.6 } } }), calls({ lookTurn: 0.6 }), "head.turn: it looks aside");
  // Lying on their back: everything near the ground, the head behind the hips and the feet ahead.
  const lying = j({ lie: 1 });
  assert.ok(lying.head[0] < lying.hips[1][0] - 0.3 * H && lying.ankles[1][0] > lying.hips[1][0] + 0.3 * H, "lie: along the ground");
  for (const p of [lying.head, lying.neck, lying.hips[1], lying.ankles[1]]) assert.ok(Math.abs(p[2]) < 0.12 * H, "lie: near it");
  at(j({ lie: 0.6, hands: { 1: [-0.3, 0.1, 0.4] } }).hands[1], h([-0.3, 0.1, 0.4]), "a hand's point is over the ground, lying too");

  // How much of it shows, and what is not a number.
  const half = j({ amount: 0.5, hands });
  assert.ok(gap(half.hands[1], own.hands[1].map((v, i) => (v + hands[1][i] * H) / 2)) < 2e-3 * H, "amount 0.5: halfway");
  assert.deepEqual(j({ hands: { 1: [NaN, 0, 1] }, lean: Infinity, feet: { 1: [0] }, lie: NaN, knees: undefined }), own, "what is not a number changes nothing");
  // The throw goes on top: a body's hands do not hold the swing back.
  const throwPlan = FM.human.throwPlan(seeded(2), { distM: 2 });
  const swing = { throwPlan, throwK: throwPlan.release };
  at(j({ hands }, swing).hands[1], j(null, swing).hands[1], "the throwing hand is the throw's");

  // Drawn where the joints say: every limb's joint is the end of a drawn bone, the head the centre of its ellipse.
  for (const o of [{}, { body: { hands, shift: [0.02, 0.03], knees: 0.05, shoulderYaw: 0.3 } }, { crouch: 0.6 }, swing, { body: { lie: 0.7 } }, { body: { feet: { 1: [0.2, 0.1, 0.1] } } }]) {
    const { ctx, list } = recorder();
    const pose = { heading: 0.9, ...o };
    man.draw(ctx, pose);
    const J = plain(man.joints(pose));
    const centres = list.filter(([n]) => n === "arc" || n === "ellipse").map(([, a]) => [a[0], a[1]]);
    const shown = { hips: J.hips, shoulders: J.shoulders, elbows: J.elbows, hands: J.hands, knees: J.knees, ankles: J.ankles, toes: J.toes };
    const points = Object.entries(shown).flatMap(([name, p]) => [1, -1].map((side) => [`${name} ${side}`, p[side]]));
    if (!(o.body && o.body.lie)) points.push(["head", J.head]);
    for (const [name, p] of points) {
      const [x, y] = FM.human.project(...p, pose.heading);
      assert.ok(Math.min(...centres.map((c) => gap(c, [x, y]))) < 1e-6 * H, `${JSON.stringify(o)}: the ${name} is not drawn at its joint`);
    }
    // And both hand tips, the point the ball goes by, without drawing.
    man.draw(ctx, pose);
    assert.ok(gap(man.hand, man.handPoints(pose)[1]) < 1e-9, "handPoints: the drawn hand");
  }
});

test("the ball in the hand is drawn at the size it flies at, centred on the hand, when the groups ask for it", () => {
  const FM = load(["estelita.js", "human.js"], { random: seeded(9) });
  const man = figure(FM);
  const { ctx, list } = recorder();
  man.draw(ctx, { heading: 0, ball: true, ballR: 1.7 });
  const i = list.findIndex(([n, a]) => n === "fillStyle" && a[0] === "#d4e157"); // the tennis ball
  const [, [x, y, r]] = list.slice(i).find(([n]) => n === "arc");
  assert.deepEqual([x, y, r], [...man.hand, 1.7]);
});
