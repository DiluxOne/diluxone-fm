const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers/scene-sandbox.js");

function person(FM) {
  const look = { ...FM.human.randomLook(() => 0.4, false), H: 1.75 / FM.estelita.UNIT_M };
  return FM.human.create(look);
}

// Signed distance (her units) of the knee ahead of the hip–ankle line, in the walking direction.
function kneeAhead(hipF, hipH, ft) {
  const t = (ft.knee[1] - hipH) / (ft.ankle[1] - hipH);
  return ft.knee[0] - (hipF + (ft.ankle[0] - hipF) * t);
}

test("knees bend forward, never backward: walking, jogging, crouching and sitting", () => {
  const FM = load(["estelita.js", "human.js"]);
  const cases = [
    ["walk", 1.2, {}],
    ["jog", 2.8, {}],
    ["walk", 0, { crouch: 1 }],
    ["walk", 0, { sit: 1 }],
  ];
  for (const [style, ms, pose] of cases) {
    const p = person(FM);
    const speed = ms / FM.estelita.UNIT_M;
    for (let i = 0; i < 90; i++) p.step(1 / 30, speed, style);
    const stride = p.strideFor(Math.max(speed, 1));
    for (let k = 0; k < 40; k++) {
      const { feet, hipH, hipF } = p.legs(pose);
      for (const ft of feet) {
        const ahead = kneeAhead(hipF, hipH, ft);
        assert.ok(ahead > -0.01, `${style} ${JSON.stringify(pose)} phase ${p.phase.toFixed(2)}: knee ${ahead.toFixed(2)} behind the leg line`);
      }
      if (speed > 0) p.step(stride / (40 * speed), speed, style);
    }
  }
});

test("a walking foot is planted in stance: it moves back exactly as far as the body goes forward", () => {
  const FM = load(["estelita.js", "human.js"]);
  const H = 1.75 / FM.estelita.UNIT_M;
  const stride = 0.8 * H;
  const duty = 0.6;
  for (let q = 0.02; q < duty - 0.05; q += 0.05) {
    const a = FM.human.foot(q, stride, duty, H, false);
    const b = FM.human.foot(q + 0.01, stride, duty, H, false);
    assert.ok(Math.abs(a[0] - b[0] - stride * 0.01) < 1e-9, `phase ${q.toFixed(2)}`);
  }
});

// Every action and every heading: the knee sits in front of the hip–ankle line along the direction the pelvis
// faces, on screen too, and the torso never twists more than 30° away from the pelvis.
test("knees point where the pelvis faces, and the torso follows the pelvis, in every action and heading", () => {
  const FM = load(["estelita.js", "human.js"]);
  const walk = 1.2 / FM.estelita.UNIT_M;
  const actions = {
    walk: { style: "walk", speed: walk, o: {} },
    jog: { style: "jog", speed: 2.8 / FM.estelita.UNIT_M, o: {} },
    approach: { style: "walk", speed: walk * 0.3, o: {} },
    stop: { style: "walk", speed: 0, o: {} },
    greet: { style: "walk", speed: 0, o: { wave: 1 } },
    wave: { style: "walk", speed: walk * 0.5, o: { wave: 1 } },
    crouch: { style: "walk", speed: 0, o: { crouch: 1 } },
    pet: { style: "walk", speed: 0, o: { crouch: 1, pet: 0.4 } },
    chair: { style: "walk", speed: 0, o: { sit: 1, prop: "chair" } },
    leave: { style: "walk", speed: walk, o: { wave: 0.3 } },
    turnaround: { style: "walk", speed: 0, turn: 2.4, o: {} },
  };
  const headings = Array.from({ length: 16 }, (_, i) => -Math.PI + (i * Math.PI) / 8);
  for (const [name, a] of Object.entries(actions)) {
    const p = person(FM);
    // On the spot they turn in steps (#703): the legs are told which way they face.
    let facing = 0;
    const advance = (dt) => p.step(dt, a.speed, a.style, a.turn && { heading: (facing += a.turn * dt), x: 600, y: 600, s: 1 });
    for (let i = 0; i < 60; i++) advance(1 / 30);
    for (let k = 0; k < 24; k++) {
      const L = p.legs(a.o);
      assert.ok(Math.abs(L.shoulderYaw - L.pelvisYaw) <= Math.PI / 6, `${name}: torso twisted ${(L.shoulderYaw - L.pelvisYaw).toFixed(2)} rad`);
      for (const heading of headings) {
        const pelvis = heading + L.pelvisYaw;
        const facing = [Math.cos(pelvis), Math.sin(pelvis) * FM.human.K];
        for (const ft of L.feet) {
          // In the body's own side view.
          assert.ok(kneeAhead(L.hipF, L.hipH, ft) > -0.01, `${name} heading ${heading.toFixed(2)}: knee behind`);
          // On screen: the knee's offset from the hip–ankle line goes along the pelvis facing vector.
          const t = (ft.knee[1] - L.hipH) / (ft.ankle[1] - L.hipH);
          const lineF = L.hipF + (ft.ankle[0] - L.hipF) * t;
          const k = FM.human.project(ft.knee[0], 0, ft.knee[1], pelvis);
          const q = FM.human.project(lineF, 0, ft.knee[1], pelvis);
          const along = (k[0] - q[0]) * facing[0] + (k[1] - q[1]) * facing[1];
          assert.ok(along > -1e-6, `${name} heading ${heading.toFixed(2)}: knee points away from where the pelvis faces`);
        }
      }
      advance(1 / 30 * 4);
    }
  }
});

// Hands and arms: every pose draws both hands, and nobody holds their arms out straight and level like a
// zombie (only a brief gesture may pass through that).
const POSES = {
  walk: { style: "walk", ms: 1.2, o: {} },
  jog: { style: "jog", ms: 2.8, o: {} },
  stand: { style: "walk", ms: 0, o: {} },
  wait: { style: "walk", ms: 0, o: { wave: 0.4 } },
  wave: { style: "walk", ms: 0, o: { wave: 1 } },
  pet: { style: "walk", ms: 0, o: { crouch: 1 } },
  chair: { style: "walk", ms: 0, o: { sit: 1, prop: "chair", dogNear: true } },
  mate: { style: "walk", ms: 1.0, o: { prop: "mate" } },
  carryChair: { style: "walk", ms: 1.0, o: { prop: "chair" } },
  leash: { style: "walk", ms: 1.0, o: { holdOut: true } },
  flashlight: { style: "walk", ms: 1.0, o: { prop: "flashlight" } },
};

function zombie(arm) {
  const u = [arm.E[0] - arm.S[0], arm.E[1] - arm.S[1], arm.E[2] - arm.S[2]];
  const f = [arm.W[0] - arm.E[0], arm.W[1] - arm.E[1], arm.W[2] - arm.E[2]];
  const lu = Math.hypot(...u);
  const lf = Math.hypot(...f);
  const bend = Math.acos(Math.max(-1, Math.min(1, (u[0] * f[0] + u[1] * f[1] + u[2] * f[2]) / (lu * lf))));
  const level = (v, l) => Math.abs(v[2]) / l < 0.4;
  return bend < 0.35 && level(u, lu) && level(f, lf);
}

test("every pose draws both hands, and arms never stay out straight and level", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const ctx = fakeContext();
  for (const [name, pose] of Object.entries(POSES)) {
    const p = person(FM);
    const speed = pose.ms / FM.estelita.UNIT_M;
    let run = 0;
    let longest = 0;
    let flagged = 0;
    let samples = 0;
    for (let i = 0; i < 30 * 90; i++) {
      const time = i / 30;
      p.step(1 / 30, speed, pose.style);
      const o = { heading: 0.4, light: 1, time, waveT: time, pet: time * 1.3, ...pose.o };
      if (i % 3 === 0) {
        p.draw(ctx, o);
        assert.equal(p.handsDrawn, 2, `${name}: hands drawn`);
        const chains = p.arms(o);
        assert.equal(chains.length, 2);
        // Only a wave lifts the elbow above the shoulder (carrying the chair keeps it down).
        if (!["wave", "wait", "chair"].includes(name)) {
          for (const c of chains) assert.ok(c.E[2] <= c.S[2], `${name}: elbow above the shoulder`);
        }
        const bad = chains.some(zombie);
        samples++;
        if (bad) {
          flagged++;
          run += 0.1;
          longest = Math.max(longest, run);
        } else run = 0;
      }
    }
    assert.ok(longest <= 1.5, `${name}: arms held out straight and level for ${longest.toFixed(1)} s`);
    assert.ok(flagged / samples <= 0.1, `${name}: arms out straight ${(100 * flagged / samples).toFixed(0)}% of the time`);
  }
});

// The chair timeline over 10 simulated minutes: the activities seen, in order, and the props held.
function chairRun(FM) {
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const p = person(FM);
  const seen = [];
  const held = new Set();
  for (let i = 0; i < 30 * 600; i += 3) {
    const o = { heading: 0.4, sit: 1, prop: "chair", time: i / 30, dogNear: i % 900 < 300 };
    p.draw(fakeContext(), o);
    if (p.activity && seen[seen.length - 1] !== p.activity) seen.push(p.activity);
    for (const c of p.arms(o)) if (c.holds) held.add(c.holds);
  }
  return { seen, held: [...held].sort() };
}

function checkChair(run) {
  const seen = new Set(run.seen);
  const held = new Set(run.held);
  for (const a of ["rest", "mate", "book", "phone", "armrest", "shade", "sunscreen"]) assert.ok(seen.has(a), `never ${a}`);
  for (const h of ["mate", "book", "phone", "bottle"]) assert.ok(held.has(h), `never held a ${h}`);
}

const CHAIR_SEED = 7;

function seededChair() {
  const { seeded } = require("./helpers/scene-sandbox.js");
  return load(["estelita.js", "human.js"], { random: seeded(CHAIR_SEED) });
}

test("on the beach chair she changes activities, with something in hand when it makes sense", () => {
  checkChair(chairRun(seededChair()));
});

test("the chair run is deterministic with a seed: 50 runs see the same activities and props", () => {
  const first = chairRun(seededChair());
  for (let k = 0; k < 50; k++) assert.deepEqual(chairRun(seededChair()), first, `run ${k}`);
});

test("an activity missing from the chair list fails the chair check by its name", () => {
  const FM = seededChair();
  assert.ok(Array.isArray(FM.human.SEATED), "FM.human.SEATED");
  FM.human.SEATED.splice(FM.human.SEATED.indexOf("armrest"), 1);
  assert.throws(() => checkChair(chairRun(FM)), { name: "AssertionError", message: "never armrest" });
});

test("a look from the chat is drawn as said; skin tone is never touched", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { seeded, fakeContext } = require("./helpers/scene-sandbox.js");
  const plain = FM.human.randomLook(seeded(3), false);
  const look = FM.human.lookFrom({ hair: "black", hat: "cap", glasses: true, beard: true, top_color: "red", build: "wide" }, seeded(3), false);
  assert.equal(look.hair, FM.human.LOOK.hair.black);
  assert.notEqual(look.hairStyle, "bald");
  assert.equal(look.hat, "cap");
  assert.equal(look.glasses, true);
  assert.equal(look.beard, true);
  assert.equal(look.top, FM.human.LOOK.colors.red);
  assert.equal(look.bulk, FM.human.LOOK.build.wide);
  assert.equal(look.skin, plain.skin);
  assert.equal(FM.human.lookFrom({ hair: "bald", hat: "beanie" }, seeded(4), false).hairStyle, "bald");
  assert.ok([FM.human.LOOK.hair.grey, FM.human.LOOK.hair.white].includes(FM.human.lookFrom({ age: "older" }, seeded(4), false).hair));
  FM.human.create(look).draw(fakeContext(), { heading: 0.4, light: 1 });
});

test("crouched to pet her, one hand reaches her head and the other rests on the knee, from every side", () => {
  const FM = load(["estelita.js", "human.js"]);
  const U = FM.estelita.UNIT_M;
  for (const heading of [0, Math.PI, 0.5, Math.PI - 0.5, -0.5, Math.PI + 0.5, 1.2, Math.PI - 1.2]) {
    const p = person(FM);
    const reach = [0.65 / U, 0.05 / U, 0.6 / U];
    const o = { heading, light: 1, crouch: 1, pet: 0, reach, time: 1 };
    const chains = p.arms(o);
    const near = Math.cos(heading) >= 0 ? 1 : -1;
    const petting = chains.find((c) => c.side === near);
    const other = chains.find((c) => c.side !== near);
    const gap = Math.hypot(petting.W[0] - reach[0], petting.W[1] - reach[1], petting.W[2] - (reach[2] + 0.03 * p.look.H)) * U;
    assert.ok(gap < 0.15, `heading ${heading.toFixed(2)}: hand ${gap.toFixed(2)} m from her head`);
    const knee = p.legs(o).feet.find((f) => f.side === other.side).knee;
    const toKnee = Math.hypot(other.W[0] - knee[0], other.W[2] - knee[1]) * U;
    assert.ok(toKnee < 0.12, `heading ${heading.toFixed(2)}: other hand ${toKnee.toFixed(2)} m from the knee`);
  }
});

// #309: the chair visitor's beach chair, as a timeline: carried, set on the sand, opened, folded, picked up.
function chairWalker(FM) {
  const p = person(FM);
  const speed = 1.2 / FM.estelita.UNIT_M;
  for (let i = 0; i < 30; i++) p.step(1 / 30, speed, "walk");
  return { p, speed };
}

test("a chair visitor walking carries the folded chair, drawn in the hand every frame", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  assert.equal(typeof FM.human.chairPose, "function", "FM.human.chairPose");
  for (const chair of [null, { settleAt: null, standAt: null }, { settleAt: 5000, standAt: null }]) {
    const pose = FM.human.chairPose(chair, 1000);
    assert.equal(pose.state, "carried");
    assert.equal(pose.inHand, true);
    assert.equal(pose.onSand, false);
    assert.equal(pose.open, 0);
    assert.equal(pose.canWalk, true);
    assert.equal(pose.canSit, false);
  }
  const { p, speed } = chairWalker(FM);
  for (let i = 0; i < 90; i++) {
    p.step(1 / 30, speed, "walk");
    const o = { heading: 0.4, light: 1, time: i / 30, prop: "chair", chairInHand: true, chairOpen: 0 };
    p.draw(fakeContext(), o);
    assert.deepEqual({ ...p.chairDrawn }, { inHand: true, open: 0 }, `frame ${i}`);
    assert.equal(p.arms(o).find((c) => c.side === -1).holds, "foldedChair", `frame ${i}`);
  }
});

test("on arriving, the chair is set on the sand and opens over more than a second before they sit", () => {
  const FM = load(["estelita.js", "human.js"]);
  assert.equal(typeof FM.human.chairPose, "function", "FM.human.chairPose");
  const settleAt = 10000;
  const chair = { settleAt, standAt: null };
  const order = ["carried", "setting", "unfolding", "open"];
  const states = [];
  let last = null;
  let rising = null;
  let opened = null;
  for (let t = settleAt - 500; t < settleAt + 4000; t += 1000 / 30) {
    const pose = FM.human.chairPose(chair, t);
    if (states[states.length - 1] !== pose.state) states.push(pose.state);
    if (last) {
      assert.ok(pose.open >= last.open, `t=${Math.round(t - settleAt)} ms: open ${last.open} → ${pose.open}`);
      assert.ok(pose.open - last.open <= 0.1, `t=${Math.round(t - settleAt)} ms: open jumps ${last.open.toFixed(2)} → ${pose.open.toFixed(2)}`);
    }
    if (pose.open > 0 && rising === null) rising = t;
    if (pose.open === 1 && opened === null) opened = t;
    assert.equal(pose.canSit, pose.open === 1, `t=${Math.round(t - settleAt)} ms: canSit with open ${pose.open}`);
    assert.equal(pose.canWalk, pose.state === "carried");
    assert.equal(pose.onSand, !pose.inHand);
    last = pose;
  }
  assert.deepEqual(states, order);
  assert.ok(opened - rising >= 1000, `opened over ${Math.round(opened - rising)} ms`);
  assert.ok(opened - settleAt <= 2500, `open ${Math.round(opened - settleAt)} ms after stopping`);
  // While it is set down and opening it is on the sand, in the hand only at first.
  assert.equal(FM.human.chairPose(chair, settleAt + 50).inHand, true);
  assert.equal(FM.human.chairPose(chair, settleAt + FM.human.CHAIR_MS.set + 10).onSand, true);
});

test("a chair on the sand is drawn whole at every opening, never faded in", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const p = person(FM);
  // The chair adds no transparency of its own: the same alpha changes as the person drawn without it.
  const alphaSets = (o) => {
    const sets = [];
    let alpha = 1;
    const ctx = fakeContext();
    const spy = new Proxy({}, {
      get: (_, key) => (key === "globalAlpha" ? alpha : ctx[key]),
      set(_, key, v) {
        if (key === "globalAlpha") sets.push((alpha = v));
        return true;
      },
    });
    p.draw(spy, { heading: 0.4, light: 1, time: 1, ...o });
    return sets;
  };
  const bare = alphaSets({});
  for (const open of [0, 0.25, 0.5, 1]) {
    const o = { prop: "chair", chairInHand: false, chairOpen: open };
    assert.deepEqual(alphaSets(o), bare, `open ${open}`);
    assert.deepEqual({ ...p.chairDrawn }, { inHand: false, open });
    assert.equal(p.arms({ heading: 0.4, ...o }).find((c) => c.side === -1).holds, null);
  }
});

test("on leaving, the chair is folded, picked up and carried, and only then do they walk", () => {
  const FM = load(["estelita.js", "human.js"]);
  assert.equal(typeof FM.human.chairPose, "function", "FM.human.chairPose");
  const chair = { settleAt: 0, standAt: 60000 };
  const states = [];
  let last = null;
  let closed = null;
  for (let t = chair.standAt - 500; t < chair.standAt + 4000; t += 1000 / 30) {
    const pose = FM.human.chairPose(chair, t);
    if (states[states.length - 1] !== pose.state) states.push(pose.state);
    if (last) {
      assert.ok(pose.open <= last.open, `t=${Math.round(t - chair.standAt)} ms: open ${last.open} → ${pose.open}`);
      assert.ok(last.open - pose.open <= 0.1, `t=${Math.round(t - chair.standAt)} ms: open drops ${last.open.toFixed(2)} → ${pose.open.toFixed(2)}`);
    }
    if (pose.open === 0 && closed === null) closed = t;
    assert.equal(pose.canWalk, pose.state === "carried", `t=${Math.round(t - chair.standAt)} ms: canWalk in ${pose.state}`);
    if (t >= chair.standAt) assert.equal(pose.canSit, false);
    assert.equal(pose.onSand, !pose.inHand);
    last = pose;
  }
  assert.deepEqual(states, ["open", "folding", "picking", "carried"]);
  assert.ok(closed - chair.standAt >= 1000, `folded over ${Math.round(closed - chair.standAt)} ms`);
  assert.equal(last.inHand, true);
  assert.equal(last.open, 0);
});

// Issue #311: a greeting is a short gesture (1–3 s), never a long waving.
test("a greeting gesture lasts at most 3 s and then stops", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { seeded } = require("./helpers/scene-sandbox.js");
  assert.equal(typeof FM.human.greeting, "function", "FM.human.greeting makes a gesture plan");
  assert.equal(typeof FM.human.gestureAt, "function", "FM.human.gestureAt says where a gesture is");
  const rnd = seeded(11);
  for (let i = 0; i < 200; i++) {
    const now = i * 7.3;
    const g = FM.human.greeting(rnd, now);
    assert.ok(g.start >= now && g.start <= now + 0.6, `start ${g.start - now}`);
    assert.ok(g.duration >= 1 && g.duration <= 3, `duration ${g.duration}`);
    assert.equal(FM.human.gestureAt(g, g.start - 0.01).amount, 0, "nothing before it starts");
    assert.ok(FM.human.gestureAt(g, g.start + g.duration / 2).amount > 0.9, "held in the middle");
    assert.equal(FM.human.gestureAt(g, g.start + g.duration + 1e-6).amount, 0, "over at its end");
    assert.equal(FM.human.gestureAt(g, g.start + g.duration + 5).amount, 0, "still over later");
  }
});

test("a seated person waving at her raises the hand for at most 3 s", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { fakeContext } = require("./helpers/scene-sandbox.js");
  const p = person(FM);
  let run = 0;
  let longest = 0;
  let waves = 0;
  const dt = 1 / 30;
  for (let i = 0; i < 30 * 900; i++) {
    const o = { heading: 0.4, sit: 1, prop: "chair", time: i * dt, dogNear: true };
    if (i % 3 === 0) p.draw(fakeContext(), o);
    const right = p.arms(o).find((c) => c.side === 1);
    const up = p.activity === "wave" && right.W[2] > right.S[2];
    if (p.activity === "wave") waves++;
    run = up ? run + dt : 0;
    longest = Math.max(longest, run);
  }
  assert.ok(waves > 0, "she waved at some point");
  assert.ok(longest <= 3, `hand up waving for ${longest.toFixed(1)} s`);
});

test("two greetings from the same stream never wave in sync", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { seeded } = require("./helpers/scene-sandbox.js");
  assert.equal(typeof FM.human.greeting, "function", "FM.human.greeting makes a gesture plan");
  const rnd = seeded(7);
  for (let i = 0; i < 50; i++) {
    const a = FM.human.greeting(rnd, 10);
    const b = FM.human.greeting(rnd, 10);
    assert.notEqual(a.phase, b.phase, "same phase");
    assert.notEqual(a.speed, b.speed, "same speed");
    const at = 10.6 + 0.5;
    assert.notEqual(FM.human.gestureAt(a, at).swing, FM.human.gestureAt(b, at).swing, "same swing at the same instant");
  }
});

test("greetings vary: a wave, a raised hand or a nod, each drawn differently", () => {
  const FM = load(["estelita.js", "human.js"]);
  const { seeded } = require("./helpers/scene-sandbox.js");
  assert.equal(typeof FM.human.greeting, "function", "FM.human.greeting makes a gesture plan");
  const rnd = seeded(21);
  const kinds = new Map();
  for (let i = 0; i < 200; i++) {
    const g = FM.human.greeting(rnd, i * 5);
    kinds.set(g.kind, (kinds.get(g.kind) || 0) + 1);
  }
  assert.ok(kinds.size > 1, "more than one kind of gesture");
  for (const k of ["wave", "raise", "nod"]) assert.ok(kinds.get(k) > 0, `never a ${k}`);
  assert.ok(kinds.get("wave") > kinds.get("raise") && kinds.get("raise") > kinds.get("nod"), JSON.stringify([...kinds]));
  // A raised hand is held still; a wave swings; a nod leaves the arm down.
  const p = person(FM);
  const hand = (kind, time) => {
    const gesture = { kind, start: 0, duration: 3, speed: 9, phase: 0 };
    return p.arms({ heading: 0.4, wave: 1, gesture, time }).find((c) => c.side === 1);
  };
  const spread = (kind) => {
    const ys = [0.6, 0.8, 1, 1.2, 1.4].map((time) => hand(kind, time).W[1]);
    return Math.max(...ys) - Math.min(...ys);
  };
  assert.ok(spread("wave") > 0.02 * p.look.H, "a wave swings");
  assert.ok(spread("raise") < 1e-9, "a raised hand holds still");
  assert.ok(hand("raise", 1).W[2] > hand("raise", 1).S[2], "a raised hand is up");
  assert.ok(hand("nod", 1).W[2] < hand("nod", 1).S[2], "a nod leaves the arm down");
});

// #554 C7: a jogger's gait follows its speed, never its style alone. Slowed to a walk (held behind someone), its
// pose and steps are a walk's within 1 s with the planted foot fixed on the ground, and it jogs again once free.
test("C7: a jogger slowed to a walk walks within 1 s, its planted feet never slide, and jogs again at a jogging pace", () => {
  const FM = load(["estelita.js", "human.js"]);
  const U = FM.estelita.UNIT_M;
  const dt = 1 / 30;
  const p = person(FM);
  for (let i = 0; i < 90; i++) p.step(dt, 2.8 / U, "jog", 0);
  assert.ok(p.jog > 0.95, `jogging at 2.8 m/s, jog weight ${Number(p.jog).toFixed(2)}`);
  // Slowed over half a second to 1.0 m/s, then walked on: the planted feet, frame to frame, sweep back exactly the
  // ground the body covers.
  let slide = 0;
  let covered = 0;
  let walkedAt = null;
  let prev = p.legs({}).feet.map((f) => ({ f: f.f, lift: f.lift }));
  for (let i = 0; i < 120; i++) {
    const ms = Math.max(1.0, 2.8 - (1.8 * i) / 15);
    p.step(dt, ms / U, "jog", 0);
    const feet = p.legs({}).feet;
    for (let k = 0; k < 2; k++) {
      if (feet[k].lift === 0 && prev[k].lift === 0 && feet[k].f <= prev[k].f + 1e-9) slide += Math.abs(feet[k].f - prev[k].f + (ms / U) * dt) * U;
    }
    covered += ms * dt;
    prev = feet.map((f) => ({ f: f.f, lift: f.lift }));
    if (walkedAt === null && ms <= 1.6 && i >= 0) walkedAt = i; // a walking speed from this frame on
    if (walkedAt !== null && i - walkedAt === 30) assert.ok(p.jog < 0.1, `1 s after slowing to a walk, jog weight ${Number(p.jog).toFixed(2)}`);
  }
  assert.ok(p.jog < 0.05, `walking, jog weight ${Number(p.jog).toFixed(2)}`);
  const walking = p.strideFor(1.0 / U) * U;
  // A walk's full cycle (two steps) at 1 m/s, never a jog's long one (about 1.7 m at that speed).
  assert.ok(walking < 1.3, `a walk's stride at 1 m/s: ${walking.toFixed(2)} m`);
  assert.ok(slide < 0.03 * covered, `planted feet slid ${(100 * slide).toFixed(1)} cm over ${covered.toFixed(1)} m`);
  // Free again: it runs.
  for (let i = 0; i < 30; i++) p.step(dt, Math.min(2.8, 1.0 + (1.8 * i) / 15) / U, "jog", 0);
  assert.ok(p.jog > 0.9, `back at a jogging pace, jog weight ${Number(p.jog).toFixed(2)}`);
  // A walker never jogs, however fast it goes.
  const w = person(FM);
  for (let i = 0; i < 90; i++) w.step(dt, 2.8 / U, "walk", 0);
  assert.equal(w.jog, 0);
});
