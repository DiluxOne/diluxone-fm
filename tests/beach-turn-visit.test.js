// The viewer first (#656, part P3 of #652): a visit, the whole audience or a friend asked for starts as on an empty
// beach, a beach group steps aside for it and stays aside until it ends, and the beach's turn (scene/beach-turn.js)
// brings nobody meanwhile, going on after a fresh calm. Measured from the outside, by who is on the beach and where,
// with a real Estelita.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const W = 1280;
// Argentina is UTC−3: 15:00 there is 18:00 UTC.
const JANUARY_15H = new Date("2027-01-14T18:00:00Z").getTime();
const CLEAR_30 = { temperature: 30, precipitation: 0, windKmh: 10, storm: false };
const ACTIVITIES = ["sea", "ball", "sand"];
const SEEDS = [1, 2, 3, 4, 5, 6];
// Each seed with her watching the sea, and with her on the move: by the water her row is the groups' own.
const RUNS = SEEDS.flatMap((seed) => [[seed, "watching_sea"], [seed, seed % 2 ? "trotting" : "chasing_foam"]]);
const DT = 1 / 20;

// A January afternoon with a real Estelita and nobody coming on their own (density 0) until the test says.
function beach(seed, { waves = 0.5, state = "watching_sea" } = {}) {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed + 7919) });
  let now = JANUARY_15H;
  FM.clock = { now: () => new Date(now) };
  let families = null; // the beach's own groups (scene/families.js), so a test may put a member somewhere
  const createFamilies = FM.families.create;
  FM.families.create = (options) => (families = createFamilies(options));
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const estelita = FM.estelita.create({ random: seeded(seed + 1) });
  const env = { estelita: state, bpm: 84, period: "day", waves, light: 1, weather: CLEAR_30, life };
  let t = 0;
  const b = {
    FM, life, env, families,
    get t() {
      return t;
    },
    get her() {
      return estelita.info();
    },
    // One frame.
    step() {
      t += DT * 1000;
      now += DT * 1000;
      estelita.update(DT, t, env);
      life.update(DT, t, env, estelita.info());
    },
    // Frames until until() is true (true) or `seconds` pass (false); each() after every frame.
    run(seconds, until = () => false, each = () => {}) {
      const end = t + seconds * 1000;
      while (t < end) {
        b.step();
        each();
        if (until()) return true;
      }
      return false;
    },
    ground: (e) => FM.space.toGround(e.x, e.y),
  };
  return b;
}

// Who the beach brought on its own: walkers, their dogs, loose dogs and its groups, never a visitor nor a friend.
const others = (b) => [...b.life.entities.filter((e) => (e.kind === "person" || e.kind === "dog") && !e.visit && !e.friendSession).map((e) => `e${e.id}`), ...b.life.families.groups.map((g) => `g${g.id}`)];
const visitorsOf = (b) => b.life.entities.filter((e) => e.visit);
const members = (b) => b.life.families.groups.flatMap((g) => g.members);

// A group asked for by hand, doing its thing.
function withGroup(b, activity) {
  b.FM.life.trigger(`family_${activity}`);
  const doing = b.run(120, () => b.life.families.groups.some((g) => (activity === "sea" ? g.members.some((m) => m.depth > 0.1) : activity === "ball" ? g.ball : g.castle > 0.02)));
  assert.ok(doing, `the ${activity} group is at it`);
  b.run(8);
}

// How the members who stepped aside move from now on: watch() after every frame counts the times each one turned right
// back (a move against the one before it), and keeps who stepped aside.
function backAndForth(b) {
  const was = new Map();
  const turns = new Map();
  const aside = new Set();
  return {
    aside,
    watch() {
      for (const m of members(b)) {
        const p = was.get(m.id);
        if (m.aside) aside.add(m.id);
        if (p && m.aside) {
          const d = { X: m.X - p.X, Z: m.Z - p.Z };
          if (Math.hypot(d.X, d.Z) > 0.004) {
            if (p.d && p.d.X * d.X + p.d.Z * d.Z < 0) turns.set(m.id, (turns.get(m.id) || 0) + 1);
            p.d = d;
          }
        }
        was.set(m.id, { X: m.X, Z: m.Z, d: p && p.d });
      }
    },
    get most() {
      return Math.max(0, ...turns.values());
    },
  };
}

// Is a member of a group touching this visitor (walking or not), or standing right ahead of them on their way to her?
// What, or null.
function inTheWay(b, v) {
  const p = b.ground(v);
  const her = b.ground(b.her);
  const walkingAside = new Set(b.families.groups.flatMap((g) => g.members).filter((m) => m.aside && m.v > 0.5).map((m) => m.id));
  for (const m of members(b)) {
    if (m.depth > 0.05) continue;
    const r = (m.child ? 0.2 : b.FM.space.FOOTPRINT.person) + b.FM.space.FOOTPRINT.person;
    const q = { X: m.X, Z: m.Z };
    const d = Math.hypot(q.X - p.X, q.Z - p.Z);
    if (d < r) return `${m.id} touches them (${d.toFixed(2)} m)`;
    // Someone walking to their place aside does not stand there: they are leaving the visitor's row as they come in.
    if (walkingAside.has(m.id)) continue;
    const ahead = (q.X - p.X) * v.dir;
    if (ahead > 0 && ahead < 1.2 && (her.X - q.X) * v.dir > 0 && Math.abs(q.Z - p.Z) < r) return `${m.id} stands ${ahead.toFixed(2)} m ahead`;
  }
  return null;
}

// Does a visit pause the beach's turn now?
const paused = (b) => (b.life.turn ? b.life.turn.paused : null);

// Frames from the ask to the visitor on the beach.
function startsIn(b, item) {
  b.FM.life.interaction(item);
  let frames = 0;
  assert.ok(b.run(30, () => (frames++, Boolean(b.life.visiting))), "the visit started");
  return frames;
}

const GREET = { kind: "greet", name: "Rogelio" };

test("C6: with a group on the beach a visit starts as on an empty one, the group steps aside once and for all, and nobody new comes until it ends", () => {
  let stepped = 0;
  for (const activity of ACTIVITIES) {
    for (const [seed, state] of RUNS) {
      const at = `${activity}, ${state}, seed ${seed}`;
      const empty = beach(seed, { state });
      empty.run(30);
      const b = beach(seed, { state });
      withGroup(b, activity);
      const before = new Set(others(b));
      // At density 2 after minutes at 0, somebody is already due: on the next frame they would come.
      b.FM.life.setDensity(2);
      assert.equal(startsIn(b, GREET), startsIn(empty, GREET), `${at}: frames from the ask to the visit`);

      const moves = backAndForth(b);
      const news = () => others(b).filter((id) => !before.has(id));
      const came = [];
      const blocked = [];
      const over = b.run(150, () => !visitorsOf(b).length, () => {
        moves.watch();
        came.push(...news());
        for (const v of visitorsOf(b)) {
          if (v.visit.state !== "walking" || v.x < 0 || v.x > W) continue;
          const what = inTheWay(b, v);
          if (what) blocked.push(`${(b.t / 1000).toFixed(1)} s: ${what}`);
        }
      });
      assert.ok(over, `${at}: the visit ended`);
      assert.deepEqual([...new Set(came)], [], `${at}: somebody came during the visit`);
      assert.deepEqual(blocked.slice(0, 3), [], `${at}: a member in the visitor's way`);
      stepped += moves.aside.size;
      assert.ok(moves.most <= 2, `${at}: a member turned right back ${moves.most} times`);

      // Then a fresh calm: nobody for 30 s at density 1, and the turn goes on after it.
      b.FM.life.setDensity(1);
      const quiet = b.t;
      const next = b.run(400, () => news().length > 0);
      const calm = (b.t - quiet) / 1000;
      assert.ok(next, `${at}: the turn goes on after the visit`);
      assert.ok(calm >= 30, `${at}: somebody came ${calm.toFixed(1)} s after the visit`);
    }
  }
  assert.ok(stepped >= 10, `members who stepped aside in all: ${stepped}`);
});

test("C6: the audience, a group greeting, a friend asked for and the playing_with_friend state pause the turn too", () => {
  const cases = {
    audience: { start: (b) => b.FM.life.interaction({ kind: "crowd_greet", names: ["Ana"], count: 30 }), on: (b) => Boolean(b.life.visiting) },
    "a group greeting": { start: (b) => b.FM.life.interaction({ kind: "greet_group", people: ["Ana", "Leo", "Bruno"].map((name) => ({ name })) }), on: (b) => visitorsOf(b).length > 0 },
    "a friend the chat asks for": { start: (b) => b.FM.life.interaction({ kind: "play_friend", name: "Ana", friend: { name: "Toto" } }), on: (b) => Boolean(b.life.friend) },
    "the playing_with_friend state": {
      start: (b) => (b.env.estelita = "playing_with_friend"),
      on: (b) => Boolean(b.life.friend),
      // The state holds a minute, then the friend goes home.
      after: (b) => b.run(60, () => false, () => b.check()) || (b.env.estelita = "watching_sea"),
    },
  };
  for (const [what, c] of Object.entries(cases)) {
    for (const seed of [1, 2]) {
      const at = `${what}, seed ${seed}`;
      const b = beach(seed);
      b.run(30);
      b.FM.life.setDensity(2);
      b.check = () => assert.deepEqual(others(b), [], `${at}: somebody came meanwhile`);
      c.start(b);
      b.step();
      assert.ok(c.on(b), `${at}: it started at once`);
      b.check();
      if (c.after) c.after(b);
      assert.ok(b.run(900, () => !c.on(b), b.check), `${at}: it ended`);
      b.FM.life.setDensity(1);
      const from = b.t;
      assert.ok(b.run(400, () => others(b).length > 0), `${at}: the turn goes on`);
      assert.ok(b.t - from >= 30000, `${at}: somebody came ${(b.t - from) / 1000} s after`);
    }
  }
});

test("C6: for a visit still in the line the group steps aside before the visitor comes in, and for the audience it leaves her spot free", () => {
  // Puts the group digging at a point on the ground, so that is where they want to be.
  const put = (b, X, Z) => {
    const g = b.families.groups[0];
    g.members.forEach((m, i) => {
      const [x, y] = b.FM.space.fromGround(X + i * 0.7, Z);
      Object.assign(m, { X: X + i * 0.7, Z, x, y, aside: null });
    });
    g.spots = g.members.filter((m) => m.child).map((m) => ({ X: m.X, Z: m.Z }));
  };
  for (const seed of SEEDS) {
    const b = beach(seed);
    withGroup(b, "sand");
    const spot = b.FM.space.toGround(W / 2, b.FM.life.LANE_BOTTOM - 8);
    // She greets the audience, front and center, then with a visit in the line.
    b.FM.life.interaction({ kind: "crowd_greet", names: ["Ana"], count: 30 });
    b.step();
    // Digging right where she is running to.
    put(b, spot.X - 0.35, spot.Z);
    assert.ok(b.run(12, () => b.life.visiting && b.life.visiting.state === "greet"), `seed ${seed}: she greets the audience`);
    b.run(1);
    for (const m of members(b)) assert.ok(Math.hypot(m.X - spot.X, m.Z - spot.Z) >= 0.9, `seed ${seed}: member ${m.id} is still on her spot (${Math.hypot(m.X - spot.X, m.Z - spot.Z).toFixed(2)} m)`);

    b.FM.life.interaction(GREET);
    const row = b.FM.space.toGround(0, Math.min(b.her.y - 4, b.FM.life.LANE_BOTTOM)).Z;
    // They will come in from the side nearer her.
    put(b, b.ground(b.her).X + (b.her.x < W / 2 ? -4.3 : 3.6), row);
    b.run(2.5);
    assert.equal(visitorsOf(b).length, 0, `seed ${seed}: the visitor has not come in yet`);
    assert.equal(b.life.visiting.kind, "crowd_greet", `seed ${seed}: the audience is still there`);
    const side = members(b).map((m) => Math.abs(m.Z - row));
    assert.ok(Math.min(...side) >= 0.75, `seed ${seed}: already out of the way: ${side.map((d) => d.toFixed(2))}`);
    assert.ok(b.run(20, () => visitorsOf(b).length > 0), `seed ${seed}: then the visitor comes in`);
    assert.equal(inTheWay(b, visitorsOf(b)[0]), null);
  }
});

test("C6: a walker waiting out of frame for a free way does not come in during a visit", () => {
  for (const seed of [1, 2, 3]) {
    const b = beach(seed);
    withGroup(b, "ball");
    // The waves close the way across: whoever is due waits.
    b.env.waves = 0.85;
    b.FM.life.setBeach({ peopleMax: 4 });
    b.FM.life.setDensity(2);
    assert.ok(b.run(60, () => b.life.waitingWalkers > 0), `seed ${seed}: a walker waits`);
    // Two visits in a row, longer together than a walker waits.
    b.FM.life.interaction(GREET);
    b.FM.life.interaction({ kind: "treat", name: "Ana" });
    b.step();
    assert.ok(b.life.visiting, `seed ${seed}: the visit started`);
    b.env.waves = 0.3; // the way is free again
    const before = new Set(others(b));
    b.run(21, () => false, () => assert.deepEqual(others(b).filter((id) => !before.has(id)), [], `seed ${seed}: the walker came in during the visit`));
    assert.equal(b.life.waitingWalkers, 0, `seed ${seed}: they gave up after their 20 s`);
  }
});

test("C6: another state does not pause the turn, and a Laboratorio button brings its person at once during a visit", () => {
  const b = beach(1);
  b.run(30);
  b.env.estelita = "sitting";
  b.FM.life.setDensity(2);
  b.step();
  assert.equal(paused(b), false, "a state that brings nobody leaves the turn alone");
  assert.ok(b.run(5, () => others(b).length > 0), "whoever was due came");

  const c = beach(2);
  c.run(30);
  c.FM.life.interaction(GREET);
  c.run(1);
  assert.equal(paused(c), true);
  c.FM.life.trigger("person");
  c.step();
  assert.equal(others(c).length, 1, "the person came in on the next frame");
});

// #554: the Laboratorio's "Alguien hacia Estelita" is one more of its buttons: outside the turn, which never brings it.
test("#554: person_toward comes at once, leaves the turn as it was, and the planner has no such kind", () => {
  const b = beach(4);
  b.run(5);
  const before = { ...b.life.turn };
  assert.equal(before.on, null, "a calm");
  assert.equal(b.FM.life.trigger("person_toward"), true);
  b.step();
  assert.equal(others(b).length, 1, "the person came in on the next frame");
  assert.deepEqual({ ...b.life.turn }, before, "the turn did not notice");
  assert.ok(!b.FM.beachTurn.KINDS.includes("person_toward"), "the planner never brings it");
});

test("the turn as the debug view shows it: who is on, whether it is paused and until when the calm lasts", () => {
  const b = beach(3);
  assert.equal(b.life.turn, null, "no turn before the first frame");
  b.FM.life.setDensity(1);
  b.step();
  assert.deepEqual({ ...b.life.turn, calmUntil: 0 }, { on: null, paused: false, calmUntil: 0 });
  assert.ok(b.life.turn.calmUntil >= 30000, "it opens with a calm");
  assert.ok(b.run(100, () => b.life.turn.on !== null), "somebody comes");
  assert.equal(typeof b.life.turn.on, "string");
  assert.deepEqual({ ...b.FM.life.turn }, { ...b.life.turn });
  // "Despejar la playa" in the middle of a visit ends its pause.
  b.FM.life.interaction(GREET);
  b.step();
  assert.equal(paused(b), true);
  assert.equal(b.life.turn.calmUntil, null, "no calm while it is paused");
  b.FM.life.clear();
  b.step();
  assert.equal(paused(b), false);
});
