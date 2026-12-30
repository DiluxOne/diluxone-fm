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

// ---- C2: the catch and the miss --------------------------------------------------------------------------------------

// The flight of the next pass that goes as asked (a miss or not, to a child or not), frame by frame: where the ball and
// the receiver's hands are on screen, and the hands as shares of the height from the ground under them.
function flight(w, { miss = false, child = null } = {}, each = () => {}) {
  const { g } = w;
  for (let passes = 0; passes < 60; passes++) {
    w.until("a pass", (s) => s.ball && s.ball.state === "arc" && g.ball.kind === "throw");
    const { ball } = g;
    const to = g.members.find((m) => m.id === ball.to);
    const caught = w.state.caught;
    const wanted = Boolean(ball.miss) === miss && (child === null || to.child === child);
    const frames = [];
    let last = ball;
    while (w.state.ball.state === "arc") {
      const me = w.state.members.find((m) => m.id === to.id);
      if (wanted) {
        last = g.ball;
        assert.equal(typeof to.human.joints, "function", "the figure's joints");
        const { hands } = plain(to.human.joints(to.drawn.o));
        const H = to.human.look.H;
        frames.push({ t: w.t, ball: [w.state.ball.x, w.state.ball.y], tips: drawnHands(to), move: me.move, wrists: [1, -1].map((side) => hands[side].map((v) => v / H)) });
        each(to, frames.length);
      }
      w.frame();
    }
    if (wanted) return { to, frames, last, caught, label: `seed ${w.seed}, pass ${passes}` };
  }
  return assert.fail(`seed ${w.seed}: no such pass`);
}
const risen = ([f, l, h]) => f > 0.08 && Math.abs(l) < 0.1 && h > 0.52; // in front of the chest: hanging, a wrist is at 0.03, 0.12, 0.48

// The pass was caught as it says: both hands up before it arrives, the ball at a drawn hand, and the state tells.
function checkCatch(w, { to, frames, last, label }) {
  const { TOUCH_PX } = w.FM.ball;
  assert.deepEqual([...new Set(frames.map((f) => f.move))], ["catch"], `${label}: the move of whoever it goes to`);
  assert.ok(!frames[0].wrists.some(risen), `${label}: the hands start down`);
  for (const f of frames.slice(-3)) assert.ok(f.wrists.every(risen), `${label}: both hands are up before it arrives: ${JSON.stringify(f.wrists)}`);
  // It arrived: this frame's ball, and the end the flying ball was going to, both at a drawn hand.
  const { ball, caught } = w.state;
  const tips = drawnHands(to);
  assert.deepEqual([ball.state, ball.by], ["held", to.id], label);
  assert.ok(closest([ball.x, ball.y], tips) <= TOUCH_PX, `${label}: the ball in the drawn hand`);
  const end = w.FM.ball.pose(last, { t: last.since + last.dur });
  assert.ok(closest([end.x, end.y], tips) <= TOUCH_PX, `${label}: it flew to ${closest([end.x, end.y], tips).toFixed(1)} px from the hand`);
  assert.deepEqual(plain(caught), { by: to.id, at: w.t }, `${label}: the last good catch`);
  // No jump on the way: every frame of the arc is about as long as the one before it (the last one may be cut short).
  const steps = [...frames.map((f) => f.ball), [ball.x, ball.y]].map((p, i, all) => (i ? gap(p, all[i - 1]) : 0)).slice(1);
  steps.forEach((d, i) => i && assert.ok((i === steps.length - 1 ? d - steps[i - 1] : Math.abs(d - steps[i - 1])) < 9, `${label}: the ball went ${steps[i - 1].toFixed(1)} and then ${d.toFixed(1)} px`));
}

for (const who of ["an adult", "a child"]) {
  test(`C2: ${who} catches a pass with both hands, up in front of the chest before it arrives`, () => {
    const child = who === "a child";
    const w = game((g) => g.members.some((m) => m.child === child));
    for (let i = 0; i < 4; i++) {
      const f = flight(w, { child });
      checkCatch(w, f);
      // Then they take it in, and the arms go back down, the ball in the hand and never a jump.
      const { to } = f;
      let hand = to.hands[1];
      for (let j = 0; j < 45; j++) {
        w.frame();
        if (to.throw) break;
        assert.ok(gap(to.hands[1], hand) < 0.12 * to.Hm * w.FM.space.ppm(to.y), "the hand never jumps");
        hand = to.hands[1];
        assert.ok(gap([w.state.ball.x, w.state.ball.y], hand) < 1e-6, "the ball stays in it");
      }
      const { hands } = plain(to.human.joints(to.drawn.o));
      assert.ok(!risen(hands[1].map((v) => v / to.human.look.H)), "the arms went back down");
      assert.equal(w.state.members.find((m) => m.id === to.id).move, null);
    }
  });
}

test("C2: the ball meets the hands of someone who shifts while it flies, and of someone on the dune", () => {
  const w = game((g) => g.members.length === 2);
  const { g } = w;
  for (let i = 0; i < 3; i++) {
    const f = flight(w, {}, (to, frame) => {
      if (frame === 3) g.spots = g.spots.map((p, j) => (g.members[j] === to ? { X: p.X + 0.5, Z: p.Z - 0.2 } : p));
    });
    checkCatch(w, f);
  }
  // The real beach: at the dune's foot the sand, and everyone on it, is higher on screen.
  const d = game((x) => x.members.length === 2, { beach: true });
  d.until("a ball", (s) => s.ball);
  const [X, Z] = [d.FM.beach.DUNE.X - 1, d.FM.beach.DUNE.Z + 3.5];
  d.g.spots = [{ X, Z }, { X: X + 2.4, Z }];
  for (let i = 0; i < 300; i++) d.frame();
  for (const m of d.g.members) assert.ok(d.FM.beach.liftAt(m.x, m.y) > 4, `on the dune: ${d.FM.beach.liftAt(m.x, m.y).toFixed(1)} px up`);
  for (let i = 0; i < 3; i++) checkCatch(d, flight(d));
});

test("C2: frames that take long still find both hands up when the ball arrives", () => {
  const w = game((g) => g.members.length === 2);
  const { fam, env, dog } = w;
  let caught = 0;
  // Two frames a second: the scene moves the beach 0.1 s in each (scene/main.js), and its clock half a second.
  for (let i = 0; i < 1200 && caught < 5; i++) {
    w.t += 500;
    fam.update(0.1, w.t, env, dog, { date: NOON, weather: CLEAR });
    const s = fam.state.groups[0];
    if (!s.caught || s.caught.at !== w.t) continue;
    caught++;
    const m = s.members.find((x) => x.id === s.caught.by);
    for (const side of [1, -1]) assert.ok((m.y - m.hands[side][1]) / (m.Hm * w.FM.space.ppm(m.y)) > 0.55, `seed ${w.seed}: hand ${side} is up`);
  }
  assert.equal(caught, 5);
});

test("C2: on a miss both hands rise too, and the ball goes by without touching them", () => {
  let checked = 0;
  for (let from = 1; checked < 12; from++) {
    const w = game((g) => g.members.filter((m) => !m.child).length > 1 && !g.members.some((m) => m.child), { from });
    from = w.seed;
    const players = w.g.members.length;
    for (let i = 0; i < 2; i++) {
      const { to, frames, caught, label } = flight(w, { miss: true });
      checked++;
      const where = `${label}, ${players} players`;
      assert.deepEqual([...new Set(frames.map((f) => f.move))].filter(Boolean), ["miss"], where);
      const up = frames.filter((f) => f.wrists.every(risen));
      assert.ok(up.length >= 5, `${where}: both hands up in ${up.length} frames`);
      const nearest = frames.reduce((a, f) => (closest(f.ball, f.tips) < closest(a.ball, a.tips) ? f : a));
      assert.ok(up.includes(nearest) || closest(nearest.ball, nearest.tips) > 40, `${where}: they are up as it goes by`);
      const m = closest(nearest.ball, nearest.tips) / w.FM.space.ppm(to.y);
      assert.ok(closest(nearest.ball, nearest.tips) > w.FM.ball.TOUCH_PX && m > 0.25, `${where}: it goes by ${m.toFixed(2)} m from a hand`);
      assert.deepEqual(plain(w.state.caught), plain(caught), `${where}: not a catch`);
      assert.deepEqual([w.g.ball.state, w.g.ball.chaser], ["rolling", to.id], `${where}: they run for it`);
    }
  }
});

// ---- the contracts ---------------------------------------------------------------------------------------------------

test("FM.bodyMoves.create: a seeded body that eases from move to move, under 0.12 H a frame", () => {
  const { bodyMoves } = load(["estelita.js", "human.js", "body-moves.js"]);
  assert.ok(bodyMoves, "FM.bodyMoves");
  assert.deepEqual([...bodyMoves.MOVES], ["rest", "throw", "catch", "miss"]);
  const script = [["catch", 0.6], ["rest", 1], ["miss", 0.7, { f: 0.2, l: 0, h: 0.7 }], ["catch", 0.2], ["throw", 1], ["miss", 0.9, { f: 0.2, l: 0, h: 0.9 }], ["nonsense", 0.8]];
  const run = (seed, child = false, bad = false) => {
    const mover = bodyMoves.create({ seed, child });
    const out = [];
    let t = 0;
    for (const [move, seconds, at = null] of script) {
      for (let i = 0; i < seconds * 30; i++) {
        t += FRAME;
        out.push(plain(mover.step(DT, { move, k: i / (seconds * 30), t, at: bad && at ? { ...at, h: NaN } : at })));
      }
      assert.equal(mover.move, bodyMoves.MOVES.includes(move) ? move : "rest");
    }
    assert.deepEqual(plain(mover.body), out.at(-1), "body: the last one");
    return out;
  };
  for (const child of [false, true]) {
    const a = run(5, child);
    assert.deepEqual(run(5, child), a, "the same seed, the same bodies");
    assert.notDeepEqual(run(6, child), a, "another one is a little different");
    a.slice(1).forEach((b, i) => {
      for (const side of [1, -1]) assert.ok(gap(b.hands[side], a[i].hands[side]) < 0.12, `frame ${i}: a hand went ${gap(b.hands[side], a[i].hands[side]).toFixed(3)} H`);
      for (const key of ["lean", "knees"]) assert.ok(Math.abs(b[key] - a[i][key]) < 0.12);
    });
    assert.ok(a[17].hands[1][2] > 0.55 && a[17].amount === 1, "a catch raises the hands");
    const end = a.at(-1);
    for (const side of [1, -1]) assert.ok(gap(end.hands[side], bodyMoves.STAND[side]) < 0.02, "an unknown move ends standing");
    assert.equal(end.amount, 0, "and leaves the figure's own pose");
    for (const b of run(5, child, true)) assert.ok([...b.hands[1], ...b.hands[-1], b.lean, b.knees, b.amount].every(Number.isFinite), "a point that is not a number is ignored");
  }
  // A miss goes to the point it is given, in front of the chest or over it; with none, to where a catch does.
  const high = (at) => plain(bodyMoves.goal("miss", { k: bodyMoves.CONTACT, at }).hands[1]);
  assert.ok(gap(high({ f: 0.15, l: 0, h: 0.8 }), [0.15, 0.065, 0.8]) < 1e-9);
  assert.ok(gap(high({ f: 3, l: 0, h: -3 }), [bodyMoves.MISS_F[1], 0.065, bodyMoves.MISS_H[0]]) < 1e-9, "as far as the arms go");
  for (const at of [null, { f: NaN, l: 0, h: 1 }, { h: 1 }]) assert.ok(gap(high(at), [bodyMoves.FRONT.f, 0.065, bodyMoves.FRONT.h]) < 1e-9);
  assert.deepEqual(plain(bodyMoves.goal("catch", { k: NaN })), plain(bodyMoves.goal("rest")), "no k: not begun");
  const still = bodyMoves.create({ seed: 1 });
  assert.deepEqual(plain(still.step(NaN)), plain(still.body), "no time, no move");
});

test("FM.ball.retarget: a ball under way goes on from where it is and arrives at its new end", () => {
  const FM = load(["estelita.js", "human.js", "ball.js"]);
  const { ball: B } = FM;
  assert.equal(typeof B.retarget, "function", "FM.ball.retarget");
  const from = { X: -2, Z: 9, h: 1.1 };
  const toss = B.toss(from, { X: 1, Z: 9.3, h: 1 }, 1000, 7, { apex: 1.1 });
  const roll = B.roll(from, { X: 1, Z: 9.3 }, 1000, 7, 3);
  const end = { X: 1.4, Z: 8.8, h: 0.6 };
  const at = (b, t) => { const q = B.pose(b, { t }); return [q.x, q.y, q.sx, q.sy]; };
  for (const [name, ball, there] of [["toss", toss, end], ["roll", roll, { X: end.X, Z: end.Z }]]) {
    for (const k of [0, 0.3, 0.8, 0.98]) {
      const t = ball.since + k * ball.dur;
      const moved = B.retarget(ball, there, t);
      assert.ok(gap(at(moved, t), at(ball, t)) < 1e-6, `${name} at ${k}: no jump`);
      assert.deepEqual([moved.since, moved.dur, moved.by, moved.state, moved.apex], [ball.since, ball.dur, ball.by, ball.state, ball.apex], `${name}: the same flight`);
      const aim = name === "toss" ? B.toss(from, end, 0, 7) : B.roll(from, there, 0, 7, 3);
      assert.ok(gap(at(moved, ball.since + ball.dur), at(aim, aim.dur)) < 1e-6, `${name} at ${k}: it arrives`);
    }
    for (const bad of [null, {}, { ...end, X: NaN }, { ...end, Z: Infinity }, ...(name === "toss" ? [{ X: 1, Z: 9 }] : [])]) assert.equal(B.retarget(ball, bad, 1200), ball, `${name}: ${JSON.stringify(bad)} changes nothing`);
    assert.equal(B.retarget(ball, there, ball.since + ball.dur), ball, `${name}: arrived, it stays`);
  }
  const ground = { ...toss, state: "ground" };
  assert.equal(B.retarget(ground, end, 1200), ground, "a ball that rests stays");
  // One thrown by a visitor or the friend's owner has no height at its end: on the sand.
  const { h1, ...thrown } = toss;
  assert.ok(h1 > 0 && gap(at(B.retarget(thrown, end, 1300), 1300), at(thrown, 1300)) < 1e-6);
});

test("the groups' state tells both hands, the move and the last catch as plain data, with nothing drawn", () => {
  const w = game(() => true);
  const moves = new Set();
  let caught = null;
  for (let i = 0; i < 1500; i++) {
    const s = w.frame(false);
    assert.deepEqual(plain(s), JSON.parse(JSON.stringify(s)));
    for (const m of s.members) {
      moves.add(m.move);
      assert.ok(m.move === null || w.FM.bodyMoves.MOVES.includes(m.move), `move ${m.move}`);
      for (const side of [1, -1]) assert.ok(m.hands[side].length === 2 && m.hands[side].every(Number.isFinite), "hands on screen");
      assert.deepEqual(m.hand, m.hands[1], "hand is the ball's");
      assert.ok(gap(m.hand, [m.x, m.y]) < m.Hm * w.FM.space.ppm(m.y) * 1.2, "near them");
    }
    if (s.caught) caught = s.caught;
  }
  assert.deepEqual([moves.has("throw"), moves.has("catch"), moves.has(null)], [true, true, true], [...moves].join(", "));
  assert.ok(caught && w.g.members.some((m) => m.id === caught.by) && caught.at > 0 && caught.at <= w.t);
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
