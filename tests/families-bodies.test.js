// The beach groups with the whole body (#650). Their ball game (#668, P1): a pass is thrown with the turn and the step
// of #553 (a child's shorter) and caught, or missed, with both hands. It is kicked with a swing of the leg and stopped
// with the foot (#669, P2). And the contracts it brings: FM.bodyMoves
// (scene/body-moves.js), the figure's `body` and joints (scene/human.js), the throw plan's child option,
// FM.ball.retarget (scene/ball.js) and the groups' state (hands, move, caught). The castle and the sea (#670, P3): the
// hands dig, pat and push the water, go up in a jump, and whoever floats lies on their back at the surface.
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
// Waiting, resting and the small gestures of whoever has nothing to do (#671), and the move of someone who has: null while
// they only wait.
const GESTURES = ["hair", "shade", "arm", "hips", "rub"];
const WAITING = ["rest", "ready", ...GESTURES];
const doing = (me) => (WAITING.includes(me.move) ? null : me.move);

// ---- a real group ---------------------------------------------------------------------------------------------------

// A beach with one group, by default one that throws the ball by hand (mode "kick": with the foot), drawn every frame.
// want(group) picks the group (its people); seeds go up until one fits. Each member's figure keeps the options and the
// transform it was last drawn with (m.drawn). w.draws counts what the group drew from the beach's random stream. before:
// this many groups came and went, so everyone's number, and with it their own way of doing things, is another one.
function game(want, { waves = 0.5, beach = false, from = 1, mode = "throw", activity = "ball", before = 0 } = {}) {
  for (let seed = from; seed < from + 200; seed++) {
    const FM = load(["estelita.js", "human.js", "ball.js", "families.js"], { random: seeded(seed + 5000), beach });
    const w = { FM, t: 0, draws: 0, ctx: {}, seed };
    const own = seeded(seed);
    const fam = FM.families.create({ random: () => (w.draws++, own()), stayS: [600, 600] });
    const env = { period: "day", waves, light: 1, weather: CLEAR };
    const dog = { x: 60, y: 640, asleep: true, speed: 0, r: 0.42 };
    for (let i = 0; i < before; i++) {
      fam.spawn(0, env, dog, { date: NOON, weather: CLEAR }, activity, true);
      fam.clear();
    }
    const g = fam.spawn(0, env, dog, { date: NOON, weather: CLEAR }, activity, true);
    if (!g || (activity === "ball" && g.mode !== mode) || !want(g)) continue;
    Object.assign(w, { fam, env, dog, g });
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
    w.canvas = canvas;
    // One frame: the update, what `each` sees before anything is drawn, then the drawing.
    w.paint = () => {
      for (const [, paint] of fam.items(canvas, w.t, env, () => true)) paint();
    };
    w.frame = (draw = true) => {
      w.t += FRAME;
      fam.update(DT, w.t, env, dog, { date: NOON, weather: CLEAR, busy: false, near: [], visitors: [], visiting: false, ...w.ctx });
      w.state = fam.state.groups.find((x) => x.id === g.id);
      if (draw) w.paint();
      return w.state;
    };
    // Runs until done(state) is true; draw false: only that last frame is drawn, when what comes before does not matter.
    w.until = (what, done, frames = 6000, draw = true) => {
      for (let i = 0; i < frames; i++) {
        if (!done(w.frame(draw))) continue;
        if (!draw) w.paint();
        return w.state;
      }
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
        frames.push({ t: w.t, ball: [w.state.ball.x, w.state.ball.y], tips: drawnHands(to), move: doing(me), wrists: [1, -1].map((side) => hands[side].map((v) => v / H)) });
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
      assert.equal(doing(w.state.members.find((m) => m.id === to.id)), null);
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

// ---- C3: the kick and the stop ---------------------------------------------------------------------------------------

const stateOf = (w, m) => w.state.members.find((x) => x.id === m.id);
// The joints m was last drawn with, in shares of the height, and the tip of the kicking foot on screen.
const drawnJoints = (m) => {
  const j = plain(m.human.joints(m.drawn.o));
  return Object.fromEntries(Object.entries(j).map(([name, p]) => [name, Array.isArray(p) ? p.map((v) => v / m.human.look.H) : { 1: p[1].map((v) => v / m.human.look.H), "-1": p[-1].map((v) => v / m.human.look.H) }]));
};
function onScreen(w, m, p) {
  const { o, x, y, s } = m.drawn;
  const [px, py] = w.FM.human.project(...p.map((v) => v * m.human.look.H), o.heading);
  return [x + px * s, y + py * s];
}
const feetApart = (a, b) => gap(a, b).toFixed(3);

// The next whole kick (a frame a sample) from the frame its swing starts to the one it ends.
function kick(w) {
  w.until("a kick", (s) => s.members.some((m) => m.move === "kick"));
  const m = w.g.members.find((x) => stateOf(w, x).move === "kick");
  const samples = [];
  while (stateOf(w, m).move === "kick") {
    const j = drawnJoints(m);
    samples.push({ t: w.t, foot: j.ankles[1], other: j.ankles[-1], hands: j.hands, toe: onScreen(w, m, j.toes[1]), at: [m.X, m.Z], heading: m.heading, ball: plain(w.state.ball), to: w.g.ball && w.g.ball.to, miss: w.g.ball && w.g.ball.miss });
    w.frame();
  }
  return { m, samples };
}

for (const who of ["an adult", "a child"]) {
  test(`C3: ${who} kicks the ball with a swing of the leg, back and then through it, the other foot planted`, () => {
    const child = who === "a child";
    const w = game((g) => g.members.some((m) => m.child === child), { mode: "kick" });
    let checked = 0;
    for (let i = 0; i < 24 && checked < 3; i++) {
      const { m, samples } = kick(w);
      if (m.child !== child) continue;
      checked++;
      const label = `seed ${w.seed}, kick ${i} of ${samples.length} frames`;
      const hit = samples.findIndex((s) => s.ball.state === "rolling");
      assert.ok(hit > 5, `${label}: the ball rolls after the swing starts`);
      const { ball, toe } = samples[hit];
      for (const s of samples.slice(0, hit)) {
        assert.deepEqual([s.ball.state, s.ball.by], ["foot", m.id], `${label}: until then the ball is at their foot`);
        assert.ok(gap([s.ball.x, s.ball.y], [ball.x, ball.y]) < 1.5, `${label}: and does not move`);
      }
      assert.ok(gap(toe, [ball.x, ball.y]) <= ball.r + w.FM.ball.TOUCH_PX, `${label}: the ball starts ${gap(toe, [ball.x, ball.y]).toFixed(1)} px from the toe`);
      // Back, then forward through where the ball was.
      const f = samples.map((s) => s.foot[0]);
      const back = f.indexOf(Math.min(...f));
      const through = f.indexOf(Math.max(...f));
      assert.ok(f[back] < f[0] - 0.12 && back < hit, `${label}: the foot goes back ${f[back].toFixed(2)}`);
      assert.ok(f[through] > f[hit] + 0.15 && through > hit, `${label}: and through the ball ${f[through].toFixed(2)}`);
      for (let j = back + 1; j <= through; j++) assert.ok(f[j] >= f[j - 1], `${label}: forward all the way`);
      assert.ok(samples[back].foot[2] > 0.08 && samples[through].foot[2] > 0.08, `${label}: it rises at both ends`);
      assert.ok(gap(samples.at(-1).foot, samples[0].foot) < 0.06, `${label}: and comes back`);
      // The other foot is planted, and so are they.
      for (const s of samples) {
        assert.ok(gap(s.other, samples[0].other) < 0.02, `${label}: the other foot moved ${feetApart(s.other, samples[0].other)} H`);
        assert.ok(gap(s.at, samples[0].at) < 1e-6 && Math.abs(s.heading - samples[0].heading) <= 0.05 + 1e-9, `${label}: they stand where they were`);
      }
      // The arms balance: opposite ways, out to the sides.
      const [b, th] = [samples[back].hands, samples[through].hands];
      assert.ok(b[-1][0] < th[-1][0] - 0.1 && b[1][0] > th[1][0] + 0.1, `${label}: the arms swing opposite ways`);
      assert.ok(b[-1][1] < -0.15, `${label}: the arm of the planted side goes out`);
    }
    assert.ok(checked >= 3, `kicks of ${who} seen: ${checked}`);
  });
}

test("C3: the receiver stops a kick with the foot, out before the ball arrives and on it as it does", () => {
  for (const child of [false, true]) {
    const w = game((g) => g.members.some((m) => m.child === child), { mode: "kick" });
    let checked = 0;
    for (let i = 0; i < 40 && checked < 3; i++) {
      w.until("a kick on its way", (s) => s.ball && s.ball.state === "rolling" && !w.g.ball.chaser);
      const to = w.g.members.find((m) => m.id === w.g.ball.to);
      const [since, dur] = [w.g.ball.since, w.g.ball.dur];
      const label = `seed ${w.seed}, kick ${i}`;
      const frames = [];
      const see = () => frames.push({ t: w.t, move: doing(stateOf(w, to)), ball: plain(w.state.ball), foot: drawnJoints(to).ankles[1], other: drawnJoints(to).ankles[-1] });
      while (w.state.ball.state === "rolling") {
        // Someone who turns a little while it rolls: it still comes to their foot.
        if (frames.length === 6) to.heading += 0.3;
        see();
        w.frame();
      }
      see();
      const got = frames.length - 1;
      for (let j = 0; j < 12; j++) {
        w.frame();
        see();
      }
      if (to.child !== child) continue;
      checked++;
      const start = frames.findIndex((f) => f.move === "stop");
      assert.ok(start > 0 && start < got, `${label}: the foot starts out before it arrives`);
      const lead = since + dur - frames[start].t;
      assert.ok(lead > 380 && lead <= 460, `${label}: ${lead.toFixed(0)} ms before`);
      assert.deepEqual(frames.slice(0, start).map((f) => f.move).filter(Boolean), [], `${label}: nothing before that`);
      assert.deepEqual([frames[got].ball.state, frames[got].ball.by, frames[got].move], ["foot", to.id, "stop"], `${label}: it is at their foot`);
      assert.equal(frames.at(-1).move, null, `${label}: and the move ends`);
      assert.ok(gap(frames.at(-1).foot, frames[0].foot) < 0.02, `${label}: the foot is back`);
      const up = Math.max(...frames.slice(start, got).map((f) => f.foot[2]));
      assert.ok(up > frames[0].foot[2] + 0.08, `${label}: the foot goes up to it`);
      // On top of the ball as it arrives: the sole over it, a ball's height off the sand.
      const { foot } = frames[got];
      const [ball, r] = [to.footM / to.Hm, w.FM.ball.R_M / to.Hm];
      assert.ok(foot[0] < ball && foot[0] + 0.115 > ball + r, `${label}: the sole is over the ball`);
      assert.ok(foot[2] - 0.045 > r && foot[2] - 0.045 < 3 * r, `${label}: resting on it, ${(foot[2] - 0.045).toFixed(3)} H up`);
      for (const f of frames) assert.ok(gap(f.other, frames[0].other) < 0.02, `${label}: on the other foot`);
      frames.slice(1).forEach((f, j) => {
        const steps = [j, j + 1].map((n) => gap([frames[n].ball.x, frames[n].ball.y], n ? [frames[n - 1].ball.x, frames[n - 1].ball.y] : [frames[0].ball.x, frames[0].ball.y]));
        if (j > 0) assert.ok(steps[1] - steps[0] < 9, `${label}: the ball jumped from ${steps[0].toFixed(1)} to ${steps[1].toFixed(1)} px a frame`);
      });
    }
    assert.ok(checked >= 3, `stops seen: ${checked}`);
  }
});

test("C3: the ball goes down to the foot, and up from it, with both hands and the foot", () => {
  // Down: the first ball of a game that is kicked. Up: one that throws, after a miss that was run for.
  for (const [mode, move] of [["kick", "stop"], ["throw", "kick"]]) {
    for (const child of [false, true]) {
      const w = game((g) => !child || g.members.some((m) => m.child), { mode });
      const { FM, g } = w;
      if (child) {
        // A child never runs for a miss, and the first ball is a grown-up's: let them have it.
        w.until("a ball", (s) => s.ball && s.ball.state === "held");
        g.ball = { state: mode === "kick" ? "held" : "foot", by: g.members.find((m) => m.child).id, since: w.t };
      }
      const kind = mode === "kick" ? "drop" : "up";
      const see = (m) => ({ t: w.t, move: doing(stateOf(w, m)), foot: drawnJoints(m).ankles[1], hands: drawnJoints(m).hands });
      w.until(`the ball going ${kind}`, () => g.ball && g.ball.kind === kind && g.members.some((m) => m.id === g.ball.by && m.child === child), 15000);
      const m = g.members.find((x) => x.id === g.ball.by);
      const label = `seed ${w.seed}, ${kind}`;
      const tips = () => drawnHands(m);
      const near = () => closest([w.state.ball.x, w.state.ball.y], tips());
      assert.equal(stateOf(w, m).move, move, label);
      const front = ([f, l, h]) => f > 0.08 && Math.abs(l) < 0.1 && h > 0.5;
      if (kind === "drop") {
        assert.ok(near() <= FM.ball.TOUCH_PX, `${label}: it leaves ${near().toFixed(1)} px from the hand`);
        assert.ok([1, -1].every((side) => front(see(m).hands[side])), `${label}: both hands in front as it leaves`);
      } else {
        const j = onScreen(w, m, drawnJoints(m).toes[1]);
        assert.ok(gap(j, [w.state.ball.x, w.state.ball.y]) <= w.state.ball.r + FM.ball.TOUCH_PX, `${label}: it leaves the toe`);
      }
      const frames = [see(m)];
      let last = plain(w.state.ball);
      let end = null;
      while (w.state.ball.state === "arc") {
        const b = g.ball;
        w.frame();
        frames.push(see(m));
        const now = w.state.ball;
        assert.ok(gap([now.x, now.y], [last.x, last.y]) < 26, `${label}: it went ${gap([now.x, now.y], [last.x, last.y]).toFixed(1)} px in a frame`);
        last = plain(now);
        end = b;
      }
      assert.ok(Math.max(...frames.map((f) => f.foot[2])) > 0.045 + 0.07, `${label}: the foot goes with it`); // on the sand, an ankle is at 0.045
      for (const f of frames) assert.equal(f.move, move, label);
      if (kind === "drop") assert.deepEqual([w.state.ball.state, w.state.ball.by], ["foot", m.id], label);
      else {
        assert.deepEqual([w.state.ball.state, w.state.ball.by], ["held", m.id], label);
        const flew = FM.ball.pose(end, { t: end.since + end.dur });
        assert.ok(closest([flew.x, flew.y], tips()) <= FM.ball.TOUCH_PX, `${label}: it flew to ${closest([flew.x, flew.y], tips()).toFixed(1)} px from the hand`);
        assert.ok([1, -1].every((side) => front(see(m).hands[side])), `${label}: into both hands`);
        assert.notEqual(w.state.caught && w.state.caught.at, w.t, `${label}: not a catch of a throw`);
      }
      for (let i = 0; i < 25; i++) w.frame();
      assert.equal(doing(stateOf(w, m)), null, `${label}: and it ends`);
      // Their own again: on the sand, or in the steps of the turn to whom they pass it to (#703).
      assert.ok(!m.body.feet && gap(see(m).foot, [0, 0.05, 0.045]) < (m.human.settled ? 0.02 : 0.1), `${label}: the foot back on the sand`);
    }
  }
});

test("C3: whom a kick goes to is drawn once, half a second before it, then the miss and how far, and kept over a pause", () => {
  // With a child and who minds them, who never miss, and someone who may.
  const w = game((g) => g.members.some((m) => m.child) && g.members.some((m) => !m.child && !m.wards), { mode: "kick" });
  w.until("the ball at a foot", (s) => s.ball && s.ball.state === "foot");
  let [kicks, misses, paused] = [0, 0, 0];
  let chosen = null;
  let was = w.draws;
  while (kicks < 40) {
    const from = w.g.ball;
    const { to: before, state } = from;
    const s = w.frame();
    const drew = w.draws - was;
    was = w.draws;
    const label = `seed ${w.seed}, kick ${kicks}`;
    if (state === "foot" && !before && w.g.ball.to) {
      assert.equal(drew, 1, `${label}: whom it goes to`);
      chosen = { t: w.t, to: w.g.ball.to };
      // A visit comes by now and then: everyone aside, then back, the same one still chosen.
      if (kicks % 5 === 4) {
        paused++;
        const holder = w.g.members.find((m) => m.id === w.g.ball.by);
        w.dog.y = holder.y;
        w.ctx = { visiting: true, busy: true, visitors: [{ x: 1200, y: holder.y }, { x: 20, y: holder.y }] };
        for (let i = 0; i < 60; i++) assert.equal(w.frame().ball.state, "foot", `${label}: nobody kicks it meanwhile`);
        w.ctx = {};
        assert.equal(w.draws, was, `${label}: nothing is drawn`);
      }
    } else if (state === "foot" && s.ball.state === "rolling") {
      const { to, miss } = w.g.ball;
      const who = w.g.members.find((m) => m.id === to);
      assert.equal(to, chosen.to, `${label}: to the one chosen`);
      assert.ok(w.t - chosen.t >= 500 - 1e-6, `${label}: ${(w.t - chosen.t).toFixed(0)} ms after`);
      if (kicks % 5 !== 4) assert.ok(w.t - chosen.t < 1200, `${label}: ${(w.t - chosen.t).toFixed(0)} ms after`);
      assert.equal(drew, who.child || who.wards ? 0 : miss ? 2 : 1, `${label}: the miss and how far`);
      assert.ok(!(miss && (who.child || who.wards)));
      kicks++;
      misses += miss ? 1 : 0;
    } else assert.equal(drew, 0, `${label}: nothing else is drawn, ${state} → ${s.ball.state}`);
  }
  assert.ok(misses > 0 && paused === 8, `${misses} misses, ${paused} pauses`);
});

test("C3: a swing cut short goes back to standing with the ball at the foot, never a snap nor a slide", () => {
  for (const cut of ["a visit", "the group gathers", "a visit after the kick"]) {
    const w = game((g) => g.members.length === 2, { mode: "kick" });
    const { g } = w;
    const m = () => g.members.find((x) => x.kick);
    w.until("a swing", () => m() && (cut === "a visit after the kick" ? m().kick.hit : m().kick.k > 0.25));
    const who = m();
    let last = drawnJoints(who);
    if (cut === "the group gathers") g.stay = 0;
    else {
      w.dog.y = who.y;
      w.ctx = { visiting: true, busy: true, visitors: [{ x: 1200, y: who.y }, { x: 20, y: who.y }] };
    }
    for (let i = 0; i < 30; i++) {
      const s = w.frame();
      if (cut === "a visit") assert.deepEqual([s.ball.state, s.ball.by], ["foot", who.id], `${cut}: the ball stays at the foot`);
      if (cut === "the group gathers" && i === 0) assert.equal(s.ball, null, `${cut}: the ball in the bag`);
      const now = drawnJoints(who);
      for (const side of [1, -1]) for (const part of ["ankles", "hands"]) assert.ok(gap(now[part][side], last[part][side]) < 0.12 + (part === "hands" ? 0.05 : 0), `${cut}: ${part} ${side} went ${feetApart(now[part][side], last[part][side])} H in frame ${i}`);
      if (i > 3) assert.equal(who.v > 0.05 ? stateOf(w, who).move : null, null, `${cut}: no kick while walking`);
      if (i > 8 && who.v > 0.05) assert.ok(!who.body.feet, `${cut}: walking on their own feet`);
      last = now;
    }
    assert.equal(doing(stateOf(w, who)), null, cut);
  }
});

for (const ms of [500, 1300]) test(`C3: frames of ${ms} ms still find the toe at the ball, the foot on it and the hands in place`, () => {
  for (const mode of ["kick", "throw"]) {
    const w = game((g) => g.members.length === 2 && !g.members.some((m) => m.child), { mode, from: 2 });
    const { fam, g, FM } = w;
    const seen = { kick: 0, stop: 0, drop: 0, up: 0 };
    const enough = () => (mode === "kick" ? seen.kick >= 3 && seen.stop >= 3 && seen.drop >= 1 : seen.up >= 1);
    let was = null;
    for (let i = 0; i < 6000 && !enough(); i++) {
      w.t += ms;
      fam.update(0.1, w.t, w.env, w.dog, { date: NOON, weather: CLEAR });
      w.state = fam.state.groups[0];
      for (const [, paint] of fam.items(w.canvas, w.t, w.env, () => true)) paint();
      const b = g.ball;
      const now = b && `${b.state} ${b.kind || ""}`;
      const label = `seed ${w.seed}, ${was} → ${now}`;
      const m = b && g.members.find((x) => x.id === b.by);
      const ball = w.state.ball;
      if (now !== was && b) {
        const reached = drawnJoints(m);
        if (b.state === "rolling" && was && was.startsWith("foot")) {
          seen.kick++;
          assert.ok(gap(onScreen(w, m, reached.toes[1]), [ball.x, ball.y]) <= ball.r + FM.ball.TOUCH_PX, `${label}: the toe at the ball`);
        } else if (b.state === "foot" && was === "rolling " && !b.back) {
          seen.stop++;
          assert.ok(reached.ankles[1][2] >= 0.045 - 1e-9 && stateOf(w, m).move !== "kick", label);
        } else if (b.kind === "drop" || b.state === "held" && was === "flying up") {
          seen[b.kind === "drop" ? "drop" : "up"]++;
          for (const side of [1, -1]) assert.ok(reached.hands[side][0] > 0.08 && reached.hands[side][2] > 0.5, `${label}: hand ${side} in front`);
        }
      }
      was = now;
    }
    assert.ok(enough(), `${mode}: ${JSON.stringify(seen)}`);
  }
});

// ---- C4: the castle and the sea ---------------------------------------------------------------------------------------

// A member's joints as last drawn, in shares of their height from the ground under them: { joint: { side: [f, l, h] } }.
function jointsOf(m) {
  const share = (p) => p.map((v) => v / m.human.look.H);
  return Object.fromEntries(Object.entries(plain(m.human.joints(m.drawn.o))).map(([name, p]) => [name, Array.isArray(p) ? { 0: share(p) } : { 1: share(p[1]), "-1": share(p[-1]) }]));
}
// A move is not over when the arms are left behind: half a second more of it, for what checkSmooth measures.
const after = (w, m, all) => [all.at(-1), ...sampled(w, m, () => true, 15)];
// Each frame from now on while during(their state) holds: what the drawing did with the body of the member m.
function sampled(w, m, during, frames = 400) {
  const out = [];
  for (let me = w.state.members.find((x) => x.id === m.id); during(me) && out.length < frames; me = w.frame().members.find((x) => x.id === m.id)) {
    out.push({ t: w.t, me, act: m.act && { ...m.act }, joints: jointsOf(m) });
  }
  return out;
}
// The largest distance between two places of a wrist, in the person's own frame: a jump's lift, a step or a turn is not
// the hand's own.
const span = (samples, side) => Math.max(...samples.flatMap((a) => samples.map((b) => gap(a.joints.hands[side], b.joints.hands[side]))));
function checkHandsMove(samples, label) {
  for (const side of [1, -1]) assert.ok(span(samples, side) >= 0.1, `${label}: hand ${side} moves ${span(samples, side).toFixed(3)} H`);
}
// No joint of theirs jumps from a frame to the next.
function checkSmooth(samples, label) {
  samples.slice(1).forEach((s, i) => {
    for (const [name, points] of Object.entries(s.joints)) {
      for (const [side, p] of Object.entries(points)) {
        const d = gap(p, samples[i].joints[name][side]);
        assert.ok(d < 0.12, `${label}, frame ${i}: ${name} ${side} went ${d.toFixed(3)} H`);
      }
    }
    assert.ok(Math.abs(s.me.lift - samples[i].me.lift) < 0.12 * s.me.Hm, `${label}, frame ${i}: the lift jumped`);
  });
}
// How far from level the line from the ankles to the neck is, in degrees.
function tilt({ joints: { ankles, neck } }) {
  const mid = ankles[1].map((v, i) => (v + ankles[-1][i]) / 2);
  const d = neck[0].map((v, i) => v - mid[i]);
  return (Math.atan2(Math.abs(d[2]), Math.hypot(d[0], d[1])) * 180) / Math.PI;
}

for (const who of ["a child", "a helping adult"]) {
  test(`C4: ${who} at the castle digs, lifts and pats the sand with both hands`, () => {
    const child = who === "a child";
    let checked = 0;
    for (let from = 1; checked < 3; checked++) {
      const w = game((g) => g.members.some((m) => m.child), { activity: "sand", from });
      from = w.seed + 1;
      const digs = (x) => x.child === child && x.move === "dig";
      w.until(`${who} digging`, (s) => s.members.some(digs), 9000, false);
      const m = w.g.members.find((x) => x.id === w.state.members.find(digs).id);
      const all = sampled(w, m, (me) => me.move === "dig", 200);
      const label = `seed ${w.seed}, ${all.length} frames`;
      assert.ok(all.length > 150, `${label}: they stay at it`);
      checkSmooth(all, label);
      sampled(w, m, (me) => me.move === "dig", 3000);
      checkSmooth(after(w, m, sampled(w, m, () => true, 1)), `${label}, getting up`);
      // Once down at it, any two seconds and a half (a whole cycle) show the hands in the sand and up with it.
      const cycle = 75;
      for (let i = 30; i + cycle <= all.length; i += 15) {
        const part = all.slice(i, i + cycle);
        checkHandsMove(part, `${label} from ${i}`);
        for (const side of [1, -1]) {
          const hs = part.map((s) => s.joints.hands[side][2]);
          assert.ok(Math.min(...hs) < 0.07, `${label}: hand ${side} reaches the sand (${Math.min(...hs).toFixed(3)} H)`);
          assert.ok(Math.max(...hs) > 0.17, `${label}: and lifts it (${Math.max(...hs).toFixed(3)} H)`);
          assert.ok(part.every((s) => s.joints.hands[side][0] > 0.05), `${label}: in front of them`);
        }
      }
      // Facing what they are making.
      const { me } = all.at(-1);
      const off = me.heading - Math.atan2(-(w.g.castleAt.Z - me.Z), w.g.castleAt.X - me.X);
      assert.ok(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < 0.1, `${label}: ${off.toFixed(2)} rad off the castle`);
    }
  });
}

test("C4: two children at a castle do not dig in step", () => {
  const w = game((g) => g.members.filter((m) => m.child).length === 2, { activity: "sand" });
  const both = (s) => s.members.filter((m) => m.move === "dig" && m.child).length === 2;
  w.until("both digging", both, 6000, false);
  const hands = [];
  for (let i = 0; i < 120; i++) if (both(w.frame()) && i > 30) hands.push(w.g.members.filter((m) => m.child).map((m) => jointsOf(m).hands[1][2]));
  assert.ok(hands.length > 40);
  assert.ok(Math.max(...hands.map(([a, b]) => Math.abs(a - b))) > 0.08, "one hand is down while the other is up");
});

// Every act of this kind until enough are seen: someone in the sea, sampled from its first frame to its last.
function* acts(kind, { child, waves = 0.2, count = 4 } = {}) {
  let seen = 0;
  for (let from = 1; seen < count;) {
    const w = game((g) => g.members.some((m) => m.child === child), { activity: "sea", from, waves });
    from = w.seed + 1;
    for (let i = 0; i < 4000 && seen < count; i++) {
      const me = w.frame(false).members.find((m) => m.act === kind && m.child === child);
      if (!me) continue;
      w.paint();
      const m = w.g.members.find((x) => x.id === me.id);
      seen++;
      yield { w, m, all: sampled(w, m, (x) => x.act === kind), label: `seed ${w.seed}, ${kind} ${seen}` };
    }
  }
}

for (const who of ["an adult", "a child"]) {
  test(`C4: ${who} in the sea moves both hands for the whole of a splash and of a jump`, () => {
    const child = who === "a child";
    for (const [kind, ms] of [["splash", 1500], ["jump", 700]]) {
      for (const { w, m, all, label } of acts(kind, { child })) {
        assert.ok(Math.abs(all.length * FRAME - ms) <= 2 * FRAME, `${label}: ${all.length} frames, the whole ${ms} ms`);
        assert.deepEqual([...new Set(all.map((s) => s.me.move))], [kind], `${label}: the state tells it`);
        checkHandsMove(all, label);
        checkSmooth(all, label);
        checkSmooth(after(w, m, all), `${label}, after`);
        const top = (side) => Math.max(...all.map((s) => s.joints.hands[side][2]));
        for (const side of [1, -1]) {
          if (kind === "jump") assert.ok(top(side) > 0.9, `${label}: hand ${side} up over the head (${top(side).toFixed(2)} H)`);
          else {
            // Forward through the water: at some moment low and well ahead, then up out of it.
            const water = all[0].me.depth / m.Hm;
            assert.ok(Math.max(...all.map((s) => s.joints.hands[side][0])) > 0.25, `${label}: hand ${side} goes forward`);
            assert.ok(top(side) > water + 0.05, `${label}: hand ${side} comes up out of the water`);
          }
        }
        if (kind === "jump") assert.ok(Math.max(...all.map((s) => s.me.lift)) > 0.25 * m.scale, `${label}: and the body with them`);
      }
    }
  });
}

test("C4: whoever floats lies on their back at the surface: 0.9 s down, 2.2 s level, 0.9 s up", () => {
  for (const waves of [0.2, 0.5]) {
    for (const { w, m, all, label } of acts("float", { child: false, waves })) {
      const since = all[0].act.start;
      assert.ok(Math.abs(all.length * FRAME - 4000) <= 2 * FRAME, `${label}: ${all.length} frames, the whole 4 s`);
      assert.deepEqual([...new Set(all.map((s) => s.me.move))], ["float"], `${label}: the state tells it`);
      checkHandsMove(all, label);
      checkSmooth(all, label);
      assert.ok(tilt(all[0]) > 80, `${label}: from standing`);
      let level = 0;
      for (const s of all) {
        const at = s.t - since;
        if (at < 900 || at > 3100) continue;
        level++;
        assert.ok(tilt(s) <= 20, `${label}, ${at.toFixed(0)} ms: ${tilt(s).toFixed(0)} degrees off level`);
        assert.ok(s.joints.head[0][0] < s.joints.hips[1][0] && s.joints.toes[1][2] > s.joints.ankles[1][2], `${label}: on their back`);
        // At the surface: the water covers next to nothing of them, and they are not over it.
        assert.ok(s.me.cover >= 0 && s.me.cover < 0.12 * m.Hm, `${label}: ${(s.me.cover / m.Hm).toFixed(2)} H under`);
        assert.ok(s.me.depth - s.me.lift > 0, `${label}: not over the water`);
        // Along the beach, so the whole of them shows.
        assert.ok(Math.abs(Math.cos(s.me.heading)) > 0.95, `${label}: seen from the side`);
      }
      assert.ok(level > 60, `${label}: ${level} frames level`);
      for (const at of [450, 3550]) {
        const mid = all.reduce((a, s) => (Math.abs(s.t - since - at) < Math.abs(a.t - since - at) ? s : a));
        assert.ok(tilt(mid) > 20 && tilt(mid) < 70, `${label}: halfway at ${at} ms (${tilt(mid).toFixed(0)} degrees)`);
      }
      // They stay where they lie, and are up again soon after.
      const [a, b] = [all[0].me, all.at(-1).me];
      assert.ok(Math.hypot(a.X - b.X, a.Z - b.Z) < 0.08, `${label}: they stay there`);
      assert.ok(all.every((s) => s.me.depth > 0.3), `${label}: the water does not go out under them`);
      const up = after(w, m, all);
      checkSmooth(up, `${label}, after`);
      assert.ok(tilt(up.at(-1)) > 80, `${label}: up again`);
    }
  }
});

// Someone lying on the water, in the middle of a float.
function floater() {
  for (let from = 1; from < 40;) {
    const w = game((g) => g.members.every((m) => !m.child), { activity: "sea", waves: 0.2, from });
    from = w.seed + 1;
    for (let i = 0; i < 3000; i++) {
      const me = w.frame(false).members.find((x) => x.act === "float");
      if (!me) continue;
      for (let j = 0; j < 50; j++) w.frame();
      return { w, m: w.g.members.find((x) => x.id === me.id) };
    }
  }
  return assert.fail("nobody floats");
}

test("C4: a group that gathers in the middle of a float gets up before it walks out", () => {
  const { w, m } = floater();
  const lying = sampled(w, m, () => true, 1);
  assert.ok(tilt(lying[0]) < 20, "lying on the water");
  w.g.stay = 0;
  const all = [...lying, ...sampled(w, m, () => true, 60).slice(1)];
  checkSmooth(all, "getting up");
  const up = all.findIndex((s) => tilt(s) > 80);
  assert.ok(up > 8 && up < 30, `up in ${up} frames`);
  for (const s of all.slice(0, up)) assert.ok(Math.hypot(s.me.X - lying[0].me.X, s.me.Z - lying[0].me.Z) < 1e-9, "nobody walks lying down");
  assert.ok(Math.hypot(m.X - lying[0].me.X, m.Z - lying[0].me.Z) > 0.1, "then they walk out");
  assert.equal(all.at(-1).me.move, "wade");
});

// How far into the sea a member is going (ground Z; where they are, while they have no place of their own there).
function toZ(w, me) {
  const { target, Z } = w.g.members.find((m) => m.id === me.id);
  return target ? target.Z : Z;
}

// Grown-ups: a child stays at the water's edge, where there is next to nothing to wade.
test("C4: whoever wades raises both arms over the water, and lowers them once there", () => {
  const wades = (x) => x.move === "wade";
  for (let from = 1, checked = 0; checked < 3; checked++) {
    const w = game(() => true, { activity: "sea", waves: 0.2, from });
    from = w.seed + 1;
    // Whoever goes the deepest: the others may stop before the water is at their knees.
    const deepest = (s) => s.members.filter((x) => !x.child).sort((a, b) => toZ(w, b) - toZ(w, a))[0];
    w.until("wading", (s) => wades(deepest(s)));
    const m = w.g.members.find((x) => x.id === deepest(w.state).id);
    const all = sampled(w, m, wades);
    const label = `seed ${w.seed}, ${all.length} frames`;
    checkSmooth(all, label);
    // Knee deep, once they had the time to raise them.
    const deep = all.filter((s, i) => i > 12 && s.me.depth > 0.15 * s.me.Hm);
    assert.ok(deep.length > 5, `${label}: ${deep.length} knee deep`);
    for (const { joints, me } of deep) {
      for (const side of [1, -1]) {
        const [, l, h] = joints.hands[side];
        assert.ok(side * l > 0.2, `${label}: hand ${side} out to the side: ${l.toFixed(2)} H`);
        assert.ok(h > 0.52 && h > me.depth / me.Hm, `${label}: hand ${side} raised, over the water: ${h.toFixed(2)} H`);
      }
    }
    // Once there they come down (or go on to a jump, a splash or a float).
    const then = after(w, m, all);
    checkSmooth(then, `${label}, after`);
    if (then.slice(1).every((s) => !doing(s.me))) for (const side of [1, -1]) assert.ok(side * then.at(-1).joints.hands[side][1] < 0.2, `${label}: hand ${side} is down`);
  }
});

// ---- C5: waiting and resting ----------------------------------------------------------------------------------------

// The members of a group for some frames, or until done(their samples) is true: { t, move, hands } each frame, by
// member. The hands are measured ten times a second.
function watched(w, members, frames, done = () => false) {
  const seen = new Map(members.map((m) => [m, []]));
  for (let i = 0; i < frames && !(i % 30 === 0 && done(seen)); i++) {
    const measure = i % 3 === 0;
    w.frame(measure);
    for (const [m, all] of seen) all.push({ t: w.t, move: stateOf(w, m).move, ...(measure && { hands: jointsOf(m).hands }) });
  }
  return seen;
}
// The spells of a member's small gestures: { move, start, end, whole (nothing cut it) }.
function gesturesOf(all) {
  const out = [];
  all.forEach(({ t, move }, i) => {
    if (GESTURES.includes(move) && (!i || all[i - 1].move !== move)) out.push({ move, start: t, end: t, first: i === 0, whole: false });
    else if (i && GESTURES.includes(all[i - 1].move) && all[i - 1].move !== move) Object.assign(out.at(-1), { end: t, whole: move === "rest" || move === "ready" });
  });
  return out;
}
// The longest a person keeps both hands within 0.02 H of where they were, in ms.
function stillest(samples) {
  const all = samples.filter((s) => s.hands);
  let longest = 0;
  for (let i = 0, j = 0; i < all.length; i++) {
    for (j = i; j < all.length && [1, -1].every((side) => gap(all[j].hands[side], all[i].hands[side]) <= 0.02); j++);
    longest = Math.max(longest, all[Math.min(j, all.length - 1)].t - all[i].t);
  }
  return longest;
}
function checkIdle(seen, label) {
  const starts = [];
  for (const [m, all] of seen) {
    const who = `${label}, ${m.child ? "child" : "adult"} ${m.id}`;
    assert.ok(stillest(all) < 4000, `${who}: both hands still for ${stillest(all).toFixed(0)} ms`);
    const own = gesturesOf(all);
    const whole = own.filter((g) => g.whole);
    assert.ok(whole.length >= 1, `${who}: no small gesture in ${all.filter((s) => WAITING.includes(s.move)).length} frames, ${own.length} begun`);
    for (const g of whole) if (!g.first) assert.ok(g.end - g.start > 1000 - FRAME && g.end - g.start < 1600 + 2 * FRAME, `${who}: ${g.move} took ${g.end - g.start} ms`);
    own.slice(1).forEach((g, i) => assert.notEqual(g.move, own[i].move, `${who}: the same gesture twice in a row`));
    starts.push(...own.map((g) => ({ ...g, m })));
  }
  starts.sort((a, b) => a.start - b.start);
  starts.slice(1).forEach((g, i) => {
    assert.ok(g.start >= starts[i].end - 1e-6, `${label}: two at once, ${starts[i].move} and ${g.move}`);
    if (!starts[i].first) assert.ok(g.start - starts[i].start >= 1000 - 1e-6, `${label}: ${g.start - starts[i].start} ms apart`);
  });
  return starts.map((g) => g.move);
}
const HALF_MINUTE = 30 * 30; // frames
function twentySeeds(want, options, each) {
  const kinds = new Set();
  for (let from = 1, i = 0; i < 20; i++) {
    const w = game(want, { ...options, from, before: i });
    from = w.seed + 1;
    for (const move of each(w, `seed ${w.seed}`)) kinds.add(move);
  }
  assert.deepEqual([...kinds].sort(), [...GESTURES].sort(), "over the seeds, every gesture is seen");
}

test("C5: whoever rests at the towel or by the children shifts weight and does small gestures, one at a time", () => {
  twentySeeds((g) => g.members.filter((m) => !m.child).length > 1, { activity: "sand" }, (w, label) => {
    // The children stay at the castle, and nobody helps them: thirty seconds in a row.
    w.until("at the castle", (s) => {
      for (const m of w.g.members) Object.assign(m, { nextPlay: Infinity, nextHelp: Infinity, help: 0 });
      return s.state === "sand" && s.members.every((m) => m.move === (m.child ? "dig" : "rest"));
    }, 6000, false);
    const seen = watched(w, w.g.members.filter((m) => !m.child), HALF_MINUTE);
    for (const all of seen.values()) assert.ok(all.every((s) => s.move === "rest" || GESTURES.includes(s.move)), `${label}: they rest all along`);
    return checkIdle(seen, label);
  });
});

for (const mode of ["throw", "kick"]) {
  test(`C5: whoever waits in a game stands ready with small gestures, while it is paused and while it goes on (${mode})`, () => {
    let inHand = 0;
    twentySeeds(() => true, { mode }, (w, label) => {
      const { g } = w;
      // It goes on until everyone has waited for thirty seconds in all.
      w.until("a ball", (s) => s.ball, 6000, false);
      const waited = (all) => all.filter((s) => WAITING.includes(s.move)).length;
      const on = watched(w, g.members, 12000, (seen) => [...seen.values()].every((all) => waited(all) >= HALF_MINUTE));
      for (const all of on.values()) {
        assert.ok(waited(all) >= HALF_MINUTE, `${label}: ${waited(all)} frames`);
        assert.ok(all.some((s) => s.move === "ready"), `${label}: ready for the ball`);
      }
      const kinds = checkIdle(on, label);
      // And thirty in a row, everyone aside for a visit.
      const { y } = g.members[0];
      w.dog.y = y;
      w.ctx = { visiting: true, busy: true, visitors: [{ x: 1200, y }, { x: 20, y }] };
      w.until("everyone aside", (s) => s.members.every((m) => WAITING.includes(m.move)), 900);
      const paused = watched(w, g.members, HALF_MINUTE);
      if (g.ball.state === "held") {
        const holder = g.members.find((m) => m.id === g.ball.by);
        inHand++;
        for (const s of paused.get(holder)) if (s.hands) assert.ok(s.hands[1][2] < 0.56, `${label}, ${s.move}: the hand with the ball stays down`);
      }
      return [...kinds, ...checkIdle(paused, `${label}, paused`)];
    });
    if (mode === "throw") assert.ok(inHand > 5, `${inHand} with the ball in the hand`);
  });
}

test("C5: nobody with the ball, or whom it goes to, starts a small gesture, and what comes next cuts it", () => {
  for (const mode of ["throw", "kick"]) {
    const w = game((g) => g.members.length === 2, { mode });
    w.until("a ball", (s) => s.ball, 6000, false);
    let [cut, was] = [0, null];
    for (let i = 0; i < 9000; i++) {
      const before = w.g.ball && { ...w.g.ball };
      const s = w.frame(false);
      for (const m of s.members) {
        const last = was && was.members.find((x) => x.id === m.id).move;
        if (GESTURES.includes(m.move) && last !== m.move) assert.ok(!(before.by === m.id && ["held", "foot"].includes(before.state)) && before.to !== m.id, `${mode}, ${m.move}: the ball is ${before.state}`);
        if (GESTURES.includes(last) && !WAITING.includes(m.move)) cut++;
      }
      was = s;
    }
    assert.ok(cut > 0, `${mode}: some are cut`);
  }
});

test("C5: whoever walks, waves, pets or crouches does none of it, and a greeting's arm goes up and down to its end", () => {
  let [waves, pets] = [0, 0];
  for (let from = 1; waves < 40 || pets < 40;) {
    const w = game((g) => g.greets === from % 2 > 0, { activity: "sand", from });
    from = w.seed + 1;
    assert.ok(from < 60, `${waves} frames of waves, ${pets} of petting`);
    Object.assign(w.dog, { x: 700, y: 545, asleep: false });
    w.g.stay = 5000;
    w.until("leaving", (s) => s.leaving, 9000, false);
    for (let i = 0; i < 3000; i++) {
      const s = w.frame(false);
      if (!s) break;
      if (s.state === "waiting") w.dog.x = w.g.members[0].x + 0.6 * w.FM.space.ppm(w.g.members[0].y) * -w.g.meet.side;
      for (const m of w.g.members) {
        const { move } = stateOf(w, m);
        if (m.v > 0.05 || m.wave > 0 || m.crouch > 0.05) assert.ok(!WAITING.includes(move), `seed ${w.seed}, ${w.g.state}: ${move}`);
        if (m.wave > 0.99) {
          waves++;
          assert.ok(!m.body.amount, "the arm is free of the rest");
        }
        if (m.pet > 0.5) pets++;
      }
      if (s.state === "exit" && w.t - w.g.since > 4000) for (const m of w.g.members) assert.equal(m.wave, 0, "the arm is down again");
    }
  }
});

// ---- C6: nothing jumps ------------------------------------------------------------------------------------------------

const LIMIT = 0.12; // of the height, a frame, as the throw's own test (#553)
// Judges every joint of each member against the frame before: { fastest, what they did, by whom } so far.
function pacer() {
  const seen = { fastest: 0, what: "", moves: new Set() };
  const last = new Map();
  return {
    seen,
    see(who, joints, move, label) {
      const [was, before] = last.get(who) || [];
      last.set(who, [joints, move]);
      seen.moves.add(move);
      if (!was) return;
      for (const [name, points] of Object.entries(joints)) {
        for (const [side, p] of Object.entries(points)) {
          const d = gap(p, was[name][side]);
          if (d > seen.fastest) Object.assign(seen, { fastest: d, what: `${label}: ${name} ${side} went ${d.toFixed(3)} H in a frame, ${before} to ${move}` });
        }
      }
    },
  };
}

for (const [activity, mode] of [["ball", "throw"], ["ball", "kick"], ["sea"], ["sand"]]) {
  test(`C6: over whole stays no joint of anyone goes over 0.12 H in a frame (${mode || activity})`, () => {
    const { seen, see } = pacer();
    for (let from = 1, i = 0; i < 20; i++) {
      const w = game(() => true, { activity, ...(mode && { mode }), from, before: i });
      from = w.seed + 1;
      const { g } = w;
      // Only the pose is measured: nothing is painted.
      for (const m of g.members) m.human.draw = (_, o) => { m.drawn = { o }; };
      g.stay = 35000;
      if (i % 2) Object.assign(w.dog, { x: 700, y: 545, asleep: false });
      for (let frame = 0; frame < 6000 && w.frame(); frame++) {
        // She goes to whoever waits for her; and in a stay out of five a visit comes by, twice.
        if (w.state.state === "waiting") w.dog.x = g.members[0].x - 40 * g.meet.side;
        const at = w.t - g.settledAt;
        const { y } = g.members[0];
        w.ctx = i % 5 === 4 && w.state.state === activity && ((at > 12000 && at < 20000) || (at > 26000 && at < 28000)) ? { visiting: true, busy: true, visitors: [{ x: 1200, y }, { x: 20, y }] } : {};
        for (const m of g.members) see(m, jointsOf(m), m.wave > 0 ? "a greeting" : m.pet > 0.05 ? "petting" : m.move, `seed ${w.seed}, frame ${frame}, ${w.state.state}`);
      }
      assert.ok(!w.state, `seed ${w.seed}: they left`);
    }
    assert.ok(seen.fastest < LIMIT, seen.what);
    const own = { throw: ["throw", "catch", "miss", "kick"], kick: ["kick", "stop"], sea: ["wade", "splash", "jump", "float"], sand: ["dig"] }[mode || activity];
    for (const move of [...own, ...(mode ? ["ready"] : []), "rest", ...GESTURES, "a greeting", "petting", null]) assert.ok(seen.moves.has(move), `${move} was measured`);
  });
}

test("C6: from any move to any other, whole or cut halfway, no joint goes over 0.12 H in a frame", () => {
  const MS = { rest: 900, ready: 900, catch: 700, miss: 700, kick: 800, stop: 1100, dig: 2400, wade: 700, splash: 1500, jump: 700, float: 4000 };
  const { seen, see } = pacer();
  const FM = load(["estelita.js", "human.js", "body-moves.js"], { random: seeded(9) });
  const { MOVES } = FM.bodyMoves;
  for (let seed = 1; seed <= 6; seed++) {
    const child = seed % 2 === 0;
    const look = FM.human.randomLook(seeded(seed), false, false, { beach: true, child });
    const man = FM.human.create(look);
    const foot = { f: 0.13, l: 0, h: 0.02 };
    const at = { kick: foot, stop: foot, miss: { f: 0.2, l: 0, h: [0.6, 0.8, 1][seed % 3] }, dig: { f: 0.3, l: 0, h: 0.1 }, wade: { f: 0, l: 0, h: 0.5 }, splash: { f: 0, l: 0, h: [0.2, 0.35, 0.65][seed % 3] } };
    for (const first of MOVES) {
      for (const second of [...MOVES, null]) {
        for (const share of [1, 0.5]) {
          const mover = FM.bodyMoves.create({ seed: seed * 31, child, shoulders: look.shoulders });
          const who = {};
          let [t, crouch] = [seed * 777, 0];
          const run = (move, part) => {
            // A child's quickest underarm throw in a group takes 840 ms; one is never cut into by another move.
            const throwPlan = move === "throw" ? FM.human.throwPlan(seeded(seed), { distM: 3, child }) : null;
            if (child && throwPlan) throwPlan.durMs = Math.max(throwPlan.durMs, 840);
            const frames = (throwPlan ? throwPlan.durMs : MS[move] || (move ? 1200 : 800)) / FRAME;
            for (let i = 0; i <= frames * (throwPlan ? 1 : part); i++) {
              t += FRAME;
              const k = Math.min(1, i / frames);
              crouch += Math.max(-2 * DT, Math.min(2 * DT, ((move === "dig" ? 1 : 0) - crouch) * (1 - Math.exp(-DT * 3))));
              const body = mover.step(DT, { move, k, t, at: at[move] || null, crouch });
              const joints = man.joints({ heading: 0.4, crouch, body, throwPlan, throwK: throwPlan ? k : 0 });
              const shares = Object.fromEntries(Object.entries(joints).map(([name, p]) => [name, Array.isArray(p) ? { 0: p.map((v) => v / look.H) } : { 1: p[1].map((v) => v / look.H), "-1": p[-1].map((v) => v / look.H) }]));
              see(who, shares, move, `seed ${seed}, ${first} to ${second}${share < 1 ? " (cut)" : ""}`);
            }
          };
          run(null, 0.3);
          run(first, share);
          if (first === "dig" && second !== "dig") run(null, 1); // nobody does anything else before they are up
          if (second === "throw" && first !== "throw") run("rest", 1); // and a throw comes after holding the ball a while
          run(second, 1);
          run(null, 1);
        }
      }
    }
  }
  assert.ok(seen.fastest < LIMIT, seen.what);
  assert.deepEqual([...seen.moves].filter(Boolean).sort(), [...MOVES].sort());
});

test("C6: a child's throws, near and far, keep the arm under 0.12 H a frame", () => {
  const { seen, see } = pacer();
  let far = 0;
  for (let from = 1, i = 0; i < 6; i++) {
    // The longest pass of a group: from the child at one end of the line to the grown-up at the other.
    const w = game((g) => g.members.length === 4 && g.members.filter((m) => m.child).length === 2, { from, before: i });
    from = w.seed + 1;
    const { g } = w;
    const child = g.members.find((m) => m.child);
    const to = g.members.find((m) => !m.child && !m.wards);
    for (let n = 0; n < 12; n++) {
      w.until("the ball in a hand", (s) => s.ball && s.ball.state === "held" && !s.members.some((m) => m.move === "throw"), 6000, false);
      g.ball = { state: "held", by: child.id, since: w.t };
      w.until("whom it goes to", () => g.ball.to, 300);
      g.ball.to = to.id;
      w.until("the child's throw", (s) => doing(stateOf(w, child)) === "throw", 300);
      if (child.throw.plan.style === "overarm") far++;
      for (const s of sampled(w, child, (me) => me.move === "throw")) see(`${i} ${n}`, s.joints, "throw", `seed ${w.seed}, throw ${n}`);
    }
  }
  assert.ok(far > 3, `${far} long ones`);
  assert.ok(seen.fastest < LIMIT, seen.what);
});

// ---- the contracts ---------------------------------------------------------------------------------------------------

test("FM.bodyMoves.create: a seeded body that eases from move to move, under 0.12 H a frame", () => {
  const { bodyMoves } = load(["estelita.js", "human.js", "body-moves.js"]);
  assert.ok(bodyMoves, "FM.bodyMoves");
  assert.deepEqual([...bodyMoves.MOVES], ["rest", "throw", "catch", "miss", "kick", "stop", "dig", "wade", "splash", "jump", "float", "ready", ...GESTURES]);
  assert.deepEqual([...bodyMoves.GESTURES], GESTURES);
  const foot = { f: 0.13, l: 0, h: 0.02 };
  const script = [["kick", 0.8, foot], ["stop", 0.7, foot], ["kick", 0.4, foot], ["stop", 0.2, foot], ["kick", 0.8, foot, true], ["stop", 1.1, foot, true], ["catch", 0.6], ["nothing", 1], ["miss", 0.7, { f: 0.2, l: 0, h: 0.7 }], ["catch", 0.2], ["throw", 1], ["miss", 0.9, { f: 0.2, l: 0, h: 0.9 }], ["nonsense", 0.8]];
  const run = (seed, child = false, bad = false) => {
    const mover = bodyMoves.create({ seed, child });
    const out = [];
    let t = 0;
    for (const [move, seconds, at = null, both] of script) {
      for (let i = 0; i < seconds * 30; i++) {
        t += FRAME;
        out.push(plain(mover.step(DT, { move, k: i / (seconds * 30), t, at: bad && at ? { ...at, h: NaN } : at, ...(both && { both }) })));
      }
      assert.equal(mover.move, bodyMoves.MOVES.includes(move) ? move : null);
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
      const feet = [b, a[i]].map((x) => x.feet || plain(bodyMoves.SOLES));
      for (const side of [1, -1]) assert.ok(gap(feet[0][side], feet[1][side]) < 0.12, `frame ${i}: a foot went ${gap(feet[0][side], feet[1][side]).toFixed(3)} H`);
      assert.deepEqual(feet[0][-1], plain(bodyMoves.SOLES[-1]), "the planted foot never moves");
      for (const key of ["lean", "knees"]) assert.ok(Math.abs(b[key] - a[i][key]) < 0.12);
    });
    const caught = a[120 + 17]; // the catch starts after 4 s of kicks and stops
    assert.ok(caught.hands[1][2] > 0.55 && caught.amount === 1, "a catch raises the hands");
    assert.ok(!caught.feet, "on the figure's own feet");
    const end = a.at(-1);
    for (const side of [1, -1]) assert.ok(gap(end.hands[side], bodyMoves.STAND[side]) < 0.02, "an unknown move ends standing");
    assert.equal(end.amount, 0, "and leaves the figure's own pose");
    for (const b of run(5, child, true)) assert.ok([...b.hands[1], ...b.hands[-1], ...(b.feet ? [...b.feet[1], ...b.feet[-1]] : []), b.lean, b.knees, b.amount].every(Number.isFinite), "a point that is not a number is ignored");
  }
  // The castle's and the sea's moves (#670), one after another and each cut into by the next.
  const water = { f: 0, l: 0, h: 0.35 };
  const sea = [["wade", 0.5, water], ["splash", 1.5, water], ["float", 4], ["wade", 0.3, water], ["float", 1.5], ["jump", 0.7], ["dig", 2.5, { f: 0.3, l: 0, h: 0.1 }], ["float", 1], ["dig", 0.5], ["jump", 0.3], ["splash", 1], ["nothing", 1.5]];
  for (const child of [false, true]) {
    const mover = bodyMoves.create({ seed: 9, child });
    let was = plain(mover.body);
    let lay = 0;
    for (const [move, seconds, at = null] of sea) {
      for (let i = 0; i < seconds * 30; i++) {
        const b = plain(mover.step(DT, { move, k: i / (seconds * 30), at }));
        for (const side of [1, -1]) assert.ok(gap(b.hands[side], was.hands[side]) < 0.12, `${move}, frame ${i}: a hand went ${gap(b.hands[side], was.hands[side]).toFixed(3)} H`);
        for (const key of ["lean", "knees", "lie"]) assert.ok(Math.abs(b[key] - was[key]) < 0.12, `${move}, frame ${i}: ${key}`);
        assert.ok(b.lie >= 0 && b.lie <= 1 && (move === "float" || b.lie <= was.lie), `${move}, frame ${i}: only a float lies down`);
        assert.ok(b.amount >= was.amount || was.lie < 0.1, `${move}, frame ${i}: nobody snaps upright`);
        lay = Math.max(lay, b.lie);
        was = b;
      }
    }
    assert.ok(lay > 0.99 && was.amount === 0 && was.lie < 1e-3, "it lies down, and ends standing");
    // A whole dig ends where it begins.
    const at = { f: 0.3, l: 0, h: 0.1 };
    const [from, to] = [0, 1].map((k) => plain(bodyMoves.goal("dig", { child, k, at })));
    for (const side of [1, -1]) assert.ok(gap(from.hands[side], to.hands[side]) < 1e-9);
    for (const name of ["dig", "wade", "splash", "jump", "float"]) {
      for (const bad of [null, { f: NaN, l: 0, h: 1 }]) {
        const g = plain(bodyMoves.goal(name, { child, k: 0.4, at: bad }));
        assert.ok([...g.hands[1], ...g.hands[-1], g.lean, g.knees, g.lie].every(Number.isFinite), `${name} with no point`);
      }
    }
  }
  // A miss goes to the point it is given, in front of the chest or over it; with none, to where a catch does.
  const high = (at) => plain(bodyMoves.goal("miss", { k: bodyMoves.CONTACT, at }).hands[1]);
  assert.ok(gap(high({ f: 0.15, l: 0, h: 0.8 }), [0.15, 0.065, 0.8]) < 1e-9);
  assert.ok(gap(high({ f: 3, l: 0, h: -3 }), [bodyMoves.MISS_F[1], 0.065, bodyMoves.MISS_H[0]]) < 1e-9, "as far as the arms go");
  for (const at of [null, { f: NaN, l: 0, h: 1 }, { h: 1 }]) assert.ok(gap(high(at), [bodyMoves.FRONT.f, 0.065, bodyMoves.FRONT.h]) < 1e-9);
  assert.deepEqual(plain(bodyMoves.goal("catch", { k: NaN })), plain(bodyMoves.goal("nothing")), "no k: not begun");
  for (const move of ["rest", "throw", "catch", "miss"]) assert.equal(bodyMoves.goal(move, { k: 0.5 }).feet, undefined, `${move}: the figure's own feet`);
  // A kick's toe is at the near edge of the ball at the contact, where the figure draws it; a stop's sole is over it.
  const FM = load(["estelita.js", "human.js", "body-moves.js"], { random: seeded(9) });
  const man = figure(FM, 4);
  for (const both of [false, true]) {
    const body = FM.bodyMoves.goal("kick", { k: FM.bodyMoves.KICK_CONTACT, at: foot, both });
    const { toes } = plain(man.joints({ heading: 0.3, body }));
    const [f, l, h] = toes[1].map((v) => v / man.look.H);
    assert.ok(gap([f, l, h], [foot.f - foot.h, 0, foot.h]) < 0.006, `the toe at ${f.toFixed(3)}, ${l.toFixed(3)}, ${h.toFixed(3)}`);
  }
  const on = plain(bodyMoves.goal("stop", { k: bodyMoves.CONTACT, at: foot }).feet[1]);
  assert.ok(on[0] < foot.f && on[0] + 0.115 > foot.f && Math.abs(on[2] - 2 * foot.h) < 0.005, "the sole on the ball");
  for (const move of ["kick", "stop"]) for (const at of [null, { f: NaN, l: 0, h: 1 }, { h: 1 }]) assert.deepEqual(plain(bodyMoves.goal(move, { k: 0.45, at })), plain(bodyMoves.goal(move, { k: 0.45 })), "a point that is not a number is ignored");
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

for (const mode of ["throw", "kick"]) {
  test(`the groups' state tells both hands, the move and the last catch as plain data, with nothing drawn (${mode})`, () => {
    const w = game(() => true, { mode });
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
    const own = mode === "throw" ? ["throw", "catch", "ready", "rest", null] : ["kick", "stop", "ready", "rest", null];
    assert.ok(own.every((move) => moves.has(move)), [...moves].join(", "));
    if (mode === "throw") assert.ok(caught && w.g.members.some((m) => m.id === caught.by) && caught.at > 0 && caught.at <= w.t);
    else assert.equal(caught, null, "a kick stopped is not a catch");
  });
}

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

// Every kind of figure the scene draws, as canvas calls. The digests below: standing, recorded from the code before #668;
// walking and jogging, recorded with the steps of #703 (the feet where they stand on the sand from the first stride, a
// jogger's lift by its speed), which that code did not draw.
const PACES = { standing: [[0, "walk"]], moving: [[60, "walk"], [220, "jog"]] };
function digest(paces, extra = {}) {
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
    for (const [speed, style] of PACES[paces]) {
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
const BEFORE = { standing: "f90623e85589008f00bd7ff35d922f5c5c19c34c2fb236cc183a198dcdbf0e9a", moving: "fe9e4519549e2354fccc76a24e8d87b5ec93944a0ec08ab8e00253ba72e148c9" };

test("without `body` every figure is drawn exactly as before it (#668), and so with a body of amount 0", () => {
  for (const [paces, drawn] of Object.entries(BEFORE)) {
    assert.equal(digest(paces), drawn, paces);
    assert.equal(digest(paces, { body: { amount: 0, hands: { 1: [0.3, 0, 0.9] }, lean: 1, lie: 1 } }), drawn, `${paces}, a body of amount 0`);
  }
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
