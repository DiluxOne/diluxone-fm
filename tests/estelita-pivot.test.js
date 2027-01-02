// Estelita turning on the spot steps round (#707): a paw on the sand stays where it is while her body turns over it,
// one diagonal pair at a time lifts and swings, and the last steps leave her standing. Read from what she draws: her
// four white toes, the only ellipses of radius 2.8 in depth (scene/estelita.js `toes`).
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const DT = 1 / 30;
const H0 = -1.1; // the way she faces at first
const SPOT = [700, 600];
const MOVING = 0.35; // units a frame (about 0.07 m/s): a paw that moves more is not planted
const rad = (deg) => (deg * Math.PI) / 180;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const ORDERS = [];
(function permute(head, rest) {
  if (!rest.length) ORDERS.push(head);
  rest.forEach((n, i) => permute([...head, n], rest.filter((_, j) => j !== i)));
})([], [0, 1, 2, 3]);

// An Estelita settled at SPOT facing H0, driven frame by frame. frame() gives her toes as [x, y] in her units on
// screen, from the point they started from, each always the same paw (the least way for the four together, so a paw that stays is never
// taken for one that swings past it).
function scene(files = ["estelita.js"]) {
  const FM = load(files);
  const { K, scaleAt } = FM.estelita;
  const dog = FM.estelita.create({ random: seeded(7) });
  const visitor = (phi, extra) => ({ kind: "visit", id: "v", x: SPOT[0] + 200 * Math.cos(phi), y: SPOT[1] + K * 200 * Math.sin(phi), spot: SPOT, gait: "trot", still: "stand", face: phi, wake: true, ...extra });
  const world = { interest: visitor(H0), person: null, t: 0 };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, life: { interest: () => world.interest, sights: () => ({ gull: null, person: world.person }) } };
  let drawn = [];
  const ctx = fakeContext({ ellipse: (x, y, rx, ry, rot) => ry === 2.8 && rot === 0 && drawn.push([x, y]) });
  let last = null;
  const gone = () => [dog.sample().x - SPOT[0], dog.sample().y - SPOT[1]].map((d) => d / scaleAt(SPOT[1])); // from SPOT, her units
  const frame = () => {
    world.t += DT * 1000;
    dog.update(DT, world.t, env);
    drawn = [];
    dog.draw(ctx, world.t, env);
    assert.equal(drawn.length, 4, "her four toes are drawn");
    const [dx, dy] = gone();
    const toes = drawn.map(([x, y]) => [x + dx, y + dy]);
    if (last) {
      const cost = (order) => order.reduce((sum, j, k) => sum + Math.hypot(toes[j][0] - last[k][0], toes[j][1] - last[k][1]), 0);
      const best = ORDERS.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      last = best.map((j) => toes[j]);
    } else last = toes;
    return last;
  };
  for (let i = 0; i < 150; i++) frame();
  return { dog, world, frame, visitor, gone, K };
}

// Runs n frames: how far each paw moves in each, on the sand or (`body`) from her, and the longest each keeps moving,
// in seconds.
function watch(s, n, body = false) {
  const paws = () => {
    const toes = s.frame();
    const [dx, dy] = body ? s.gone() : [0, 0];
    return toes.map((p) => [p[0] - dx, p[1] - dy]);
  };
  let prev = paws();
  const moved = [];
  for (let i = 0; i < n; i++) {
    const now = paws();
    moved.push(now.map((p, k) => Math.hypot(p[0] - prev[k][0], p[1] - prev[k][1])));
    prev = now;
  }
  const longest = [0, 1, 2, 3].map((k) => {
    let run = 0;
    return moved.reduce((best, m) => Math.max(best, (run = m[k] > MOVING ? run + 1 : 0)), 0) * DT;
  });
  return { moved, longest, toes: prev };
}

// Every paw is where she stands on it, facing the way she faces now (toes: as drawn, from her).
function assertStanding(s, toes) {
  const heading = s.dog.sample().heading;
  for (const [f, l] of [[36, 8], [30, -8], [-37, 9], [-31, -9]]) {
    const x = f * Math.cos(heading) - l * Math.sin(heading);
    const y = -2.3 + s.K * (f * Math.sin(heading) + l * Math.cos(heading));
    const off = Math.min(...toes.map((p) => Math.hypot(p[0] - x, p[1] - y)));
    assert.ok(off < 1.5, `a paw in its standing place at the end, ${off.toFixed(2)} units off`);
  }
}

for (const deg of [30, 90, -90, 180]) {
  test(`turning ${deg}° on the spot she steps: no paw slides, one pair at a time, and she ends standing`, () => {
    const s = scene();
    const from = s.dog.sample().heading;
    s.world.interest = s.visitor(H0 + rad(deg));
    const { moved, longest, toes } = watch(s, 120);
    assert.ok(Math.abs(wrap(s.dog.sample().heading - from)) > Math.abs(rad(deg)) - 0.3, "she turned");
    assert.ok(Math.max(...longest) <= 0.24, `each paw moves a step at a time: ${longest.map((x) => x.toFixed(2))} s`);
    assert.ok(Math.max(...moved.flat()) > 2, "and it does step");
    // Steps, not a shuffle: after each pair lands her four paws are down for a beat before the other goes.
    // (At the top of a small step a paw may hang for a frame: still the same step.)
    const steps = [];
    for (const [i, m] of moved.entries()) {
      const up = m.flatMap((d, k) => (d > MOVING ? [k] : []));
      if (!up.length) continue;
      const last = steps.at(-1);
      if (last && i - last.end <= 2) Object.assign(last, { end: i, paws: new Set([...last.paws, ...up]) });
      else steps.push({ start: i, end: i, paws: new Set(up) });
    }
    for (const [i, step] of steps.entries()) {
      assert.equal(step.paws.size, 2, `frame ${step.start}: one pair steps`);
      if (i) assert.ok(step.start - steps[i - 1].end > 3, `frame ${step.start}: a pair goes before the other has stood`);
    }
    assertStanding(s, toes);
  });
}

// What she may do next, in the middle of a turn: the paws on the sand go into it with no jump.
const NEXT = {
  "a walk": (s) => s.visitor(H0 + rad(180), { spot: [SPOT[0] - 180, SPOT[1] + 20], face: null }),
  "a sit": (s) => s.visitor(s.dog.sample().heading, { still: "sit" }),
  "lying down": (s) => s.visitor(s.dog.sample().heading, { still: "down" }),
  "a play bow": (s) => s.visitor(s.dog.sample().heading, { still: "bow" }),
};
for (const [name, next] of Object.entries(NEXT)) {
  test(`from a turn into ${name} her paws never jump`, () => {
    for (let after = 3; after < 24; after++) {
      const s = scene();
      s.world.interest = s.visitor(H0 + rad(180));
      for (let i = 0; i < after; i++) s.frame();
      s.world.interest = next(s);
      const most = Math.max(...watch(s, 90, true).moved.flat());
      assert.ok(most < 12, `after ${after} frames of the turn a paw jumped ${most.toFixed(1)} units`);
    }
  });
}

test("pushed aside while she turns, further than her legs reach, her paws come along and she ends standing", () => {
  const s = scene();
  s.world.interest = s.visitor(H0 + rad(180));
  for (let i = 0; i < 10; i++) s.frame();
  s.dog.info().nudge(50, 0);
  s.world.interest = s.visitor(H0 + rad(180), { spot: [SPOT[0] + 50, SPOT[1]] });
  const { moved, toes } = watch(s, 120, true);
  assert.ok(Math.max(...moved.flat()) < 20, "they come along without a jump");
  assertStanding(s, toes);
});

test("looking far off on her own she turns to it in steps, as to a visitor", () => {
  const s = scene(["whims.js", "estelita.js"]);
  s.world.interest = null;
  s.world.person = [SPOT[0] + 40, SPOT[1]]; // she walks past them, then turns back to look
  s.dog.whim("look_far");
  while (s.dog.sample().whimPhase !== "look" && s.world.t < 60000) s.frame();
  const from = s.dog.sample().heading;
  const { longest } = watch(s, 60);
  assert.ok(Math.abs(wrap(s.dog.sample().heading - from)) > 0.5, `she turned to look, ${wrap(s.dog.sample().heading - from).toFixed(2)} rad`);
  assert.ok(Math.max(...longest) <= 0.24, `each paw moves a step at a time: ${longest.map((x) => x.toFixed(2))} s`);
});
