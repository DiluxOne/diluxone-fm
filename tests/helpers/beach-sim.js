// A long, sped-up run of the beach (#368): Estelita, the beach's life, the pier's piles, the fetch ball and her
// dog friends, loaded in the scene sandbox with a seeded random and no drawing. It watches every person, dog and
// Estelita and measures how long each one stands within MOVE_PX of where it was while its state says it moves:
// - a person or a dog on its walk: want > 0 (giveWay's walker);
// - a friend's dog at play: still short of where its routine sends it (goalFar, meters, from scene/friends.js);
// - Estelita: the beach sends her somewhere (a friend's routine, a visit, the fetch ball) she has not reached.
// Not a test: tests/stuck.test.js runs it.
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
  const FM = load(FILES);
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

module.exports = { simulate, place, meters, MOVE_PX, FILES };
