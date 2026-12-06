// #368: on the live stream Estelita and a friend's dog stood stuck together at the left edge by the pier for
// minutes, and the people round them walked in place: each waited for the other to move. Nobody on the beach
// stays stuck: holds are broken, and a watchdog frees whoever still stands for a minute while it should move.
const test = require("node:test");
const assert = require("node:assert/strict");
// The harness: a long, sped-up run of the beach, Estelita, the beach's life, the pier's piles, the fetch ball and her
// dog friends, loaded in the scene sandbox with a seeded random and no drawing. It watches every person, dog and
// Estelita and measures how long each one stands within MOVE_PX of where it was while its state says it moves:
// - a person or a dog on its walk: want > 0 (giveWay's walker);
// - a friend's dog at play: still short of where its routine sends it (goalFar, meters, from scene/friends.js);
// - Estelita: the beach sends her somewhere (a friend's routine, a visit, the fetch ball) she has not reached.
const { load, seeded } = require("./helpers/scene-sandbox.js");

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

test("C1: Estelita and a friend's dog by the pier's first pile, people walking through: nobody stays stuck", () => {
  for (const seed of [1, 4, 7, 11]) {
    const out = byThePier(seed, 900);
    assert.ok(out.events.some((e) => e.kind === "friend" && e.phase === "routine"), `seed ${seed}: they never played`);
    assert.deepEqual(out.stuck.filter((s) => s.seconds >= 60), [], `seed ${seed}: stuck ${JSON.stringify(out.stuck)}`);
    // The holds break where they happen; the watchdog is the last resort, once at most in a crowd like this.
    assert.ok(out.sim.life.stuck <= 1, `seed ${seed}: the watchdog freed ${out.sim.life.stuck}`);
  }
});

test("C1: the friends' game keeps its spots clear of the pier's piles on the sand", () => {
  for (const seed of [2, 3, 4]) {
    let closest = Infinity;
    byThePier(seed, 600, (sim) => {
      const it = sim.life.interest(sim.her.x, sim.her.y);
      const routine = sim.life.friend && sim.life.friend.routine;
      // Where the game sends her (not the ball's spot, nor her own place while they wait for the throw).
      if (!it || !it.friend || it.id === "ball" || !it.spot || !["foam", "chase", "rest"].includes(routine)) return;
      for (const p of sim.FM.pier.near()) closest = Math.min(closest, meters(sim.FM, it.spot, [p.x, p.y]) - p.r);
    });
    assert.ok(closest >= 0.85, `seed ${seed}: a spot of the game ${closest.toFixed(2)} m from a pile`);
  }
});

test("C1: six hours of visits, friends' dogs and fetch: nobody stands still a minute while walking or playing", () => {
  for (const seed of [5, 10]) {
    const out = busyDay(seed, 6);
    const kinds = new Set(out.events.map((e) => e.kind));
    for (const kind of ["visit", "friend", "person", "dog"]) assert.ok(kinds.has(kind), `seed ${seed}: no ${kind} all day`);
    assert.ok(out.events.some((e) => e.kind === "visit" && e.phase === "throw"), `seed ${seed}: no game of fetch`);
    assert.deepEqual(out.stuck, [], `seed ${seed}: stuck ${JSON.stringify(out.stuck)} (longest ${JSON.stringify(out.longest)})`);
    // The holds are broken where they happen: the watchdog is a last resort, rare.
    assert.ok((out.sim.life.stuck || 0) < 6, `seed ${seed}: the watchdog freed ${out.sim.life.stuck} in 6 h`);
  }
});

test("C2: Estelita and a friend's dog meeting by the left edge and the pier: never on top of each other for 2 s, and both move on", () => {
  // At the pile, and between it and the screen's left edge.
  const cases = [[6], [17], [19], [2, 70], [8, 70], [19, 70]];
  for (const [seed, x] of cases) {
    let overlap = 0;
    let longest = 0;
    let routines = 0;
    let stand = null; // the friend at play, short of its spot: where and since when
    let stood = 0;
    const out = byThePier(seed, 600, (sim, fr) => {
      if (!fr) return void (overlap = 0);
      if (!(fr.goalFar > 0.25) || !stand || Math.hypot(fr.x - stand.x, fr.y - stand.y) > 6) stand = { x: fr.x, y: fr.y, t: sim.t };
      stood = Math.max(stood, (sim.t - stand.t) / 1000);
      // Their bodies: her footprint and the friend's (scene/life.js radius), center to center on the ground.
      const apart = meters(sim.FM, [fr.x, fr.y], [sim.her.x, sim.her.y]);
      const bodies = (sim.her.r || sim.FM.space.FOOTPRINT.estelita) + fr.breed.withers * 0.7;
      overlap = apart < bodies - 0.02 ? overlap + sim.step : 0;
      longest = Math.max(longest, overlap);
    }, x);
    routines = out.events.filter((e) => e.kind === "friend" && e.phase === "routine").length;
    assert.ok(longest <= 2, `seed ${seed}: on top of each other for ${longest.toFixed(1)} s`);
    assert.ok(routines >= 3, `seed ${seed}: only ${routines} routines`);
    // Both move on: neither stands short of where the game sends it for long.
    assert.ok(stood < 10, `seed ${seed}: the friend stood ${stood.toFixed(0)} s short of its spot`);
    assert.ok((out.longest.estelita || 0) < 15, `seed ${seed}: she stood ${(out.longest.estelita || 0).toFixed(0)} s short of her spot`);
  }
});

// #391, on the real beach (its dune by the pier): Estelita, a friend's dog and walkers meeting by the pier's
// first piles, and (seen live on 2026-12-06) Estelita asleep by them while walkers with leashed dogs come from the
// right. Whoever meets them walks round them or turns back: nobody that should move stands 10 s, and the
// watchdog frees nobody.
const MEET_S = 10;

const PILES_PX = 400; // the stretch by the pier's first piles on the sand (x on screen, left of it)

function standsBelow(out, label) {
  const by = out.stuck.filter((s) => s.x < PILES_PX && s.seconds >= MEET_S);
  assert.deepEqual(by, [], `${label}: stood by the piles ${JSON.stringify(by)}`);
  assert.equal(out.sim.life.stuck || 0, 0, `${label}: the watchdog freed ${out.sim.life.stuck}`);
}

test("C2: Estelita, a friend's dog and walkers meeting by the pier's first piles: all move again within 10 s", () => {
  for (const seed of [1, 4, 7, 11]) {
    let pile = null;
    const out = simulate({
      seconds: 600,
      seed,
      beach: true,
      report: 5,
      setup: (sim) => {
        const piles = sim.FM.pier.near();
        pile = piles[piles.length - 1];
      },
      schedule: [
        { at: 1, run: (sim) => (place(sim, pile.x + 30, pile.y + 20), sim.FM.life.trigger("friend")) },
        ...[5, 40, 90, 150, 220, 300, 380, 460].map((at, i) => ({ at, run: (sim) => [["leash", "person"], ["dog", "jogger"]][i % 2].forEach((k) => sim.FM.life.trigger(k)) })),
      ],
    });
    assert.ok(out.events.some((e) => e.kind === "friend" && e.phase === "routine"), `seed ${seed}: they never played`);
    standsBelow(out, `seed ${seed}`);
  }
});

test("C2: Estelita asleep by the pier's first piles: walkers and leashed dogs walk round her or turn back", () => {
  for (const seed of [1, 2, 3, 5]) {
    let slept = false;
    const out = simulate({
      seconds: 600,
      seed,
      beach: true,
      report: 5,
      estelita: "sleeping",
      onFrame: (sim) => (slept = slept || Boolean(sim.her.asleep)),
      schedule: [5, 30, 60, 90, 130, 170, 220, 280, 340, 400, 460, 520].map((at, i) => ({ at, run: (sim) => sim.FM.life.trigger(i % 3 === 2 ? "person" : "leash") })),
    });
    assert.ok(slept, `seed ${seed}: she never fell asleep`);
    standsBelow(out, `seed ${seed}`);
  }
});

// #391: the beach driven as the live page drives it (tests/helpers/live-day.js: the real beach with its dune by
// the pier, Estelita's state at every 5-minute pass, the hour of the day moving on into the night, the frame drawn,
// viewers' visits). On air the watchdog fired 25-46 times an hour: a friend's game that never ended (its ball on
// the dune's slope that no mouth and no hand could get to) kept the owner standing in the walkers' lane, and a
// walker held by them stood a minute, its give-up time starting over at every small step either took.
// Looked up, not required at the top: without the live driver the C1 test fails on its assert, not the whole file.
const LIVE_DAY = require("node:path").join(__dirname, "helpers", "live-day.js");
function liveDriver() {
  assert.ok(require("node:fs").existsSync(LIVE_DAY), "the live driver (tests/helpers/live-day.js) drives the beach as main.js does");
  return require(LIVE_DAY).liveDay;
}

// How long each friend's visit lasted (s), the one still on at the end so far.
function friendVisits(out, spans) {
  return spans.concat(spans.open === null ? [] : [Math.round((out.sim.t - spans.open) / 1000)]);
}

test("C1: six hours of the live beach (visits, friends' dogs, fetch, day into night): the watchdog resets twice at most", () => {
  for (const seed of [3, 7, 9]) {
    const spans = [];
    spans.open = null;
    const liveDay = liveDriver();
    const out = liveDay({
      seed,
      hours: 6,
      startHour: 14,
      onFrame: (sim) => {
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
  }
});

// Holds someone where they are, frame after frame, until the watchdog frees them (its "stuck" event). The runs
// that pin someone take short frames (PIN_STEP), so a frame's step stays under the watchdog's 6 px.
const PIN_STEP = 1 / 120;
function pinned(sim, who, at) {
  if (sim.events.some((e) => e.kind === "stuck")) return;
  if (who === "estelita") return place(sim, at[0], at[1]);
  who.x = at[0];
  who.y = at[1];
}

// Clear of everyone, the piles and the umbrella's shade, inside the screen, on dry sand above LANE_BOTTOM.
function assertFree(sim, x, y, r, skip) {
  const { FM, life, her } = sim;
  const W = 1280;
  assert.ok(x >= 90 && x <= W - 90, `x ${x.toFixed(0)} inside the screen`);
  assert.ok(y <= FM.life.LANE_BOTTOM, `y ${y.toFixed(0)} above the lane's bottom`);
  for (const e of life.entities) {
    if ((e.kind !== "person" && e.kind !== "dog") || skip.includes(e)) continue;
    const other = e.kind === "person" ? FM.space.FOOTPRINT.person : e.breed.withers * 0.7;
    assert.ok(meters(FM, [x, y], [e.x, e.y]) >= r + other, `on top of ${e.kind} ${e.id}`);
  }
  if (!skip.includes("estelita")) assert.ok(meters(FM, [x, y], [her.x, her.y]) >= r + FM.space.FOOTPRINT.estelita, "on top of her");
  for (const p of FM.pier.near()) assert.ok(meters(FM, [x, y], [p.x, p.y]) >= r + p.r, "in a pile");
  const u = FM.beach.UMBRELLA;
  if (u) assert.ok(meters(FM, [x, y], u) >= r + FM.space.FOOTPRINT.umbrellaShade, "under the umbrella");
}

// One loose dog at a time: a friend waits on its leash while another loose dog is on the beach. That dog hurries
// on (no stop to meet her), no other comes meanwhile, and one held in place 8 s is waited for no more: a routine
// asked for (Laboratorio's "pelea cara a cara") still starts. Before, the friend could wait for good on a dog its
// own group held (each waiting for the other).
test("C2: a friend's routine asked for with a loose dog on the beach starts within 45 s", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    let at = null;
    simulate({
      seconds: 90,
      seed,
      schedule: [
        { at: 1, run: (sim) => sim.FM.life.trigger("dog") },
        { at: 3, run: (sim) => sim.FM.life.trigger("friend_routine", { routine: "wrestle" }) },
      ],
      onFrame: (sim) => {
        const f = sim.life.friend;
        if (at === null && f && f.routine === "wrestle") at = sim.t / 1000;
      },
    });
    assert.ok(at !== null && at - 3 <= 45, `seed ${seed}: the routine started at ${at} s`);
  }
});

test("C3: a walker held in place for 60 s is moved to a free spot, walks on, and a stuck count is reported", () => {
  const at = [420, 540];
  let walker = null;
  let freedAt = null;
  const out = simulate({
    seconds: 90,
    step: PIN_STEP,
    density: 0,
    schedule: [{ at: 1, run: (sim) => sim.FM.life.trigger("person") }],
    onFrame: (sim) => {
      walker = walker || sim.life.entities.find((e) => e.kind === "person") || null;
      if (!walker) return;
      if (!sim.events.some((e) => e.kind === "stuck")) {
        walker.blockedSince = walker.blockedSince ?? sim.t; // held by someone, as on the beach
        return pinned(sim, walker, at);
      }
      if (!freedAt) {
        freedAt = { t: sim.t, x: walker.x, y: walker.y };
        assertFree(sim, walker.x, walker.y, sim.FM.space.FOOTPRINT.person, [walker]);
        assert.equal(walker.blockedSince, null, "its hold is dropped");
      }
    },
  });
  const stuck = out.events.filter((e) => e.kind === "stuck");
  assert.equal(stuck.length, 1, JSON.stringify(stuck));
  // A count and a kind of body: no names, no chat data.
  assert.deepEqual(Object.keys(stuck[0]).sort().join(), "kind,who");
  assert.equal(stuck[0].who, "person");
  assert.equal(out.sim.life.stuck, 1);
  assert.equal(out.sim.FM.life.stuck, 1);
  assert.ok(freedAt.t >= 60000 && freedAt.t < 62000, `freed at ${freedAt.t} ms`);
  assert.ok(Math.hypot(freedAt.x - at[0], freedAt.y - at[1]) > 6, "moved");
  assert.ok(walker.want > 0, "its state says it walks on from there");
  assert.ok(Math.abs(walker.x - freedAt.x) > 20, "and it does");
});

// #391: each reset also says where the body stood, as a coarse band of the frame in fifths ("left" is the pier's
// first piles), so a hot spot shows in the logs. Only a kind and a band: no names, no coordinates, no chat data.
test("C3: a forced reset is reported with who and band and nothing else, drained by the report", () => {
  for (const [x, band] of [[420, "center-left"], [700, "center"], [1100, "right"]]) {
    let walker = null;
    const out = simulate({
      seconds: 70,
      step: PIN_STEP,
      density: 0,
      schedule: [{ at: 1, run: (sim) => sim.FM.life.trigger("person") }],
      onFrame: (sim) => {
        walker = walker || sim.life.entities.find((e) => e.kind === "person") || null;
        if (!walker || sim.events.some((e) => e.kind === "stuck")) return;
        walker.blockedSince = walker.blockedSince ?? sim.t;
        pinned(sim, walker, [x, 540]);
      },
    });
    assert.equal(out.sim.life.stuck, 1, `x ${x}`);
    assert.equal(typeof out.sim.life.freed, "function", "the beach keeps its resets for the report");
    const freed = JSON.parse(JSON.stringify(out.sim.life.freed())); // as it goes over the socket (and out of the sandbox)
    assert.deepEqual(freed, [{ who: "person", band }], `x ${x}`);
    assert.deepEqual(Object.keys(freed[0]).sort(), ["band", "who"]);
    assert.equal(out.sim.life.freed().length, 0, "drained: the next report carries none");
    assert.equal(out.sim.FM.life.freed().length, 0);
  }
});

test("C3: the scene's music report carries the resets since the last one, at most 8, only when there are some", () => {
  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const s = mainSandbox();
  s.advance(5000);
  assert.equal("freed" in s.link.reported.at(-1), false, "none yet: the field stays out");
  s.life.stuck = 2;
  s.life.freed = [{ who: "friend", band: "left" }, { who: "estelita", band: "left" }];
  s.advance(5000);
  assert.deepEqual(s.link.reported.at(-1).freed, [{ who: "friend", band: "left" }, { who: "estelita", band: "left" }]);
  s.advance(5000);
  assert.equal("freed" in s.link.reported.at(-1), false, "drained: sent once");
  s.life.freed = Array.from({ length: 12 }, () => ({ who: "person", band: "center" }));
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).freed.length, 8);
});

test("C3: the controller takes freed as kinds and bands only, and the stuck line carries it and no chat text", async () => {
  const { validateSceneReport, createStuckLog } = await import("../controller/scene-report.ts");
  const kiosk = { id: "k1", embed: "standalone" };
  const state = (over) => ({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -20, playing: true, stuck: 1, ...over });
  const ok = [{ who: "friend", band: "left" }, { who: "person", band: "center-left" }, { who: "dog", band: "center" }, { who: "estelita", band: "center-right" }, { who: "person", band: "right" }];
  assert.deepEqual(validateSceneReport(state({ freed: ok })), state({ freed: ok }));
  const eight = Array.from({ length: 8 }, () => ({ who: "dog", band: "left" }));
  assert.deepEqual(validateSceneReport(state({ freed: eight })).freed, eight);
  const bad = [
    [{ who: "walker", band: "left" }],
    [{ who: "person", band: "middle" }],
    [{ who: "person", band: "left", name: "Ana" }],
    [{ who: "person", band: "left", x: 120 }],
    [{ who: "person" }],
    [{ band: "left" }],
    [{ who: "Ana", band: "left" }],
    ["person"],
    [null],
    [["person", "left"]],
    { who: "person", band: "left" },
    "person left",
    [...eight, { who: "dog", band: "left" }],
  ];
  for (const freed of bad) assert.equal(validateSceneReport(state({ freed })), null, JSON.stringify(freed));
  const lines = [];
  const seen = createStuckLog((line) => lines.push(line));
  seen(state({ stuck: 2, freed: [{ who: "friend", band: "left" }, { who: "estelita", band: "left" }] }));
  seen(state({ stuck: 3 }));
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [
    { sceneStuck: 2, embed: "standalone", freed: [{ who: "friend", band: "left" }, { who: "estelita", band: "left" }] },
    { sceneStuck: 3, embed: "standalone" },
  ]);
  // Whatever else a report carried, the line is only the count, the embed and the kinds and bands.
  const sneaky = validateSceneReport({ ...state({ stuck: 4, freed: [{ who: "dog", band: "right" }] }), text: "hola soy Ana", author: "Ana" });
  seen(sneaky);
  assert.deepEqual(JSON.parse(lines.at(-1)), { sceneStuck: 4, embed: "standalone", freed: [{ who: "dog", band: "right" }] });
  assert.ok(!/Ana|hola/.test(lines.join("\n")));
});

test("C3: a friend's dog held at play rests a while, and Estelita held on her way is nudged free", () => {
  for (const who of ["friend", "estelita"]) {
    let dog = null;
    let spot = null;
    let session = null; // the friend's session itself (FM.life.friend is a summary of it)
    const out = simulate({
      setup: (sim) => {
        const create = sim.FM.friends.createSession;
        sim.FM.friends.createSession = (options) => (session = create(options));
      },
      seconds: 150,
      step: PIN_STEP,
      density: 0,
      estelita: "playing_with_friend", // a friend comes, and they play on while it holds
      onFrame: (sim) => {
        dog = sim.life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed) || null;
        if (!dog || sim.life.friend.phase !== "play") return;
        if (!spot && who === "estelita") {
          // Her spot in the game out of her reach (behind something she cannot get past): 4 m along the beach.
          const real = session.interest;
          const far = [sim.her.x + (sim.her.x < 640 ? 1 : -1) * 4 * sim.FM.space.ppm(sim.her.y), sim.her.y];
          session.interest = () => {
            const it = real();
            return it && !sim.events.some((e) => e.kind === "stuck") ? { ...it, spot: far } : it;
          };
        }
        spot = spot || (who === "estelita" ? [sim.her.x, sim.her.y] : [dog.x, dog.y]);
        pinned(sim, who === "estelita" ? "estelita" : dog, spot);
      },
    });
    const stuck = out.events.filter((e) => e.kind === "stuck");
    assert.ok(stuck.length >= 1, `${who}: never freed`);
    assert.equal(stuck[0].who, who);
    assert.equal(out.sim.life.stuck, stuck.length);
    // Freed, the game rests a while (the "rest" routine starts as it is freed).
    const freed = out.events.findIndex((e) => e.kind === "stuck");
    const before = out.events[freed - 1];
    assert.ok(before.kind === "friend" && before.phase === "routine" && before.routine === "rest", `${who}: the game did not rest: ${JSON.stringify(out.events.slice(freed - 3, freed + 2))}`);
  }
});

test("C3: nobody standing on purpose is freed: a quiet beach while Estelita sleeps", () => {
  const out = simulate({ seconds: 300, density: 1, seed: 3, estelita: "sleeping" });
  assert.equal(out.sim.life.stuck, 0);
  assert.deepEqual(out.events.filter((e) => e.kind === "stuck"), []);
});

test("C3: the activity feed says who was freed, without a name", () => {
  const { describe } = require("../scene/activity.js");
  assert.equal(describe({ kind: "stuck", who: "person" }), "Se destrabó una persona que no podía pasar");
  assert.equal(describe({ kind: "stuck", who: "dog" }), "Se destrabó un perro que no podía pasar");
  assert.equal(describe({ kind: "stuck", who: "friend" }), "Se destrabó el perro amigo: descansan un rato");
  assert.equal(describe({ kind: "stuck", who: "estelita" }), "Se destrabó Estelita: sigue desde un lugar libre");
});

// The count reaches the logs (the maintainer's choice on #375): the music report the scene sends every 5 s, in
// every mode, carries it as an optional `stuck` (since the page loaded), and the controller logs one JSON line
// each time it grows. Counts only.
test("C3: the scene's music report carries the stuck count, once there is one", () => {
  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const s = mainSandbox();
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).type, "music_state");
  assert.equal("stuck" in s.link.reported.at(-1), false, "none yet: the field stays out");
  s.life.stuck = 0;
  s.advance(5000);
  assert.equal("stuck" in s.link.reported.at(-1), false);
  s.life.stuck = 2;
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).stuck, 2);
});

test("C3: the controller takes the stuck count as a non-negative safe integer and logs it when it grows", async () => {
  const { validateSceneReport, createStuckLog } = await import("../controller/scene-report.ts");
  const kiosk = { id: "k1", embed: "standalone" };
  const state = (over) => ({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -20, playing: true, ...over });
  assert.deepEqual(validateSceneReport(state({ stuck: 3 })), state({ stuck: 3 }));
  assert.deepEqual(validateSceneReport(state({ stuck: 0 })), state({ stuck: 0 }));
  for (const stuck of [-1, 1.5, "2", null, Infinity, 2 ** 53]) assert.equal(validateSceneReport(state({ stuck })), null, String(stuck));
  const lines = [];
  const seen = createStuckLog((line) => lines.push(line));
  seen(state());
  seen(state({ stuck: 0 }));
  assert.deepEqual(lines, []);
  seen(state({ stuck: 1 }));
  seen(state({ stuck: 1 }));
  seen(state({ stuck: 3 }));
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ sceneStuck: 1, embed: "standalone" }, { sceneStuck: 3, embed: "standalone" }]);
  // Another page (a reload gets a new id) counts from its own start.
  seen(state({ scene: { id: "k2", embed: "standalone" }, stuck: 1 }));
  assert.deepEqual(JSON.parse(lines.at(-1)), { sceneStuck: 1, embed: "standalone" });
  assert.equal(lines.length, 3);
  // Many pages over a long run: only the latest few are remembered.
  for (let i = 0; i < 100; i++) seen(state({ scene: { id: `p${i}`, embed: "monitor" }, stuck: 1 }));
  seen(state({ stuck: 3 }));
  assert.equal(lines.length, 104, "a forgotten page logs again from its count");
});
