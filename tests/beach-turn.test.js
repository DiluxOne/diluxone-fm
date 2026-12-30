// One happening at a time (#655, part P2 of #652): scene/beach-turn.js (FM.beachTurn) is the only clock that brings
// people, dogs, Estelita's friend and the beach groups. The hours below are measured from the outside, by who is
// inside the frame, never by the planner's own state, with a real Estelita on the beach.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const W = 1280;
// Argentina is UTC−3: 15:00 there is 18:00 UTC.
const JANUARY_15H = new Date("2027-01-14T18:00:00Z").getTime();
const CLEAR_30 = { temperature: 30, precipitation: 0, windKmh: 10, storm: false };
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const FPS = 10;
const HOUR_S = 3600;
const FRAME_MS = 1000 / FPS;

// Who is on the beach by its own, each under the happening it belongs to: a walker and their dog are one, the friend
// and its owner one, a group one. { key, kind, x, person } each.
function present(life) {
  const out = [];
  for (const e of life.entities) {
    if (e.kind !== "person" && e.kind !== "dog") continue;
    const lead = e.kind === "dog" && e.owner && !e.friendSession ? e.owner : e;
    if (e.friendSession) out.push({ key: "friend", kind: "friend", x: e.x, person: e.kind === "person" });
    else if (lead.kind === "dog") out.push({ key: `dog:${e.id}`, kind: "loose_dog", x: e.x, person: false });
    else out.push({ key: `walker:${lead.id}`, kind: lead.greet ? "greeter" : lead.style === "leash" ? "walker_dog" : "passer", x: e.x, person: e.kind === "person" });
  }
  for (const g of life.families.groups) for (const m of g.members) out.push({ key: `group:${g.id}`, kind: "group", x: m.x, person: true });
  return out;
}

// A simulated January hour at 15:00 and 30 °C, or with another saved density, friends' switch, period or weather: { most (happenings in the frame at once), people (at once on the
// beach), cap, list ([{ key, kind, from, to }] by when each was in the frame, ms), stays (each group's, ms), alone (the
// share of the hour with nobody in the frame) }.
function hour(seed, { density = 1, friends = true, period = "day", weather = CLEAR_30 } = {}) {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed + 7919) });
  let now = JANUARY_15H;
  FM.clock = { now: () => new Date(now) };
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setBeach({ density, friends });
  const estelita = FM.estelita.create({ random: seeded(seed + 1) });
  const env = { estelita: "watching_sea", bpm: 84, period, waves: 0.5, light: period === "night" ? 0.4 : 1, weather, life };
  const out = { seed, most: 0, people: 0, cap: FM.life.beach.peopleMax, list: [], stays: [], alone: 0 };
  const seen = new Map();
  const groups = new Map();
  let empty = 0;
  for (let i = 0; i < HOUR_S * FPS; i++) {
    const t = i * FRAME_MS;
    now += FRAME_MS;
    estelita.update(1 / FPS, t, env);
    life.update(1 / FPS, t, env, estelita.info());
    const all = present(life);
    const inFrame = all.filter((p) => p.x >= 0 && p.x <= W);
    const keys = new Set(inFrame.map((p) => p.key));
    out.most = Math.max(out.most, keys.size);
    out.people = Math.max(out.people, all.filter((p) => p.person).length);
    if (!keys.size) empty++;
    for (const p of inFrame) {
      let h = seen.get(p.key);
      if (!h || (p.key === "friend" && t - h.to > 20000)) {
        h = { key: p.key, kind: p.kind, from: t, to: t };
        seen.set(p.key, h);
        out.list.push(h);
      }
      h.to = t;
    }
    for (const g of life.families.groups) {
      const s = groups.get(g.id) || {};
      groups.set(g.id, s);
      if (s.settled === undefined && g.state !== "arrive") s.settled = t;
      if (s.left === undefined && g.leaving) {
        s.left = t;
        out.stays.push(s.left - s.settled);
      }
    }
  }
  out.alone = empty / (HOUR_S * FPS);
  return out;
}

// The calms between two happenings, ms: from the last one's last moment in the frame to the next one's first.
const calms = (h) => h.list.slice(1).map((x, i) => x.from - h.list[i].to);

let shared = null;
const hours = () => (shared = shared || SEEDS.map((seed) => hour(seed)));

test("scene/index.html and the sandbox load the planner before life.js", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  const at = (file) => html.indexOf(`src="${file}"`);
  assert.ok(at("beach-turn.js") > at("families.js"), "after families.js");
  assert.ok(at("beach-turn.js") < at("life.js"), "before life.js");
  assert.equal(typeof load(["estelita.js", "human.js", "life.js"]).beachTurn?.create, "function");
});

test("C1: a January hour at 30 °C over 10 seeds: never more than one happening at a time, nor more people than peopleMax", () => {
  for (const h of hours()) {
    assert.ok(h.list.length >= 10, `seed ${h.seed}: only ${h.list.length} happenings came`);
    assert.equal(h.most, 1, `seed ${h.seed}: ${h.most} happenings in the frame at once`);
    assert.equal(h.cap, 3, "peopleMax by default");
    assert.ok(h.people <= h.cap, `seed ${h.seed}: ${h.people} people at once, over ${h.cap}`);
  }
});

test("C2: in the same hours each calm lasts from 30 to 90 s, and Estelita has the beach to herself at least 30% of the hour", () => {
  for (const h of hours()) {
    const c = calms(h);
    assert.ok(c.length >= 9, `seed ${h.seed}: calms measured: ${c.length}`);
    for (const ms of c) assert.ok(ms >= 30000 && ms <= 90000, `seed ${h.seed}: a calm of ${(ms / 1000).toFixed(1)} s`);
    assert.ok(h.alone >= 0.3, `seed ${h.seed}: alone ${(h.alone * 100).toFixed(1)}% of the hour`);
  }
});

test("C3: in the same hours no two groups come in a row, each stays from 2 to 4 minutes, and at least 3 kinds come", () => {
  let groups = 0;
  for (const h of hours()) {
    h.list.forEach((x, i) => assert.ok(i === 0 || x.kind !== "group" || h.list[i - 1].kind !== "group", `seed ${h.seed}: two groups in a row`));
    // To within a frame: the stay ends on the first frame past its time.
    for (const ms of h.stays) assert.ok(ms >= 120000 - 1 && ms <= 240000 + FRAME_MS + 1, `seed ${h.seed}: a group stayed ${(ms / 1000).toFixed(1)} s`);
    groups += h.stays.length;
    const kinds = new Set(h.list.map((x) => x.kind));
    assert.ok(kinds.size >= 3, `seed ${h.seed}: only ${[...kinds].join(", ")}`);
  }
  assert.ok(groups >= 10, `groups that stayed: ${groups}`);
});

test("C7: at lifeDensity 0 nobody comes, and the calm lasts twice as long at 0.5 and half as long at 2", () => {
  const some = SEEDS.slice(0, 5);
  for (const seed of some.slice(0, 2)) assert.deepEqual(hour(seed, { density: 0 }).list, [], `seed ${seed}: somebody came at density 0`);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const normal = mean(hours().slice(0, 5).flatMap(calms));
  for (const [density, times] of [[0.5, 2], [2, 0.5]]) {
    const all = some.flatMap((seed) => calms(hour(seed, { density })));
    assert.ok(all.length >= 50, `density ${density}: calms measured: ${all.length}`);
    for (const ms of all) assert.ok(ms >= 30000 * times && ms <= 90000 * times, `density ${density}: a calm of ${(ms / 1000).toFixed(1)} s`);
    const ratio = mean(all) / normal;
    assert.ok(Math.abs(ratio / times - 1) < 0.15, `density ${density}: the calm is ${ratio.toFixed(2)} times as long, not ${times}`);
  }
});

test("at night and in the rain fewer come, and with the friends switched off none does", () => {
  const night = hour(1, { period: "night" });
  assert.ok(night.list.length >= 3 && night.list.length <= 16, `happenings in an hour of the night: ${night.list.length}`);
  for (const ms of calms(night)) assert.ok(ms >= 150000, `a calm of ${(ms / 1000).toFixed(1)} s at night`);
  assert.ok(night.list.every((x) => x.kind !== "friend" && x.kind !== "group"), "no friend and no group at night");
  const rain = hour(1, { weather: { ...CLEAR_30, precipitation: 0.5 } });
  assert.ok(rain.list.length >= 3 && rain.list.length <= 14, `happenings in an hour of rain: ${rain.list.length}`);
  for (const ms of calms(rain)) assert.ok(ms >= 180000, `a calm of ${(ms / 1000).toFixed(1)} s in the rain`);
  assert.ok(rain.list.every((x) => x.kind !== "friend" && x.kind !== "group"), "no friend and no group in the rain");
  assert.ok(hour(1, { friends: false }).list.every((x) => x.kind !== "friend"), "no friend with their switch off");
});

// ---- the planner itself ----------------------------------------------------------------------------------------

const ALL = ["passer", "greeter", "walker_dog", "loose_dog", "friend", "group"];
const SEC = 1000;

// The planner with a hand on it: tick(seconds, { allowed, density, here }) and start.
function planner(seed = 1) {
  const FM = load(["beach-turn.js"]);
  assert.ok(FM.beachTurn, "FM.beachTurn is there");
  const turn = FM.beachTurn.create({ random: seeded(seed) });
  return {
    turn,
    tick: (s, { allowed = ALL, density = 1, here = false } = {}) => ({ ...turn.tick(s * SEC, { allowed, density, inFrame: () => here }) }),
    start: (kind, s) => turn.start(kind, [`${kind}@${s}`], s * SEC),
    // The first second from `from` at which someone is due (null within an hour), with these options.
    due(from, options) {
      for (let s = from; s < from + 3600; s += 0.5) {
        const r = this.tick(s, options);
        if (r.due) return { s, kind: r.kind };
      }
      return null;
    },
  };
}

test("the planner holds one happening until it is out, then a calm; tick changes nothing until start", () => {
  const p = planner();
  assert.deepEqual(p.tick(0), { due: false, kind: null }, "it opens with a calm");
  const first = p.due(0);
  assert.ok(first.s >= 30 && first.s <= 90, `the first after ${first.s} s`);
  assert.equal(p.tick(first.s + 5).due, true, "still due while nobody was started");
  assert.equal(p.tick(first.s + 5, { allowed: [] }).due, false, "nobody allowed, nobody due");
  assert.deepEqual(p.tick(first.s + 5, { allowed: ["passer"] }), { due: true, kind: "passer" }, "asked again without the rest");
  p.start("passer", first.s + 5);
  assert.equal(p.turn.state().on.kind, "passer");
  for (let s = first.s + 6; s < first.s + 60; s++) assert.equal(p.tick(s, { here: true }).due, false, "one at a time");
  const gone = first.s + 60;
  assert.equal(p.tick(gone).due, false, "out of the frame: a calm");
  const { on, calmUntil } = p.turn.state();
  assert.equal(on, null);
  assert.ok(calmUntil >= (gone + 30) * SEC && calmUntil <= (gone + 90) * SEC, `calm until ${calmUntil}`);
  assert.equal(p.tick(calmUntil / SEC - 1).due, false);
  assert.equal(p.tick(calmUntil / SEC + 1).due, true);
});

test("pause holds the turn, and resume starts a fresh calm", () => {
  const p = planner(3);
  p.tick(0);
  p.turn.pause(20 * SEC);
  assert.equal(p.due(20), null, "nobody is due while it is paused");
  p.turn.resume(4000 * SEC);
  const next = p.due(4000);
  assert.ok(next.s >= 4030 && next.s <= 4090, `after a fresh calm: ${next.s - 4000} s`);
  // Paused with someone on the beach: they still leave, and the calm is counted from resume.
  p.start("passer", next.s);
  p.turn.pause((next.s + 5) * SEC);
  p.tick(next.s + 10, { here: false });
  assert.equal(p.turn.state().on, null, "the one on the beach left meanwhile");
  p.turn.resume((next.s + 40) * SEC);
  const after = p.due(next.s + 40);
  assert.ok(after.s >= next.s + 70 && after.s <= next.s + 130, `a fresh calm from resume: ${after.s - next.s - 40} s`);
  // Resumed with them still there: the calm waits for them to leave.
  p.start("passer", after.s);
  p.turn.pause((after.s + 5) * SEC);
  p.turn.resume((after.s + 10) * SEC);
  assert.equal(p.tick(after.s + 200, { here: true }).due, false);
  assert.equal(p.tick(after.s + 201).due, false, "gone now: the calm starts");
});

test("after a happening of 2 minutes or more the calm is of a minute at least", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const p = planner(seed);
    const first = p.due(0);
    p.start("friend", first.s);
    p.tick(first.s + 119, { here: true });
    p.tick(first.s + 120);
    const long = p.turn.state().calmUntil / SEC - first.s - 120;
    assert.ok(long >= 60 && long <= 90, `seed ${seed}: ${long.toFixed(1)} s after a long one`);
  }
});

test("the friend and the groups wait while she was alone less than 40% of the last hour; the short kinds go on", () => {
  // One happening of `busy` seconds on an empty record, then `alone` seconds of calm: what may come of the long kinds?
  const after = (busy, alone) => {
    const p = planner(2);
    p.tick(0);
    p.start("passer", 0);
    p.tick(busy);
    return p.tick(busy + alone, { allowed: ["friend", "group"] }).due;
  };
  assert.equal(after(100, 90), true, "alone 47% of the time");
  assert.equal(after(300, 90), false, "alone 23% of the time");
  assert.equal(after(300, 190), false, "alone 39% of the time");
  assert.equal(after(300, 210), true, "alone 41% of the time");
  const p = planner(2);
  p.tick(0);
  p.start("group", 0);
  p.tick(300);
  assert.equal(p.tick(390).due, true, "a short kind still comes");
  // Only the last hour counts, and a pause is not time alone.
  p.turn.pause(390 * SEC);
  p.turn.resume(3990 * SEC);
  assert.equal(p.tick(4090, { allowed: ["friend"] }).due, false, "a visit had the beach for the whole hour");
  assert.equal(p.tick(3990 + 1500, { allowed: ["friend"] }).due, true, "42% of the last hour alone");
});

test("the kind not seen for longest comes, ties at random, and never a group right after a group", () => {
  // Each kind once before any comes again, whatever the draw.
  const firsts = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const p = planner(seed);
    const order = [];
    let s = 0;
    for (let i = 0; i < 12; i++) {
      const next = p.due(s);
      order.push(next.kind);
      p.start(next.kind, next.s);
      s = next.s + 5;
      p.tick(s);
    }
    firsts.add(order[0]);
    assert.deepEqual([...order.slice(0, 6)].sort(), [...ALL].sort(), `seed ${seed}: ${order.join(", ")}`);
    assert.deepEqual(order.slice(6), order.slice(0, 6), `seed ${seed}: then the same order, the oldest first`);
  }
  assert.equal(firsts.size, 6, "any kind may be the first");

  const p = planner(5);
  p.tick(0);
  p.start("group", 0);
  p.tick(10);
  assert.equal(p.tick(200, { allowed: ["group"] }).due, false, "only a group could come: nobody does");
  assert.deepEqual(p.tick(200, { allowed: ["group", "passer"] }), { due: true, kind: "passer" });
  p.start("passer", 200);
  p.tick(210);
  assert.deepEqual(p.tick(400, { allowed: ["group"] }), { due: true, kind: "group" }, "after someone else, a group again");
});

test("a density change applies at once to the calm under way, and 0 means nobody until it is over 0", () => {
  const p = planner(4);
  p.tick(0);
  const base = p.turn.state().calmUntil / SEC;
  p.tick(1, { density: 0.5 });
  assert.equal(p.turn.state().calmUntil / SEC, base * 2);
  p.tick(2, { density: 2 });
  assert.equal(p.turn.state().calmUntil / SEC, base / 2);
  assert.equal(p.due(2, { density: 0 }), null, "an hour at density 0");
  assert.equal(p.turn.state().calmUntil, Infinity);
  assert.equal(p.tick(4000, { density: 1 }).due, true, "back over 0, the calm is long over");
});
