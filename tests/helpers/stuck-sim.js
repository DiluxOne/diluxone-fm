// The stuck harness of tests/stuck.test.js (#368), shared with its six-hour runs, each seed in a file of its own
// (tests/stuck-busy-day-*.test.js, tests/stuck-live-day-*.test.js, #407).
const assert = require("node:assert/strict");
// The harness: a long, sped-up run of the beach, Estelita, the beach's life, the pier's piles, the fetch ball and her
// dog friends, loaded in the scene sandbox with a seeded random and no drawing. It watches every person, dog and
// Estelita and measures how long each one stands within MOVE_PX of where it was while its state says it moves:
// - a person or a dog on its walk: want > 0 (giveWay's walker);
// - a friend's dog at play: still short of where its routine sends it (goalFar, meters, from scene/friends.js);
// - Estelita: the beach sends her somewhere (a friend's routine, a visit, the fetch ball) she has not reached.
const { load, seeded } = require("./scene-sandbox.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const MOVE_PX = 6;
const GOING_M = 0.5; // Estelita this far from the spot the beach gives her is on her way there

// A ground distance in meters between two screen points.
function meters(FM, a, b) {
  const p = FM.space.toGround(a[0], a[1]);
  const q = FM.space.toGround(b[0], b[1]);
  return Math.hypot(p.X - q.X, p.Z - q.Z);
}

// Is Estelita on her way somewhere the beach sent her?
function herGoing(FM, life, her) {
  const it = life.interest(her.x, her.y);
  if (!it || it.kind !== "visit" || !it.spot || it.id === "crowd") return false;
  return meters(FM, [her.x, her.y], it.spot) > GOING_M;
}

// options:
// - seconds: scene time to run; step: seconds per frame (1/15).
// - seed, density (1), period ("day"), estelita: her state, or a function of the scene time (ms) returning one.
// - beach: the real scene/beach.js (its dune by the pier) in place of the sandbox's stub.
// - schedule: [{ at: seconds, run(sim) }], things to do along the way (visits, friends, a placement).
// - setup(sim): once, before the first frame.
// - onFrame(sim): every frame, after the beach moved.
// Returns { stuck: [{ who, kind, seconds, x, y, at }] (every stand of more than `report` seconds), longest (s per
// kind), events (the activity feed), sim }.
function simulate(options) {
  // The scene's few unseeded draws (scene/human.js, through the sandbox's shared Math) are seeded too, for the run:
  // the same seed, the same beach, run after run.
  const random = Math.random;
  Math.random = seeded((options.seed || 1) + 7919);
  try {
    return run(options);
  } finally {
    Math.random = random;
  }
}

function run(options) {
  const o = { step: 1 / 15, seed: 1, density: 1, period: "day", estelita: "watching_sea", schedule: [], report: 30, ...options };
  const FM = load(FILES, { beach: o.beach });
  const events = [];
  FM.activity = { emit: (e) => events.push(e) };
  const life = FM.life.create({ random: seeded(o.seed) });
  const dog = FM.estelita.create({ random: seeded(o.seed + 1) });
  FM.life.setDensity(o.density);
  const sim = { FM, life, dog, t: 0, step: o.step, env: null, her: null, events };
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: o.period === "night" ? 0.4 : 1, period: o.period, life, weather: { precipitation: 0, temperature: 20 } };
  sim.env = env;
  if (o.setup) o.setup(sim);
  const plan = [...o.schedule].sort((a, b) => a.at - b.at);
  const watch = new Map(); // key -> { x, y, since, kind }
  const stuck = [];
  const longest = {};
  const open = new Map(); // key -> the stand being measured
  const frames = Math.round(o.seconds / o.step);
  const close = (key) => {
    const s = open.get(key);
    if (!s) return;
    open.delete(key);
    if (s.seconds >= o.report) stuck.push(s);
  };
  for (let i = 0; i < frames; i++) {
    const t = i * o.step * 1000;
    sim.t = t;
    while (plan.length && plan[0].at * 1000 <= t) plan.shift().run(sim);
    env.estelita = typeof o.estelita === "function" ? o.estelita(t) : o.estelita;
    dog.update(o.step, t, env);
    const info = dog.info();
    sim.her = info;
    life.update(o.step, t, env, info);
    if (o.onFrame) o.onFrame(sim);
    // Who should be moving now, and where they are.
    const bodies = [];
    for (const e of life.entities) {
      if (e.kind !== "person" && e.kind !== "dog") continue;
      if (e.x < -40 || e.x > 1320) continue; // still walking in, or out of the frame
      const playing = e.kind === "dog" && e.friendSession && !e.leashed;
      const going = playing ? (e.goalFar || 0) > 0.25 : (e.want || 0) > 0;
      const kind = e.kind === "person" ? "person" : e.friendSession ? "friend" : "dog";
      bodies.push({ key: e.id, kind, x: e.x, y: e.y, going });
    }
    const her = dog.info();
    bodies.push({ key: "estelita", kind: "estelita", x: her.x, y: her.y, going: herGoing(FM, life, her) });
    const seen = new Set();
    for (const b of bodies) {
      seen.add(b.key);
      const w = watch.get(b.key);
      if (!b.going || !w || Math.hypot(b.x - w.x, b.y - w.y) > MOVE_PX) {
        watch.set(b.key, { x: b.x, y: b.y, since: t });
        close(b.key);
        continue;
      }
      const seconds = (t - w.since) / 1000;
      longest[b.kind] = Math.max(longest[b.kind] || 0, seconds);
      open.set(b.key, { who: b.key, kind: b.kind, seconds, x: Math.round(b.x), y: Math.round(b.y), at: Math.round(w.since / 1000) });
    }
    for (const key of [...watch.keys()]) {
      if (!seen.has(key)) {
        watch.delete(key);
        close(key);
      }
    }
  }
  for (const key of [...open.keys()]) close(key);
  return { stuck, longest, events, sim };
}

// Places Estelita at (x, y) on screen (through her nudge, as the beach pushes her).
function place(sim, x, y) {
  const her = sim.dog.info();
  her.nudge(x - her.x, y - her.y);
}

const HOUR = 3600;

// A long day at the beach: viewers' visits (fetch among them), friends' dogs (some meeting her at the left edge
// by the pier), people and dogs walking both ways, and Estelita's states one after another.
function busyDay(seed, hours) {
  const schedule = [];
  const visits = ["play", "greet", "treat", "pet"];
  for (let at = 60, i = 0; at < hours * HOUR; at += 420, i++) {
    if (i % 3 === 0) schedule.push({ at, run: (sim) => sim.FM.life.interaction({ kind: visits[(i / 3) % 4], name: "Ana" }) });
    else if (i % 3 === 1) {
      schedule.push({
        at,
        run: (sim) => {
          if (i % 2) place(sim, 70 + (i % 5) * 40, 520 + (i % 3) * 20);
          sim.FM.life.trigger("friend");
        },
      });
    } else schedule.push({ at, run: (sim) => ["leash", "person", "dog", "jogger"].forEach((k) => sim.FM.life.trigger(k)) });
  }
  const states = ["watching_sea", "trotting", "chasing_foam", "sitting"];
  return simulate({ seconds: hours * HOUR, seed, schedule, estelita: (t) => states[Math.floor(t / 900000) % states.length], report: 60 });
}

// The 2026-11-26 case: a friend's dog comes while Estelita stands at the left edge by the pier's first pile on
// the sand, and people, leashed dogs and joggers walk both ways through the piles. onFrame(sim, friendDog) runs
// every frame. x: where she stands (screen px), by default a step right of the pile.
function byThePier(seed, seconds, onFrame, x = null) {
  let pile = null;
  return simulate({
    seconds,
    seed,
    report: 20,
    setup: (sim) => {
      const piles = sim.FM.pier.near();
      pile = piles[piles.length - 1];
    },
    schedule: [
      { at: 1, run: (sim) => (place(sim, x === null ? pile.x + 40 : x, pile.y + 10), sim.FM.life.trigger("friend")) },
      ...[5, 20, 40, 60, 90, 120, 200, 300].map((at) => ({ at, run: (sim) => ["person", "person", "leash", "dog", "jogger"].forEach((k) => sim.FM.life.trigger(k)) })),
    ],
    onFrame: (sim) => {
      if (onFrame) onFrame(sim, sim.life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed) || null);
    },
  });
}

// #368: six hours of visits, friends' dogs and fetch (busyDay) for one seed: nobody stands still a minute.
function busyDayCheck(seed) {
  const out = busyDay(seed, 6);
  const kinds = new Set(out.events.map((e) => e.kind));
  for (const kind of ["visit", "friend", "person", "dog"]) assert.ok(kinds.has(kind), `seed ${seed}: no ${kind} all day`);
  assert.ok(out.events.some((e) => e.kind === "visit" && e.phase === "throw"), `seed ${seed}: no game of fetch`);
  assert.deepEqual(out.stuck, [], `seed ${seed}: stuck ${JSON.stringify(out.stuck)} (longest ${JSON.stringify(out.longest)})`);
  // The holds are broken where they happen: the watchdog is a last resort, rare.
  assert.ok((out.sim.life.stuck || 0) < 6, `seed ${seed}: the watchdog freed ${out.sim.life.stuck} in 6 h`);
}

// #391: the beach driven as the live page drives it (tests/helpers/live-day.js: the real beach with its dune by
// the pier, Estelita's state at every 5-minute pass, the hour of the day moving on into the night, the frame drawn,
// viewers' visits). On air the watchdog fired 25-46 times an hour: a friend's game that never ended (its ball on
// the dune's slope that no mouth and no hand could get to) kept the owner standing in the walkers' lane, and a
// walker held by them stood a minute, its give-up time starting over at every small step either took.
const { liveDay } = require("./live-day.js");

// How long each friend's visit lasted (s), the one still on at the end so far.
function friendVisits(out, spans) {
  return spans.concat(spans.open === null ? [] : [Math.round((out.sim.t - spans.open) / 1000)]);
}

// #606: a friend's game frozen on air while nobody was supposed to be walking. Every frame of a friend's play,
// outside `rest`: the longest stretch with both dogs within MOVE_PX of where they were, and the longest with their
// bodies closer than both footprints (keepApart's gap). Returns the frame's watcher; `.worst` holds both, with
// the routine and the time of each.
function playWatch() {
  const w = { still: null, overlap: null, worst: { still: 0, stillAt: null, overlap: 0, overlapAt: null } };
  w.frame = (sim) => {
    const fd = sim.life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
    const s = fd && fd.friendSession;
    const her = sim.her;
    if (!s || s.phase !== "play" || !s.routine || s.routine.name === "rest" || !her) {
      w.still = w.overlap = null;
      return;
    }
    const routine = s.routine.name;
    const t = sim.t;
    const st = w.still;
    if (!st || st.routine !== s.routine || Math.hypot(her.x - st.her[0], her.y - st.her[1]) > MOVE_PX || Math.hypot(fd.x - st.fr[0], fd.y - st.fr[1]) > MOVE_PX) {
      w.still = { routine: s.routine, since: t, her: [her.x, her.y], fr: [fd.x, fd.y] };
    } else if ((t - st.since) / 1000 > w.worst.still) {
      w.worst.still = (t - st.since) / 1000;
      w.worst.stillAt = { routine, at: Math.round(st.since / 1000), x: Math.round(fd.x), y: Math.round(fd.y) };
    }
    const gap = (her.r || sim.FM.space.FOOTPRINT.estelita) + fd.breed.withers * 0.7;
    if (meters(sim.FM, [her.x, her.y], [fd.x, fd.y]) >= gap) w.overlap = null;
    else if (!w.overlap) w.overlap = { since: t };
    else if ((t - w.overlap.since) / 1000 > w.worst.overlap) {
      w.worst.overlap = (t - w.overlap.since) / 1000;
      w.worst.overlapAt = { routine, at: Math.round(w.overlap.since / 1000) };
    }
  };
  return w;
}

// #391: six hours of the live beach for one seed: the watchdog resets twice at most. #606: outside `rest`, a
// friend's game never has both dogs still over 8 s, nor their bodies overlapping over 2 s.
// Returns the longest stretch (s) with a friend's visit on and the two dogs and the owner all without a visible
// movement (#611, dogMoved and ownerMoved on FM.life.friend.pose), with where it ended, and how long (s) it watched.
function liveDayCheck(seed) {
  const spans = [];
  spans.open = null;
  const play = playWatch();
  const still = { longest: 0, at: null, since: null, her: null, friend: null, owner: null, frames: 0 };
  const out = liveDay({
    seed,
    hours: 6,
    startHour: 14,
    onFrame: (sim) => {
      play.frame(sim);
      const f = sim.FM.life.friend;
      const pose = f && f.pose;
      if (!pose || !pose.owner) {
        still.since = null;
        still.her = still.friend = still.owner = null;
      } else {
        if (!still.her) Object.assign(still, { her: mover(dogMoved), friend: mover(dogMoved), owner: mover(ownerMoved) });
        still.frames++;
        const moved = still.her(pose.her) | still.friend(pose.friend) | still.owner(pose.owner);
        if (moved || still.since === null) still.since = sim.t;
        if (sim.t - still.since > still.longest * 1000) Object.assign(still, { longest: (sim.t - still.since) / 1000, at: { t: Math.round(sim.t / 1000), routine: f.routine, phase: f.phase } });
      }
      const on = Boolean(sim.FM.life.friend);
      if (on && spans.open === null) spans.open = sim.t;
      else if (!on && spans.open !== null) {
        spans.push(Math.round((sim.t - spans.open) / 1000));
        spans.open = null;
      }
    },
  });
  const kinds = new Set(out.events.map((e) => e.kind));
  for (const kind of ["visit", "friend", "person", "dog"]) assert.ok(kinds.has(kind), `seed ${seed}: no ${kind} all day`);
  assert.ok(out.events.some((e) => e.kind === "visit" && e.phase === "throw"), `seed ${seed}: no game of fetch`);
  assert.ok(out.events.some((e) => e.kind === "friend" && e.phase === "throw"), `seed ${seed}: no friend's ball`);
  const visits = friendVisits(out, spans);
  // Every friend's visit ends (the longest plans last about 12 minutes): a game that never ends is a pile.
  assert.ok(visits.every((v) => v < 1200), `seed ${seed}: friends' visits ${JSON.stringify(visits)} s`);
  assert.ok(out.sim.life.stuck <= 2, `seed ${seed}: the watchdog freed ${out.sim.life.stuck} (${JSON.stringify(out.freed)})`);
  const w = play.worst;
  assert.ok(w.still <= 8, `seed ${seed}: both dogs still ${w.still.toFixed(1)} s at play (${JSON.stringify(w.stillAt)})`);
  assert.ok(w.overlap <= 2, `seed ${seed}: the dogs overlapped ${w.overlap.toFixed(1)} s (${JSON.stringify(w.overlapAt)})`);
  return { stillest: still.longest, stillAt: still.at, measured: (still.frames * out.sim.step), visits };
}

// #611: what reads as a visible movement between two samples of a pose signature (FM.life.friend.pose, and
// FM.debug.state().friend.pose in a page). A dog: its screen position (> 2 px), heading or head (> 0.12 rad), an
// ear or its tail (> 0.15), a foreleg (> 4 model units), a roll (> 0.12 rad), a new fidget or a new still. The
// owner: their position (> 4 px), facing (> 0.3 rad), crouch (> 0.2), or a gesture starting or ending.
const turn = (a, b) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
function dogMoved(a, b) {
  if (!a || !b) return Boolean(a) !== Boolean(b);
  return Math.hypot(b.x - a.x, b.y - a.y) > 2 || turn(a.heading, b.heading) > 0.12 || turn(a.head, b.head) > 0.12
    || Math.abs(b.ears[0] - a.ears[0]) > 0.15 || Math.abs(b.ears[1] - a.ears[1]) > 0.15 || Math.abs(b.tail - a.tail) > 0.15
    || Math.abs(b.paw - a.paw) > 4 || Math.abs(b.roll - a.roll) > 0.12 || (b.fidget !== null && b.fidget !== a.fidget) || b.still !== a.still;
}
function ownerMoved(a, b) {
  if (!a || !b) return Boolean(a) !== Boolean(b);
  const face = (o) => (o.face === null || o.face === undefined ? null : o.face);
  const faced = face(a) === null || face(b) === null ? face(a) !== face(b) : turn(face(a), face(b)) > 0.3;
  return Math.hypot(b.x - a.x, b.y - a.y) > 4 || faced || Math.abs(b.crouch - a.crouch) > 0.2 || b.gesture !== a.gesture;
}
// Follows one body's signature: moved(sig) says whether it made a visible movement since the last one (and takes
// it as the new reference).
function mover(moved) {
  let ref = null;
  return (sig) => {
    if (ref && !moved(ref, sig)) return false;
    ref = sig;
    return true;
  };
}

module.exports = { dogMoved, ownerMoved, mover, simulate, place, meters, busyDay, byThePier, busyDayCheck, liveDayCheck, playWatch };
