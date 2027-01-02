const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;

// A stand-in for Estelita that walks to whoever waits to greet her.
function fakeDog() {
  const d = { x: 700, y: 560, asleep: false, speed: 0 };
  return {
    info: () => d,
    step(target) {
      if (!target) return;
      const dx = target[0] - d.x;
      const dy = target[1] - d.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        d.x += (dx / dist) * Math.min(dist, 3);
        d.y += (dy / dist) * Math.min(dist, 3);
      }
    },
  };
}

// clock: the date and hour the run starts at (the beach groups of summer come by it, #577); none by default.
function simulate(period, minutes, seed, beach, everyMinute, clock) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  if (beach) FM.life.setBeach(beach);
  let now = clock;
  if (clock) FM.clock = { now: () => new Date(now) };
  const dog = fakeDog();
  const env = { period, waves: 0.5, light: period === "night" ? 0.4 : 1 };
  const stats = { maxPeople: 0, maxLooseDogs: 0, greetings: 0, birds: 0, kinds: new Set(), outOfLane: 0, arrivals: [], friendAt: null };
  const greeted = new Set();
  const seen = new Set();
  const ctx = fakeContext();
  for (let i = 0; i < 30 * 60 * minutes; i++) {
    const t = i * FRAME;
    if (clock) now += FRAME;
    if (everyMinute && i > 0 && i % (30 * 60) === 0) everyMinute(FM);
    life.update(1 / 30, t, env, dog.info());
    const it = life.interest(dog.info().x, dog.info().y, t);
    dog.step(it && it.kind === "greet" ? it.spot : null);
    if (it && it.kind === "greet" && !greeted.has(it.id)) {
      greeted.add(it.id);
      stats.greetings++;
    }
    if (i % 4 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
    if (stats.friendAt === null && life.friend) stats.friendAt = t / 60000;
    const people = life.entities.filter((e) => e.kind === "person");
    stats.maxPeople = Math.max(stats.maxPeople, people.length + life.families.people);
    stats.maxLooseDogs = Math.max(stats.maxLooseDogs, life.entities.filter((e) => e.kind === "dog" && !e.leashed).length);
    for (const e of life.entities) {
      const kind = e.kind === "person" ? e.style : e.kind;
      if (!seen.has(e.id)) {
        seen.add(e.id);
        stats.arrivals.push(`${kind}@${Math.round(t / 1000)}`);
      }
      stats.kinds.add(kind);
      if ((e.kind === "person" || e.kind === "dog") && e.y > FM.life.LANE_BOTTOM + 0.5) stats.outOfLane++;
      if (e.kind === "gulls" || e.kind === "sanderlings") stats.birds++;
    }
  }
  return stats;
}

test("a day on the beach: varied, never crowded, people stop to greet her", () => {
  const stats = simulate("day", 40, 5);
  assert.ok(stats.maxPeople <= 2, `people at once: ${stats.maxPeople}`);
  assert.ok(stats.maxLooseDogs <= 1, `loose dogs at once: ${stats.maxLooseDogs}`);
  assert.equal(stats.outOfLane, 0, "people and dogs stay above the overlay cards");
  assert.ok(stats.greetings >= 2, `greetings in 40 minutes: ${stats.greetings}`);
  for (const kind of ["gulls", "sanderlings", "dog", "walk", "leash"]) assert.ok(stats.kinds.has(kind), `never saw ${kind}`);
});

test("the night is quiet: no birds on the sand", () => {
  const stats = simulate("night", 30, 9);
  assert.equal(stats.birds, 0);
  assert.ok(stats.maxPeople <= 1);
});

test("nothing is scripted: different luck, different arrivals", () => {
  const a = simulate("day", 10, 1).arrivals;
  const b = simulate("day", 10, 2).arrivals;
  assert.ok(a.length >= 4 && b.length >= 4, `arrivals: ${a.length} and ${b.length}`);
  assert.notDeepEqual(a.slice(0, 6), b.slice(0, 6));
});

test("nobody walks through anybody: footprints never overlap, even with the beach full", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(8) });
  const dog = FM.estelita.create({ random: seeded(9) });
  FM.life.setDensity(2);
  const states = ["trotting", "chasing_foam", "watching_sea", "sitting", "trotting"];
  const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  let worst = 0;
  let checks = 0;
  for (let i = 0; i < 30 * 60 * 4; i++) {
    const t = i * FRAME;
    if (i % (30 * 20) === 0) {
      env.estelita = states[(i / (30 * 20)) % states.length];
      for (const k of ["dog", "leash", "person", "jogger", "person_greets", "mate"]) if (i % (30 * 40) === 0) FM.life.trigger(k);
    }
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    const bodies = life.obstacles();
    const me = dog.info();
    bodies.push({ id: "estelita", x: me.x, y: me.y, r: me.r });
    for (let a = 0; a < bodies.length; a++) {
      for (let b = a + 1; b < bodies.length; b++) {
        const ga = FM.space.toGround(bodies[a].x, bodies[a].y);
        const gb = FM.space.toGround(bodies[b].x, bodies[b].y);
        const overlap = bodies[a].r + bodies[b].r - Math.hypot(ga.X - gb.X, ga.Z - gb.Z);
        worst = Math.max(worst, overlap);
        checks++;
      }
    }
  }
  assert.ok(checks > 1000, `pairs checked: ${checks}`);
  assert.ok(worst < 0.08, `deepest overlap ${worst.toFixed(3)} m`);
});

// Pablo's case: someone walking one way while their legs walk the other. Nobody may move against the way
// their body faces, and nobody standing still may slide.
test("people and dogs only move where they face, and never slide while standing", () => {
  for (const period of ["night", "day"]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const life = FM.life.create({ random: seeded(period === "night" ? 21 : 22) });
    const dog = FM.estelita.create({ random: seeded(23) });
    FM.life.setDensity(2);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: period === "night" ? 0.42 : 1, period, life };
    const states = ["watching_sea", "trotting", "sitting", "chasing_foam"];
    let checked = 0;
    for (let i = 0; i < 30 * 60 * 5; i++) {
      const t = i * FRAME;
      if (i % (30 * 20) === 0) {
        FM.life.trigger("person_greets");
        FM.life.trigger(i % 2 ? "dog" : "leash");
        env.estelita = states[(i / (30 * 20)) % states.length];
      }
      dog.update(1 / 30, t, env);
      // Motion along the beach in ground meters (a sidestep in depth also shifts screen x by perspective).
      const before = new Map(life.entities.filter((e) => e.kind === "person" || e.kind === "dog").map((e) => [e.id, FM.space.toGround(e.x, e.y).X]));
      life.update(1 / 30, t, env, dog.info());
      for (const e of life.entities) {
        if (!before.has(e.id)) continue;
        const moved = (FM.space.toGround(e.x, e.y).X - before.get(e.id)) * 30; // m/s along the beach
        if (Math.abs(moved) > 0.06) {
          assert.ok(Math.cos(e.heading) * Math.sign(moved) > 0.5, `${period} ${e.kind} ${e.id}: moves ${moved.toFixed(2)} m/s facing ${e.heading.toFixed(2)}`);
          checked++;
        }
        if (e.kind === "person" && e.vx < 0.5) assert.ok(Math.abs(moved) < 0.02, `${period} person ${e.id} slides ${moved.toFixed(2)} m/s while standing`);
      }
    }
    assert.ok(checked > 500, `${period}: moves checked ${checked}`);
  }
});

test("dev API: trigger, density and clear", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(4) });
  const dog = fakeDog();
  const env = { period: "day", waves: 0.5, light: 1 };
  assert.equal(FM.life.trigger("dragon"), false);
  FM.life.setDensity(0);
  for (let i = 0; i < 30 * 600; i++) life.update(1 / 30, i * FRAME, env, dog.info());
  assert.equal(life.entities.length, 0, "density 0: nobody comes");
  for (const kind of FM.life.TRIGGERS) assert.equal(FM.life.trigger(kind), true, kind);
  life.update(1 / 30, 30 * 600 * FRAME, env, dog.info());
  const kinds = new Set(life.entities.map((e) => (e.kind === "person" ? e.style : e.kind)));
  for (const kind of ["gulls", "sanderlings", "dog", "walk", "jog", "leash", "mate", "chair"]) assert.ok(kinds.has(kind), kind);
  assert.ok(life.entities.some((e) => e.greet), "person_greets brings someone who stops to greet");
  FM.life.clear();
  assert.equal(life.entities.length, 0);
});

test("no person stops under the umbrella, and nobody walks through its pole", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.beach.UMBRELLA = [1080, 548];
  const life = FM.life.create({ random: seeded(23) });
  const dog = FM.estelita.create({ random: seeded(24) });
  FM.life.setDensity(2);
  const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  const u = FM.space.toGround(1080, 548);
  const still = new Map(); // seconds each one has been standing still under the shade
  let pole = 0;
  let longest = 0;
  let who = "";
  for (let i = 0; i < 30 * 60 * 5; i++) {
    const t = i * FRAME;
    if (i % (30 * 30) === 0) {
      for (const k of ["person", "leash", "mate", "chair", "person_greets", "dog"]) FM.life.trigger(k);
      if (i % (30 * 90) === 0) FM.life.interaction({ kind: i % 2 ? "pet" : "greet", name: "Ana" });
      if (i === 30 * 60 * 2) FM.life.trigger("friend");
      env.estelita = ["trotting", "watching_sea", "chasing_foam", "sitting"][(i / (30 * 30)) % 4];
    }
    const before = new Map(life.entities.filter((e) => e.kind === "person" || e.kind === "dog").map((e) => [e.id, [e.x, e.y]]));
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    for (const e of life.entities) {
      if (!before.has(e.id)) continue;
      const g = FM.space.toGround(e.x, e.y);
      const d = Math.hypot(g.X - u.X, g.Z - u.Z);
      const r = e.kind === "person" ? FM.space.FOOTPRINT.person : e.breed.withers * 0.7;
      pole = Math.max(pole, FM.space.FOOTPRINT.umbrellaPole + r - d);
      const [x0, y0] = before.get(e.id);
      const moving = Math.hypot(e.x - x0, e.y - y0) > 0.05;
      const shade = d < FM.space.FOOTPRINT.umbrellaShade;
      const s = e.kind === "person" && shade && !moving ? (still.get(e.id) || 0) + 1 / 30 : 0;
      still.set(e.id, s);
      if (s > longest) who = `${e.kind} ${e.style || ""} visit=${e.visit ? e.visit.state : ""} greet=${e.greet ? e.greet.state : ""} friend=${e.friendState || ""} sit=${(e.sit || 0).toFixed(1)}`;
      longest = Math.max(longest, s);
    }
    const me = FM.space.toGround(dog.info().x, dog.info().y);
    if (dog.info().speed < 1 && Math.hypot(me.X - u.X, me.Z - u.Z) < FM.space.FOOTPRINT.umbrellaShade) longest = Math.max(longest, 99);
  }
  assert.ok(pole < 0.1, `someone ${pole.toFixed(2)} m into the pole`);
  assert.ok(longest < 5, `someone stood still under the umbrella for ${longest.toFixed(1)} s: ${who}`);
});

// #117: on a full beach walkers met head-on, or held by the umbrella, froze for minutes. Whoever wants to walk
// (people and loose dogs whose intended speed is above 0) gets past, takes a detour or turns back: still for 10 s
// at most (turning on the spot is not standing still).
// The seeds moved with #656 (nobody new comes during a visit, so each seed is another day); the limits did not. About one
// day in ten of this crowd (six more every 30 s, several leashes by the umbrella) still jams, before it and after.
// Seed 24 (#554): a walker with a dog, held by the people round Estelita while the dog stood beside her, waited 18 s.
test("a full beach never jams: no walker stays still for more than 10 s", () => {
  for (const seed of [1, 2, 4, 5, 7, 24]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    FM.beach.UMBRELLA = [1080, 548];
    const life = FM.life.create({ random: seeded(seed) });
    const dog = FM.estelita.create({ random: seeded(seed + 100) });
    FM.life.setDensity(2);
    const env = { estelita: "trotting", waves: 0.5, bpm: 84, light: 1, period: "day", life };
    const still = new Map();
    let longest = 0;
    let who = "";
    let walkers = 0;
    for (let i = 0; i < 30 * 60 * 5; i++) {
      const t = i * FRAME;
      if (i % (30 * 30) === 0) {
        for (const k of ["person", "leash", "mate", "chair", "person_greets", "dog"]) FM.life.trigger(k);
        if (i % (30 * 90) === 0) FM.life.interaction({ kind: i % 2 ? "pet" : "greet", name: "Ana" });
        if (i === 30 * 60 * 2) FM.life.trigger("friend");
        env.estelita = ["trotting", "watching_sea", "chasing_foam", "sitting"][(i / (30 * 30)) % 4];
      }
      const walking = (e) => (e.kind === "person" || (e.kind === "dog" && !e.leashed)) && e.want > 0;
      const before = new Map(life.entities.filter((e) => e.kind === "person" || e.kind === "dog").map((e) => [e.id, { ...FM.space.toGround(e.x, e.y), heading: e.heading }]));
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      for (const e of life.entities) {
        const b = before.get(e.id);
        if (!b || !walking(e)) {
          still.delete(e.id);
          continue;
        }
        walkers++;
        const g = FM.space.toGround(e.x, e.y);
        const stands = Math.hypot(g.X - b.X, g.Z - b.Z) < 0.05 / 30 && Math.abs(e.heading - b.heading) < 1e-3;
        const s = stands ? (still.get(e.id) || 0) + 1 / 30 : 0;
        still.set(e.id, s);
        if (s > longest) {
          longest = s;
          who = `seed ${seed}: ${e.kind} ${e.style || ""} at ${Math.round(e.x)},${Math.round(e.y)} visit=${e.visit ? e.visit.state : ""} friend=${e.friendState || ""} t=${Math.round(t / 1000)} s`;
        }
      }
    }
    assert.ok(walkers > 10000, `seed ${seed}: walker frames ${walkers}`);
    assert.ok(longest <= 10, `a walker stood still for ${longest.toFixed(1)} s: ${who}`);
  }
});

// Walkers placed by hand on an empty beach: FM, life and a far-away stand-in for Estelita.
function emptyBeach(seed) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.beach.UMBRELLA = [1080, 548];
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const dog = { x: 150, y: 560, asleep: true, speed: 0 };
  const env = { period: "day", waves: 0.5, light: 1 };
  // A walker on the ground at (X, Z) meters, going dir.
  const place = (X, Z, dir) => {
    FM.life.trigger("person");
    life.update(1 / 30, 0, env, dog);
    const p = life.entities[life.entities.length - 1];
    const [x, y] = FM.space.fromGround(X, Z);
    Object.assign(p, { x, y, lane: y, dir, heading: dir === 1 ? 0 : Math.PI, vx: p.speed, avoidY: undefined });
    return p;
  };
  return { FM, life, dog, env, place };
}

// #117: held against the umbrella's pole, after 2 s the walker heads for a point past it on the free side (here
// toward the sea: someone sits past the pole on the camera side), and gets past.
test("a walker held by the umbrella's pole takes a detour on its free side and gets past", () => {
  const { FM, life, dog, env, place } = emptyBeach(41);
  const pole = FM.space.toGround(1080, 548);
  const sitter = place(pole.X - 0.9, pole.Z - 0.55, 1);
  Object.assign(sitter, { sitUntil: Infinity, sit: 1, vx: 0 });
  const p = place(pole.X + 0.47, pole.Z, -1); // the pole right ahead, too close to walk on
  const [x0, y0] = [p.x, p.y];
  let t = 0;
  // Held there for 2.2 s.
  for (; t < 2200; t += FRAME) {
    Object.assign(p, { x: x0, y: y0 });
    life.update(1 / 30, t, env, dog);
  }
  assert.ok(p.detour, "a detour waypoint after 2 s");
  assert.ok((p.detour.X - pole.X) * p.dir > 0.4, `the waypoint is past the pole (${(p.detour.X - pole.X).toFixed(2)} m)`);
  assert.ok(p.detour.Z > pole.Z + 0.4, `on the free side, toward the sea (${(p.detour.Z - pole.Z).toFixed(2)} m from the pole)`);
  const band = [FM.space.toGround(0, FM.life.LANE_BOTTOM).Z, FM.space.toGround(0, FM.beach.SHORE + 10 + 46 * env.waves + 12).Z];
  assert.ok(p.detour.Z >= band[0] && p.detour.Z <= band[1], "inside the lane band");
  // Let go: the row moves toward that side and they walk past the pole, never into it.
  let past = false;
  let closest = Infinity;
  for (const end = t + 10000; t < end && !past; t += FRAME) {
    life.update(1 / 30, t, env, dog);
    const g = FM.space.toGround(p.x, p.y);
    closest = Math.min(closest, Math.hypot(g.X - pole.X, g.Z - pole.Z));
    past = (g.X - pole.X) * p.dir > 0.8;
  }
  const g = FM.space.toGround(p.x, p.y);
  assert.ok(past, `got past the pole (${(g.X - pole.X).toFixed(2)} m along the beach)`);
  assert.ok(g.Z > pole.Z + 0.3, `went round on the sea side (${(g.Z - pole.Z).toFixed(2)} m)`);
  assert.equal(p.dir, -1, "it did not turn back");
  assert.ok(closest > FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.umbrellaPole - 0.05, `${closest.toFixed(2)} m from the pole`);
});

// #609 (seed 3 of the live day): a free walker and someone who cannot turn back (a visit, a friend's owner on
// their way to the ball) held head-on, each by the other. The walker gives way after about 2 s, not the 6 s of
// someone standing: the other's wait holds Estelita (and a friend's game) still on air.
test("a walker head-on with a visit that waits on it in turn gives way within about 2 s", () => {
  const { FM, life, dog, env, place } = emptyBeach(5);
  Object.assign(dog, { x: 1150, y: 560, asleep: false });
  life.interaction({ kind: "greet", name: "Ana" });
  let t = 0;
  let v = null;
  for (; t < 5000 && !v; t += FRAME) {
    life.update(1 / 30, t, env, dog);
    v = life.entities.find((e) => e.visit) || null;
  }
  assert.ok(v, "the visit came in");
  const g = FM.space.toGround(640, 560);
  const w = place(g.X + 0.9, g.Z, -1);
  const [x, y] = FM.space.fromGround(g.X, g.Z);
  Object.assign(v, { x, y, lane: y, dir: 1, heading: 0, vx: v.speed, avoidY: undefined });
  const pv = [v.x, v.y];
  const pw = [w.x, w.y];
  const t0 = t;
  let turned = null;
  for (; t < t0 + 12000 && turned === null; t += FRAME) {
    Object.assign(v, { x: pv[0], y: pv[1] });
    Object.assign(w, { x: pw[0], y: pw[1] });
    life.update(1 / 30, t, env, dog);
    if (w.dir === 1) turned = (t - t0) / 1000;
  }
  assert.equal(v.visit.state, "walking", "the visit still on its way");
  assert.ok(turned !== null && turned <= 3, `the walker turned back after ${turned} s`);
});

// #313: already beside the pole along the beach, the other side is across the pole's row: the detour stays on the
// walker's own side, even with someone standing past it there, never one it could only reach through the pole.
test("a walker beside the umbrella's pole keeps its detour on its own side", () => {
  for (const side of [1, -1]) {
    const { FM, life, dog, env, place } = emptyBeach(47);
    const pole = FM.space.toGround(1080, 548);
    const need = FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.umbrellaPole + 0.1;
    Object.assign(place(pole.X - need - 0.3, pole.Z + side * need, -1), { speed: 1e-6, vx: 0 }); // standing past it on that side, facing away
    const p = place(pole.X + 0.3, pole.Z + side * 0.3, -1);
    const [x0, y0] = [p.x, p.y];
    for (let t = 0; t < 2200; t += FRAME) {
      Object.assign(p, { x: x0, y: y0 }); // held there
      life.update(1 / 30, t, env, dog);
    }
    assert.ok(p.detour, `side ${side}: a detour waypoint after 2 s`);
    assert.ok((p.detour.Z - pole.Z) * side > 0, `side ${side}: the detour is across the pole (${(p.detour.Z - pole.Z).toFixed(2)} m)`);
  }
});

// #313: boxed in under the canopy (people standing ahead on its row and on both lanes beside it, the pole at its
// side), a walker does not stand there until it turns back: after a moment it squeezes past, the others stepping
// aside, and walks on its way out of the shade, never into the pole.
test("a walker boxed in under the umbrella squeezes past whoever holds it, never stands there", () => {
  for (const seed of [43, 44, 45]) {
    const { FM, life, dog, env, place } = emptyBeach(seed);
    const pole = FM.space.toGround(1080, 548);
    const Z0 = pole.Z + 0.5;
    const lane = FM.space.FOOTPRINT.person * 2 + 0.2 + 0.05;
    for (const Z of [Z0, Z0 - lane, Z0 + lane]) Object.assign(place(pole.X + 1, Z, -1), { speed: 1e-6, vx: 0 }); // standing there
    const p = place(pole.X + 0.1, Z0, 1);
    let still = 0;
    let longest = 0;
    let closest = Infinity;
    let out = false;
    for (let t = 0; t < 8000 && !out; t += FRAME) {
      const [x0, y0] = [p.x, p.y];
      life.update(1 / 30, t, env, dog);
      const g = FM.space.toGround(p.x, p.y);
      const d = Math.hypot(g.X - pole.X, g.Z - pole.Z);
      closest = Math.min(closest, d);
      still = d < FM.space.FOOTPRINT.umbrellaShade && Math.hypot(p.x - x0, p.y - y0) <= 0.05 ? still + FRAME : 0;
      longest = Math.max(longest, still);
      out = d > FM.space.FOOTPRINT.umbrellaShade + 0.5;
    }
    assert.ok(longest < 3000, `seed ${seed}: stood still under the umbrella for ${(longest / 1000).toFixed(1)} s`);
    assert.ok(out, `seed ${seed}: never got out of the shade`);
    assert.equal(p.dir, 1, `seed ${seed}: it turned back instead of squeezing past`);
    // As "no person stops under the umbrella": passing it, nobody goes 0.1 m or more into the pole.
    assert.ok(closest > FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.umbrellaPole - 0.1, `seed ${seed}: ${closest.toFixed(2)} m from the pole`);
  }
});

// #554: boxed in out of the shade (a friend's owner on one side, their dog at play on the other), a walker that just
// turned back and is held again does not turn back once more: after a moment it squeezes past, the others stepping
// aside, and walks on its way.
test("a walker held again right after turning back squeezes past, never turns back and forth", () => {
  for (const seed of [71, 72, 73]) {
    const { FM, life, dog, env, place } = emptyBeach(seed);
    const Z0 = 9.4; // the middle of the lane band, far from the umbrella
    const lane = FM.space.FOOTPRINT.person * 2 + 0.2 + 0.05;
    // A friend's owner standing right ahead (they never turn back), people standing on both lanes beside them.
    for (const Z of [Z0, Z0 - lane, Z0 + lane]) Object.assign(place(1, Z, -1), { speed: 1e-6, vx: 0 }, Z === Z0 && { friendSession: { updateOwner: () => 0 }, friendState: "standing", free: false });
    const p = place(0.1, Z0, 1);
    Object.assign(p, { turnedAt: -3000, turnedBack: 1 }); // it turned back 3 s ago, held the other way
    let past = false;
    for (let t = 0; t < 10000 && !past && p.dir === 1; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      past = FM.space.toGround(p.x, p.y).X > 2;
    }
    assert.equal(p.dir, 1, `seed ${seed}: it turned back again`);
    assert.equal(p.turnedBack, 1, `seed ${seed}: turned back ${p.turnedBack} times`);
    assert.ok(past, `seed ${seed}: never got past them`);
  }
  // Boxed in by passers-by alone, it still turns back: they may walk on, and squeezing through a crowd overlaps.
  const { FM, life, dog, env, place } = emptyBeach(74);
  for (const Z of [8.3, 9.1, 9.9, 10.7]) Object.assign(place(1, Z, -1), { speed: 1e-6, vx: 0 }); // the whole lane band
  const p = place(0.1, 9.4, 1);
  Object.assign(p, { turnedAt: -3000, turnedBack: 1 });
  for (let t = 0; t < 10000 && p.dir === 1; t += FRAME) life.update(1 / 30, t, env, dog);
  assert.equal(p.dir, -1, "boxed in by walkers it turns back");
});

// #312 with #315: two bodies pressed together at the swash were pushed apart in depth, the seaward one further
// into it every frame (with leashes taut, a whole cluster drifted to the sea and the ropes stretched). Stepping
// apart never takes a person more than STEP_UP_M (0.25 m) seaward of the row they keep: the other one steps aside.
test("stepping apart never pushes anyone into the swash: the one on the dry side steps aside", () => {
  const { FM, life, env, place } = emptyBeach(61);
  const dog = { x: 150, y: 560, asleep: true, speed: 0, nudge() {} };
  const row = FM.beach.SHORE + 10 + 46 * env.waves + 8 + 6; // the row they keep: the dry line, plus 6 px
  const edge = FM.space.toGround(640, row);
  const sea = place(edge.X, edge.Z + 0.2, 1);
  const land = place(edge.X + 0.05, edge.Z, 1);
  for (const p of [sea, land]) Object.assign(p, { speed: 1e-3, vx: 0 }); // standing there
  const r = FM.space.FOOTPRINT.person;
  for (let t = 0; t < 500; t += FRAME) {
    life.update(1 / 30, t, env, dog);
    const z = FM.space.toGround(sea.x, sea.y).Z - FM.space.toGround(sea.x, row).Z;
    assert.ok(z <= 0.25 + 1e-6, `pushed ${z.toFixed(3)} m seaward of their row`);
  }
  const a = FM.space.toGround(sea.x, sea.y);
  const b = FM.space.toGround(land.x, land.y);
  assert.ok(Math.hypot(a.X - b.X, a.Z - b.Z) > 2 * r - 0.02, "they stand apart");
});

// #117: two walkers head-on in the lane never mirror each other: each keeps to its right (dir 1 toward the camera,
// dir -1 toward the sea), and both get past, or one turns back within 10 s.
test("two walkers head-on keep to their own side and get past each other", () => {
  let passings = 0;
  for (const seed of [51, 52, 53]) {
    const { FM, life, dog, env, place } = emptyBeach(seed);
    const Z0 = 9.4; // the middle of the lane band
    const a = place(-2.5, Z0, 1);
    const b = place(2.5, Z0, -1);
    let t = 0;
    let crossed = false;
    let sides = null; // their depth when abreast
    for (; t < 10000 && !crossed && a.dir === 1 && b.dir === -1; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      const ga = FM.space.toGround(a.x, a.y);
      const gb = FM.space.toGround(b.x, b.y);
      if (!sides && ga.X >= gb.X) sides = [ga.Z - Z0, gb.Z - Z0];
      crossed = ga.X - gb.X > 1;
    }
    const turned = a.dir === -1 || b.dir === 1;
    assert.ok(crossed || turned, `seed ${seed}: neither got past nor turned back in 10 s`);
    if (crossed) {
      passings++;
      assert.ok(sides[0] < -0.1, `seed ${seed}: dir 1 stepped toward the camera (${sides[0].toFixed(2)} m)`);
      assert.ok(sides[1] > 0.1, `seed ${seed}: dir -1 stepped toward the sea (${sides[1].toFixed(2)} m)`);
    }
  }
  assert.equal(passings, 3, "on an open lane they all get past each other");
});

// #554: two walkers head-on, each on a lane taken when the other was on another row, a hand too near it now: both
// lanes are taken afresh, on the same side, and they pass each other instead of standing there until one turns back.
test("two walkers head-on whose lanes no longer clear each other take new ones and pass", () => {
  for (const seed of [55, 56, 57]) {
    const { FM, life, dog, env, place } = emptyBeach(seed);
    FM.beach.UMBRELLA = null; // nothing else on the sand, as below
    dog.x = -3000;
    const a = place(-0.15, 9.1, 1);
    const b = place(0.15, 9.75, -1); // 0.65 m apart in depth, under the 0.76 m they need
    Object.assign(a, { vx: 0, swerve: { id: b.id, Z: 9.1, side: -1 } });
    Object.assign(b, { vx: 0, swerve: { id: a.id, Z: 9.75, side: 1 } });
    let crossed = null;
    for (let t = 0; t < 8000 && crossed === null; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      if (FM.space.toGround(a.x, a.y).X - FM.space.toGround(b.x, b.y).X > 1) crossed = t / 1000;
    }
    assert.ok(a.dir === 1 && b.dir === -1, `seed ${seed}: one turned back`);
    assert.ok(crossed !== null && crossed < 5, `seed ${seed}: they stood in front of each other (passed after ${crossed} s)`);
  }
});

// #313: two walkers head-on on an empty beach, placed in the middle of the lane band and left to walk; every
// frame's rows, scales, speeds and draw order are kept for the checks.
function headOnSwerve(seed) {
  const { FM, life, dog, env, place } = emptyBeach(seed);
  FM.beach.UMBRELLA = null; // nothing else on the sand: no pole, and Estelita far off the frame
  dog.x = -3000;
  const Z0 = 9.4;
  const a = place(-6, Z0, 1);
  const b = place(6, Z0, -1);
  const frames = [];
  let abreast = null; // how far each had moved in depth when they came abreast
  for (let t = 0; t < 14000; t += FRAME) {
    life.update(1 / 30, t, env, dog);
    const ga = FM.space.toGround(a.x, a.y);
    const gb = FM.space.toGround(b.x, b.y);
    const order = life.entities.filter((e) => e.kind === "person").sort((p, q) => p.y - q.y).map((e) => e.id);
    frames.push({ a: { y: a.y, vx: a.vx, Z: ga.Z }, b: { y: b.y, vx: b.vx, Z: gb.Z }, gap: Math.hypot(ga.X - gb.X, ga.Z - gb.Z), order: [order.indexOf(a.id), order.indexOf(b.id)] });
    if (!abreast && ga.X >= gb.X) abreast = [Math.abs(ga.Z - Z0), Math.abs(gb.Z - Z0)];
    if (ga.X - gb.X > 2) break;
  }
  return { FM, a, b, frames, abreast };
}

// #313 C1: they swerve to a free lane instead of stopping, and never overlap.
test("two walkers head-on swerve to a free lane and never stop", () => {
  for (const seed of [61, 62, 63, 64]) {
    const { FM, a, b, frames, abreast } = headOnSwerve(seed);
    const R = 2 * FM.space.FOOTPRINT.person;
    assert.ok(abreast, `seed ${seed}: they never came abreast`);
    assert.ok(Math.max(...abreast) > R, `seed ${seed}: depth change by then ${abreast.map((d) => d.toFixed(2)).join(", ")} m`);
    const slowest = [Math.min(...frames.map((f) => f.a.vx)), Math.min(...frames.map((f) => f.b.vx))];
    assert.ok(slowest[0] >= a.speed / 2, `seed ${seed}: dir 1 slowed to ${(slowest[0] / a.speed).toFixed(2)} of its pace`);
    assert.ok(slowest[1] >= b.speed / 2, `seed ${seed}: dir -1 slowed to ${(slowest[1] / b.speed).toFixed(2)} of its pace`);
    const closest = Math.min(...frames.map((f) => f.gap));
    assert.ok(closest >= R, `seed ${seed}: ${closest.toFixed(2)} m apart at the closest`);
  }
});

// #313 C2: the same swerve, frame by frame: the row, the scale and the draw order follow one smooth path.
test("a swerve changes depth, scale and draw order smoothly, never in a jump", () => {
  for (const seed of [61, 62, 63, 64]) {
    const { FM, frames, abreast } = headOnSwerve(seed);
    assert.ok(abreast && Math.max(...abreast) > 2 * FM.space.FOOTPRINT.person, `seed ${seed}: no swerve to check`);
    let worstY = 0;
    let worstScale = 0;
    for (let i = 1; i < frames.length; i++) {
      const [f0, f1] = [frames[i - 1], frames[i]];
      for (const k of ["a", "b"]) {
        worstY = Math.max(worstY, Math.abs(f1[k].y - f0[k].y));
        const s0 = FM.estelita.scaleAt(f0[k].y);
        worstScale = Math.max(worstScale, Math.abs(FM.estelita.scaleAt(f1[k].y) - s0) / s0);
      }
      // The order swaps only on the frame their rows cross.
      const swapped = f1.order[0] !== f0.order[0];
      const crossed = Math.sign(f1.a.y - f1.b.y) !== Math.sign(f0.a.y - f0.b.y);
      assert.equal(swapped, crossed, `seed ${seed} frame ${i}: draw order swapped ${swapped}, rows crossed ${crossed}`);
    }
    assert.ok(worstY < 1.5, `seed ${seed}: a row moved ${worstY.toFixed(2)} px in one frame`);
    assert.ok(worstScale < 0.01, `seed ${seed}: a scale changed ${(worstScale * 100).toFixed(2)} % in one frame`);
  }
});

// #313: an empty beach with nothing on the sand but people placed by hand; sit(X, Z) seats one there for good.
function bareBeach(seed, waves) {
  const beach = emptyBeach(seed);
  beach.FM.beach.UMBRELLA = null;
  beach.dog.x = -3000;
  beach.env.waves = waves;
  beach.sit = (X, Z) => Object.assign(beach.place(X, Z, 1), { sitUntil: Infinity, sit: 1, vx: 0, sitAt: null });
  return beach;
}

// Walks p for ms; returns whether it came to a stop held by someone (under 5 % of its pace: giveWay's HELD, which
// holdOn counts as standing still), and the deepest overlap with anyone.
function walkInto(beach, p, ms) {
  const { FM, life, dog, env } = beach;
  let stopped = false;
  let overlap = -Infinity;
  const rows = [];
  for (let t = 0; t < ms && p.dir === p.startDir; t += FRAME) {
    life.update(1 / 30, t, env, dog);
    if (p.vx < p.speed * 0.05 && p.heldBy) stopped = true;
    const g = FM.space.toGround(p.x, p.y);
    rows.push(p.y);
    for (const o of life.obstacles()) {
      if (o.id === p.id) continue;
      const q = FM.space.toGround(o.x, o.y);
      overlap = Math.max(overlap, FM.space.FOOTPRINT.person + o.r - Math.hypot(g.X - q.X, g.Z - q.Z));
    }
  }
  return { stopped, overlap, rows };
}

// #313 C3: someone in the way and both lanes beside them taken: the walker stops short of them, as before.
test("with both lanes beside the way blocked, the walker stops short of them", () => {
  for (const seed of [71, 72, 73]) {
    const beach = bareBeach(seed, 0); // calm sea: a lane band wide enough for both lanes beside the one ahead
    const { FM, place, sit } = beach;
    const Z0 = 10;
    const need = FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.personSitting + 0.2;
    sit(0, Z0);
    sit(0, Z0 - need - 0.05); // on the nearer lane beside them
    sit(0, Z0 + need + 0.05); // and on the farther one
    const p = place(-5, Z0, 1);
    p.startDir = 1;
    const { stopped, overlap } = walkInto(beach, p, 12000);
    assert.ok(stopped, `seed ${seed}: the walker never stopped (vx ${p.vx.toFixed(2)}, heldBy ${p.heldBy})`);
    assert.ok(FM.space.toGround(p.x, p.y).X < -need + 0.05, `seed ${seed}: it stopped at ${FM.space.toGround(p.x, p.y).X.toFixed(2)} m, not short of them`);
    assert.ok(overlap <= 0, `seed ${seed}: ${overlap.toFixed(2)} m into someone`);
  }
});

// #313 C4: the only free side is in the swash, or below the lane band (out of the beach): it is never used, and the
// walker stops instead.
test("a walker never swerves into the swash or out of the beach: it stops instead", () => {
  const cases = [
    { edge: "sea", Z0: 10, blocked: -1 }, // near the dry line: the camera side is taken, the free one is the sea's
    { edge: "camera", Z0: 8.9, blocked: 1 }, // near LANE_BOTTOM: the sea side is taken, the free one is the camera's
  ];
  for (const { edge, Z0, blocked } of cases) {
    for (const seed of [81, 82]) {
      const beach = bareBeach(seed, 0.5);
      const { FM, env, place, sit } = beach;
      const need = FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.personSitting + 0.2;
      sit(0, Z0);
      sit(0, Z0 + blocked * (need + 0.05));
      const p = place(-5, Z0, 1);
      p.startDir = 1;
      const free = FM.space.fromGround(0, Z0 - blocked * (need + 0.05))[1];
      const dry = FM.beach.SHORE + 10 + 46 * env.waves + 8; // dryLine(env)
      assert.ok(edge === "sea" ? free < dry : free > FM.life.LANE_BOTTOM, `${edge}: the free lane is not outside the band (row ${free.toFixed(0)})`);
      const { stopped, overlap, rows } = walkInto(beach, p, 12000);
      assert.ok(Math.min(...rows) >= dry, `${edge} seed ${seed}: took row ${Math.min(...rows).toFixed(1)}, past the dry line ${dry}`);
      assert.ok(Math.max(...rows) <= FM.life.LANE_BOTTOM, `${edge} seed ${seed}: took row ${Math.max(...rows).toFixed(1)}, below LANE_BOTTOM`);
      assert.ok(stopped, `${edge} seed ${seed}: the walker never stopped (vx ${p.vx.toFixed(2)}, heldBy ${p.heldBy})`);
      assert.ok(overlap <= 0, `${edge} seed ${seed}: ${overlap.toFixed(2)} m into someone`);
    }
  }
});

// A person walking a dog, placed by hand: the person at (X, Z) going dir, the dog at (dogX, dogZ), on the ground.
function placeLeash(beach, X, Z, dir, dogX, dogZ) {
  const { FM, life, dog, env } = beach;
  FM.life.trigger("leash");
  life.update(1 / 30, 0, env, dog);
  const p = life.entities.filter((e) => e.kind === "person").pop();
  const d = life.entities.find((e) => e.kind === "dog" && e.owner === p);
  const heading = dir === 1 ? 0 : Math.PI;
  const [x, y] = FM.space.fromGround(X, Z);
  Object.assign(p, { x, y, lane: y, dir, heading, vx: p.speed, avoidY: undefined });
  const [dx, dy] = FM.space.fromGround(dogX, dogZ);
  Object.assign(d, { x: dx, y: dy, lane: dy, dir, heading, vx: 0, avoidY: undefined });
  return { p, d };
}

// The merge of #313 with #315 (seed 12 of the overlap run): a person walking a dog that was stopped short of a
// jam walked on into their own dog and pushed it into whoever held it. Their own dog, held, holds them too.
test("a person waits behind their own dog while it is held, never walks into it", () => {
  for (const seed of [91, 92, 93]) {
    const beach = bareBeach(seed, 0);
    const { FM, life, dog, env, sit } = beach;
    const Z0 = 10;
    const need = FM.space.FOOTPRINT.person + FM.space.FOOTPRINT.personSitting + 0.2;
    sit(0, Z0); // whoever holds the dog, with both lanes beside them taken
    sit(0, Z0 - need - 0.05);
    sit(0, Z0 + need + 0.05);
    const { p, d } = placeLeash(beach, -2.4, Z0, 1, -0.75, Z0);
    let worst = -Infinity;
    for (let t = 0; t < 4000; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      const a = FM.space.toGround(p.x, p.y);
      const b = FM.space.toGround(d.x, d.y);
      worst = Math.max(worst, FM.space.FOOTPRINT.person + d.breed.withers * 0.7 - Math.hypot(a.X - b.X, a.Z - b.Z));
    }
    assert.ok(d.heldBy, `seed ${seed}: the dog is not held (the test's premise)`);
    assert.ok(worst <= 0, `seed ${seed}: the person walked ${worst.toFixed(2)} m into their dog`);
    assert.ok(p.vx < p.speed * 0.05, `seed ${seed}: still walking (vx ${p.vx.toFixed(1)})`);
  }
});

// The merge of #313 with #317 (seed 12 of the overlap run): two people walking dogs head-on, each dog past the other
// person on the far side, so the ropes cross. Level with each other (just past), each still held the other: both
// stood still, each leash pulling its owner into the other, 0.18 m deep. Level or past, they walk on.
test("two people whose leashes cross head-on walk on past each other, never pressed together", () => {
  for (const seed of [97, 98, 99]) {
    const beach = bareBeach(seed, 0);
    const { FM, life, dog, env } = beach;
    const Z0 = 10;
    const a = placeLeash(beach, 0.01, Z0 + 0.25, 1, 1.3, Z0 - 0.9);
    const b = placeLeash(beach, -0.01, Z0 - 0.25, -1, -1.3, Z0 + 0.9);
    const R = 2 * FM.space.FOOTPRINT.person;
    let worst = -Infinity;
    let held = 0;
    for (let t = 0; t < 4000; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      const ga = FM.space.toGround(a.p.x, a.p.y);
      const gb = FM.space.toGround(b.p.x, b.p.y);
      worst = Math.max(worst, R - Math.hypot(ga.X - gb.X, ga.Z - gb.Z));
      if (a.p.heldBy || b.p.heldBy) held++;
    }
    assert.equal(held, 0, `seed ${seed}: held ${held} frames by the other, already level`);
    const apart = FM.space.toGround(a.p.x, a.p.y).X - FM.space.toGround(b.p.x, b.p.y).X;
    assert.ok(apart > 4, `seed ${seed}: only ${apart.toFixed(2)} m past each other`);
    assert.ok(worst < 0.1, `seed ${seed}: pressed ${worst.toFixed(2)} m into each other`);
  }
});

// The merge of #313 with #315 (seed 2 of the jam run): a dog on the leash held by the umbrella's pole went round
// it on the side away from its person, the rope wrapped round the pole and both stood still for a minute.
test("a dog on the leash goes round the umbrella's pole on its person's side", () => {
  for (const side of [1, -1]) {
    const beach = emptyBeach(95);
    beach.dog.x = -3000;
    const { FM, life, dog, env } = beach;
    FM.beach.UMBRELLA = [1080, 536]; // room for a dog on both sides of the pole, inside the lane band
    const pole = FM.space.toGround(1080, 536);
    // The person past the pole on one side, the dog right behind it, a little on the other side.
    const { p, d } = placeLeash(beach, pole.X + 0.9, pole.Z + side * 0.6, 1, pole.X - 0.55, pole.Z - side * 0.05);
    let past = false;
    let t = 0;
    for (; t < 200; t += FRAME) life.update(1 / 30, t, env, dog);
    const aim = FM.space.toGround(d.x, d.avoidY ?? d.y).Z;
    assert.ok((aim - pole.Z) * side > 0, `side ${side}: the dog heads for the other side (${(aim - pole.Z).toFixed(2)} m)`);
    for (; t < 8000 && !past; t += FRAME) {
      life.update(1 / 30, t, env, dog);
      past = FM.space.toGround(d.x, d.y).X > pole.X + 0.5;
    }
    assert.ok(past, `side ${side}: the dog never got past the pole (person ${p.heldBy}, dog ${d.heldBy})`);
  }
});

// Pablo: birds and people near the water went up and down with the waves. Anyone standing stays put on the sand;
// only what they do on purpose follows the foam (sanderlings running after it, Estelita biting it).
test("the swash carries nobody: standing people and gulls keep their place on the sand, with the biggest waves", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(31) });
  const dog = FM.estelita.create({ random: seeded(32) });
  FM.life.setDensity(0);
  const env = { estelita: "sitting", waves: 1, bpm: 84, light: 1, period: "day", life };
  const last = new Map();
  let slides = 0;
  let checks = 0;
  for (let i = 0; i < 30 * 150; i++) {
    const t = i * FRAME;
    if (i === 30 * 5) FM.life.trigger("seagulls"); // an empty beach: they land and stay
    if (i === 30 * 70) FM.life.interaction({ kind: "greet", name: "Ana" }); // someone stands with her a while
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    for (const e of life.entities) {
      if (e.kind === "person" && e.vx === 0 && !e.gone) {
        const g = FM.space.toGround(e.x, e.y);
        const prev = last.get(e.id);
        if (prev && prev.still) {
          checks++;
          if (Math.hypot(g.X - prev.X, g.Z - prev.Z) > 0.01) slides++;
        }
        last.set(e.id, { X: g.X, Z: g.Z, still: true });
      } else if (e.kind === "person") last.set(e.id, { still: false });
      if (e.kind === "gulls") {
        e.birds.forEach((b, k) => {
          const key = `${e.id}:${k}`;
          const prev = last.get(key);
          const still = b.state === "ground" && !b.hop && !b.speed;
          if (prev && prev.still && still) {
            checks++;
            if (Math.abs(b.y - prev.y) > 0.01 || Math.abs(b.x - prev.x) > 0.01) slides++;
          }
          last.set(key, { x: b.x, y: b.y, still });
        });
      }
    }
  }
  assert.ok(checks > 300, `checks: ${checks}`);
  assert.equal(slides, 0, `${slides} frames where someone standing slid with the water`);
});

const { leashRun } = require("./helpers/leash-run.js");
function leashRuns() {
  return [[8, "sleeping"], [12, "trotting"], [13, "sitting"]].map(([seed, estelita]) => leashRun(seed, estelita, true));
}
let leashResults = null;
const leashes = () => (leashResults = leashResults || leashRuns());

test("no two bodies overlap, leashed dogs and the dog friend at play included", () => {
  for (const r of leashes()) {
    assert.ok(r.pairs > 1000, `seed ${r.seed}: pairs ${r.pairs}`);
    assert.ok(r.worst < 0.15, `seed ${r.seed} (${r.estelita}): ${r.which} ${r.worst.toFixed(2)} m into each other`);
  }
});

test("a leash never stretches past its length", () => {
  for (const r of leashes()) assert.ok(r.leashed > 1000, `seed ${r.seed}: only ${r.leashed} leash frames to check`);
  for (const r of leashes()) assert.ok(r.longest <= r.max + 0.1, `seed ${r.seed}: a leash stretched to ${r.longest.toFixed(2)} m`);
});

// The same busy beach over seeds 1 to 20 at max density (#116 peaked near 4 m under stress) runs in
// tests/life-leash-1.test.js to tests/life-leash-4.test.js, five seeds a file, so the workers share them (#407);
// each also checks its runs' taut leashes, as below.
test("a taut leash never moves its dog back against its heading", () => {
  const runs = leashes();
  assert.ok(runs.reduce((n, r) => n + r.taut, 0) > 1000, "no taut leash to check");
  // A micrometer allows for the rounding of a row change (screen to ground and back).
  for (const r of runs) assert.ok(r.back <= 1e-6, `seed ${r.seed}: a taut leash moved its dog ${r.back.toExponential(2)} m back`);
});

// #140, #618, #631: rain sends her under the umbrella, and with nobody asking a storm keeps her there.
test("storm: she takes shelter under the umbrella (asleep there at night) and stays there with nobody asking", () => {
  for (const estelita of ["chasing_foam", "sleeping"]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    FM.beach.UMBRELLA = [1080, 548];
    const life = FM.life.create({ random: seeded(61) });
    const dog = FM.estelita.create({ random: seeded(62) });
    FM.life.setDensity(0);
    const env = { estelita, waves: 0.6, bpm: 84, light: 0.7, period: "day", life, weather: { precipitation: 0, temperature: 18 } };
    const pole = FM.space.toGround(1080, 548);
    let underFor = 0;
    for (let i = 0; i < 30 * 150; i++) {
      const t = i * FRAME;
      if (i === 30 * 20) env.weather = { precipitation: 0.4, drizzle: false, storm: true, temperature: 12 };
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      const me = FM.space.toGround(dog.info().x, dog.info().y);
      const d = Math.hypot(me.X - pole.X, me.Z - pole.Z);
      if (i > 30 * 20 && d < FM.space.FOOTPRINT.umbrellaShade && dog.info().speed < 3) underFor += 1 / 30;
    }
    assert.ok(life.sheltering, `${estelita}: sheltering in the storm`);
    assert.ok(underFor > 60, `${estelita}: under the umbrella ${underFor.toFixed(0)} s of the last 130`);
    if (estelita === "sleeping") assert.ok(dog.info().asleep, "asleep under the umbrella");
    else assert.ok(["down", "rest"].includes(dog.info().still), `lying there (${dog.info().still})`);
  }
});

test("rain empties the beach: far fewer people, walking fast", () => {
  const count = (weather) => {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const life = FM.life.create({ random: seeded(71) });
    const dog = FM.estelita.create({ random: seeded(72) });
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life, weather };
    const seen = new Set();
    for (let i = 0; i < 30 * 60 * 20; i++) {
      dog.update(1 / 30, i * FRAME, env);
      life.update(1 / 30, i * FRAME, env, dog.info());
      for (const e of life.entities) if (e.kind === "person") seen.add(e.id);
    }
    return seen.size;
  };
  const dry = count({ precipitation: 0, temperature: 20 });
  const wet = count({ precipitation: 0.5, temperature: 12 });
  assert.ok(wet * 3 <= dry, `people in 20 minutes: ${dry} dry, ${wet} in the rain`);
});

// Rain extras: everyone out in the rain has an umbrella or a hood; nobody does when it is dry.
test("rain: the few people out carry an umbrella or wear a hood", () => {
  const gear = (weather) => {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const life = FM.life.create({ random: seeded(81) });
    const dog = FM.estelita.create({ random: seeded(82) });
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life, weather };
    const seen = new Map();
    for (let i = 0; i < 30 * 60 * 40; i++) {
      dog.update(1 / 30, i * FRAME, env);
      life.update(1 / 30, i * FRAME, env, dog.info());
      for (const e of life.entities) if (e.kind === "person" && e.human && !e.visit && !e.owner) seen.set(e.id, e.human.look);
    }
    return [...seen.values()];
  };
  const wet = gear({ precipitation: 0.5, temperature: 12 });
  assert.ok(wet.length >= 2, `people in the rain: ${wet.length}`);
  assert.ok(wet.every((l) => l.umbrella || l.hat === "hood"), "every one has an umbrella or a hood");
  assert.ok(wet.some((l) => l.umbrella) && wet.some((l) => l.hat === "hood"), "both kinds show up");
  assert.ok(gear({ precipitation: 0, temperature: 20 }).every((l) => !l.umbrella && l.hat !== "hood"), "none when dry");
});

// #309: a chair visitor on an empty beach, set to sit at x = sitAt.
function chairBeach(seed, sitAt) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const dog = { x: 150, y: 560, asleep: true, speed: 0 };
  const env = { period: "day", waves: 0.5, light: 1 };
  FM.life.trigger("chair");
  life.update(1 / 30, 0, env, dog);
  const p = life.entities.find((e) => e.kind === "person" && e.style === "chair");
  Object.assign(p, { sitAt, sitUntil: 0 });
  const ctx = fakeContext();
  const frame = (t) => {
    life.update(1 / 30, t, env, dog);
    life.draw(ctx, t, env, "back", dog.y);
    life.draw(ctx, t, env, "front", dog.y);
    return p.human.chairDrawn;
  };
  return { FM, life, p, frame };
}

test("a chair visitor walking to their spot is drawn with the folded chair in hand every frame", () => {
  const { p, frame } = chairBeach(3, 640);
  const x0 = p.x;
  let t = FRAME;
  let frames = 0;
  for (; t < 60000 && !(p.chair && p.chair.settleAt !== null); t += FRAME) {
    const drawn = frame(t);
    if (p.chair && p.chair.settleAt !== null) break;
    assert.deepEqual({ ...drawn }, { inHand: true, open: 0 }, `t=${Math.round(t)} ms`);
    frames++;
  }
  assert.ok(Math.abs(p.x - x0) > 300, `walked ${Math.round(Math.abs(p.x - x0))} px`);
  assert.ok(frames > 100, `frames walking: ${frames}`);
  assert.ok(Math.abs(p.x - 640) < 40, `stopped at their spot (x ${Math.round(p.x)})`);
  assert.equal(p.vx, 0, "standing still when they set the chair down");
});

test("on arriving, the chair visitor opens the chair over more than a second and only then sits", () => {
  const { FM, p, frame } = chairBeach(3, 640);
  let t = FRAME;
  for (; t < 60000 && !(p.chair && p.chair.settleAt !== null); t += FRAME) frame(t);
  assert.ok(p.chair && p.chair.settleAt !== null, "they stopped at their spot");
  let prev = null;
  let rising = null;
  let opened = null;
  let satAt = null;
  for (const end = t + 8000; t < end; t += FRAME) {
    const drawn = frame(t);
    assert.ok(drawn, `t=${Math.round(t)}: the chair is drawn`);
    if (!drawn.inHand) assert.equal(p.vx, 0, `t=${Math.round(t)}: the chair on the sand never slides with them`);
    const open = drawn.inHand ? 0 : drawn.open;
    if (prev !== null) assert.ok(Math.abs(open - prev) <= 0.1, `t=${Math.round(t)}: chair open ${prev.toFixed(2)} → ${open.toFixed(2)}`);
    if (open > 0 && rising === null) rising = t;
    if (open === 1 && opened === null) opened = t;
    if (opened === null) assert.ok(p.sit < 0.05, `t=${Math.round(t)}: sitting ${p.sit.toFixed(2)} before the chair is open (${open.toFixed(2)})`);
    if (p.sit > 0.9 && satAt === null) satAt = t;
    prev = open;
  }
  assert.ok(opened !== null && rising !== null, "the chair opened");
  assert.ok(opened - rising >= 1000, `opened over ${Math.round(opened - rising)} ms`);
  assert.ok(satAt !== null && satAt > opened, "they sat once it was open");
  assert.equal(FM.human.chairPose(p.chair, t).state, "open");
  assert.equal(p.vx, 0, "they stay at their spot");
});

test("on leaving, the chair visitor stands, folds the chair and walks away with it, leaving nothing on the sand", () => {
  const { life, p, frame } = chairBeach(3, 640);
  let t = FRAME;
  for (; t < 60000 && !(p.sit > 0.95); t += FRAME) frame(t);
  assert.ok(p.sit > 0.95, "they sat on the open chair");
  p.sitUntil = t + 1000;
  const xSeated = p.x;
  let prev = 1;
  let folded = null;
  let walkedWithIt = 0;
  let gone = false;
  for (const end = t + 120000; t < end; t += FRAME) {
    const drawn = frame(t);
    if (!life.entities.includes(p)) {
      gone = true;
      break;
    }
    assert.ok(drawn, `t=${Math.round(t)}: the chair is drawn with them`);
    const open = drawn.inHand ? 0 : drawn.open;
    assert.ok(prev - open <= 0.1 && open <= prev, `t=${Math.round(t)}: chair open ${prev.toFixed(2)} → ${open.toFixed(2)}`);
    if (open < 1) assert.ok(p.sit < 0.05, `t=${Math.round(t)}: folding the chair while still sitting (${p.sit.toFixed(2)})`);
    if (!drawn.inHand) assert.ok(Math.abs(p.x - xSeated) < 1, `t=${Math.round(t)}: the chair on the sand is left ${Math.round(Math.abs(p.x - xSeated))} px behind`);
    if (open === 0 && folded === null && t > p.sitUntil) folded = t;
    if (Math.abs(p.x - xSeated) > 1) {
      assert.equal(drawn.inHand, true, `t=${Math.round(t)}: walking away without the chair in hand`);
      walkedWithIt++;
    }
    prev = open;
  }
  assert.ok(folded !== null, "the chair folded");
  assert.ok(walkedWithIt > 100, `frames walking away with it: ${walkedWithIt}`);
  assert.ok(gone, "they left the beach");
  assert.ok(!life.entities.some((e) => e.kind === "chair" || e.prop === "chair" || e.chair), "nothing of the chair is left");
});

// Issue #311: a group greeting her waves in short gestures (at most 3 s each), never a long waving.
function groupGreeting(seed, onFrame) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  FM.life.interaction({ kind: "greet_group", people: ["Rogelio", "Ana", "Leo", "Caro"].map((name) => ({ name })) });
  for (let i = 0; i < 30 * 120; i++) {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    onFrame(FM, life, t);
  }
}

test("a group greeting: each wave lasts at most 3 s, then the arm comes down", () => {
  const runs = new Map();
  const longest = new Map();
  const seen = new Map();
  let lowAfter = 0;
  groupGreeting(5, (FM, life, t) => {
    for (const g of life.gestures || []) {
      seen.set(`${g.id}:${g.start}`, g);
      assert.ok(g.duration <= 3, `gesture of ${g.duration.toFixed(2)} s`);
    }
    for (const p of life.entities.filter((e) => e.visit)) {
      const run = p.wave > 0.5 ? (runs.get(p.id) || 0) + FRAME / 1000 : 0;
      runs.set(p.id, run);
      longest.set(p.id, Math.max(longest.get(p.id) || 0, run));
      if (p.gesture === null && p.wave < 0.1) lowAfter++;
    }
  });
  assert.ok(seen.size >= 4, `${seen.size} gestures seen`);
  assert.ok(lowAfter > 0, "after a gesture the arm comes down");
  for (const [id, s] of longest) assert.ok(s <= 3, `person ${id} waved for ${s.toFixed(1)} s`);
});

test("a group greeting together: their waves are never in sync", () => {
  let together = 0;
  groupGreeting(5, (FM, life, t) => {
    const gs = life.gestures || [];
    if (gs.length < 2) return;
    together = Math.max(together, gs.length);
    const now = t / 1000;
    for (let a = 0; a < gs.length; a++) {
      for (let b = a + 1; b < gs.length; b++) {
        assert.ok(gs[a].phase !== gs[b].phase || gs[a].speed !== gs[b].speed, `people ${gs[a].id} and ${gs[b].id} share phase and speed`);
        assert.notEqual(FM.human.gestureAt(gs[a], now).swing, FM.human.gestureAt(gs[b], now).swing, "same swing at the same instant");
      }
    }
  });
  assert.ok(together >= 2, `at most ${together} people greeting at once`);
});

test("a nod in a group greeting moves the head only: the arm stays down", () => {
  let nods = 0;
  let worst = 0;
  for (const seed of [5, 8, 13]) {
    groupGreeting(seed, (FM, life) => {
      for (const p of life.entities.filter((e) => e.visit)) {
        const g = p.gesture || p.lastGesture;
        if (!g || g.kind !== "nod" || p.clap > 0.01) continue;
        nods++;
        worst = Math.max(worst, p.wave);
      }
    });
  }
  assert.ok(nods > 0, "somebody nodded");
  assert.ok(worst < 0.05, `a nodding arm raised to ${worst.toFixed(2)}`);
});

// #310: the swash reaches a walker's feet and they step away up the beach, walking, never sliding. A walker on a
// low row of an empty beach (waves 0), then the waves raised to 1: every frame until they are on the dry row is
// logged (ground position, heading, gait phase), and a while after it.
function swashRun(style) {
  const { FM, life, dog, env } = emptyBeach(51);
  env.waves = 0;
  FM.life.trigger(style);
  life.update(1 / 30, 0, env, dog);
  const p = life.entities.find((e) => e.kind === "person");
  const pet = life.entities.find((e) => e.kind === "dog" && e.owner === p) || null;
  const [x, y] = FM.space.fromGround(-3, FM.space.toGround(0, 505).Z);
  Object.assign(p, { x, y, lane: y, dir: 1, heading: 0, vx: p.speed, avoidY: undefined, greet: null });
  if (pet) Object.assign(pet, { x: x + 0.9 * FM.estelita.scaleAt(y) / FM.estelita.UNIT_M, y: y + 8, lane: y + 8, dir: 1, heading: 0 });
  let t = FRAME;
  for (; t < 1500; t += FRAME) life.update(1 / 30, t, env, dog); // walking along the shore
  env.waves = 1;
  const dry = FM.space.toGround(0, FM.beach.SHORE + 10 + 46 + 8 + 6).Z; // the dry row they must keep
  const frames = [];
  const snap = (e) => ({ ...FM.space.toGround(e.x, e.y), heading: e.heading });
  let after = 0;
  for (let i = 0; i < 30 * 12 && after < 30 * 4; i++, t += FRAME) {
    const before = { p: { ...snap(p), phase: p.human.phase }, d: pet && { ...snap(pet), phase: pet.rig.phase } };
    life.update(1 / 30, t, env, dog);
    const f = { p0: before.p, p1: { ...snap(p), phase: p.human.phase }, up: before.p.Z > dry + 0.25 };
    if (pet) {
      f.d0 = before.d;
      f.d1 = { ...snap(pet), phase: pet.rig.phase };
      f.rope = Math.hypot(f.p1.X - f.d1.X, f.p1.Z - f.d1.Z);
    }
    frames.push(f);
    if (!f.up) after++;
  }
  return { FM, p, pet, frames, dry };
}
const advanced = (a, b) => (b - a + 1) % 1; // a gait phase wraps at 1

test("C1: stepping away from the swash is walked: depth changes every frame and the steps keep pace with the ground", () => {
  const { FM, p, frames } = swashRun("person");
  const move = frames.filter((f) => f.up);
  assert.ok(move.length > 15, `frames stepping up the beach: ${move.length}`);
  let phase = 0;
  let ground = 0;
  for (const [i, f] of move.entries()) {
    assert.ok(f.p1.Z < f.p0.Z - 1e-4, `frame ${i}: no step up the beach (${(f.p0.Z - f.p1.Z).toFixed(5)} m)`);
    const q = advanced(f.p0.phase, f.p1.phase);
    assert.ok(q > 0, `frame ${i}: moved ${Math.hypot(f.p1.X - f.p0.X, f.p1.Z - f.p0.Z).toFixed(3)} m without a step`);
    phase += q;
    ground += Math.hypot(f.p1.X - f.p0.X, f.p1.Z - f.p0.Z);
  }
  // One cycle is a stride: on the move, ground per cycle stays within a walk's strides (0.42 to 0.8 of the height).
  const H = p.human.look.H * FM.estelita.UNIT_M;
  const perCycle = ground / phase;
  assert.ok(perCycle >= 0.42 * H * 0.95 && perCycle <= 0.8 * H * 1.05, `${perCycle.toFixed(2)} m per cycle for ${H.toFixed(2)} m tall`);
});

test("C2: stepping up the beach they face where they go, turning at a walker's rate, then back along the shore", () => {
  const { frames } = swashRun("person");
  const move = frames.filter((f) => f.up);
  assert.ok(move.length > 15, `frames stepping up the beach: ${move.length}`);
  const rate = 2.4 / 30 + 1e-9; // steer's rate for people, per frame
  for (const [i, f] of frames.entries()) {
    const turn = Math.atan2(Math.sin(f.p1.heading - f.p0.heading), Math.cos(f.p1.heading - f.p0.heading));
    assert.ok(Math.abs(turn) <= rate, `frame ${i}: turned ${turn.toFixed(3)} rad at once`);
    if (!f.up || !(f.p1.Z < f.p0.Z)) continue;
    // Heading π/2 faces the camera (ground Z falling): the body's direction against the move.
    const along = Math.cos(f.p1.heading) * (f.p1.X - f.p0.X) - Math.sin(f.p1.heading) * (f.p1.Z - f.p0.Z);
    assert.ok(along > 0, `frame ${i}: moves against where they face (heading ${f.p1.heading.toFixed(2)})`);
  }
  assert.ok(move.some((f) => Math.sin(f.p1.heading) > 0.5), "turned up the beach on the way");
  const last = frames[frames.length - 1].p1;
  assert.ok(Math.cos(last.heading) > 0.995, `back along the shore after the move (heading ${last.heading.toFixed(2)})`);
});

test("C3: a dog on the leash steps up with its owner, walking, and the leash keeps its length", () => {
  const { FM, pet, frames } = swashRun("leash");
  assert.ok(pet, "a dog on the leash");
  let moving = 0;
  for (const [i, f] of frames.entries()) {
    assert.ok(f.rope <= FM.life.LEASH_M + 1e-6, `frame ${i}: the leash stretched to ${f.rope.toFixed(3)} m`);
    const moved = Math.hypot(f.d1.X - f.d0.X, f.d1.Z - f.d0.Z);
    if (moved < 1e-6) continue;
    moving++;
    assert.ok(advanced(f.d0.phase, f.d1.phase) > 0, `frame ${i}: the dog moved ${moved.toFixed(3)} m without a step`);
  }
  assert.ok(moving > 30, `frames the dog moved: ${moving}`);
  const dry = FM.space.toGround(0, FM.beach.SHORE + 10 + 46 + 8 + 6).Z;
  const end = frames[frames.length - 1].d1;
  assert.ok(end.Z <= dry + 0.25, `the dog stepped up the beach too (${(end.Z - dry).toFixed(2)} m seaward of the dry row)`);
});

test("someone in a chair whom the swash reaches gets up before stepping away", () => {
  const { FM, life, dog, env } = emptyBeach(52);
  env.waves = 0;
  FM.life.trigger("chair");
  life.update(1 / 30, 0, env, dog);
  const p = life.entities.find((e) => e.kind === "person");
  const [x, y] = FM.space.fromGround(-3, FM.space.toGround(0, 505).Z);
  Object.assign(p, { x, y, lane: y, dir: 1, heading: 0, vx: 0, sit: 1, sitAt: x, sitUntil: Infinity, greet: null });
  let t = FRAME;
  for (; t < 1000; t += FRAME) life.update(1 / 30, t, env, dog);
  env.waves = 1;
  for (let i = 0; i < 30 * 6; i++, t += FRAME) {
    const before = FM.space.toGround(p.x, p.y);
    life.update(1 / 30, t, env, dog);
    const g = FM.space.toGround(p.x, p.y);
    const sit = p.sit;
    if (sit >= 0.5) assert.ok(Math.hypot(g.X - before.X, g.Z - before.Z) < 1e-9, `frame ${i}: moved while seated (sit ${sit.toFixed(2)})`);
  }
  assert.ok(p.sit < 0.1, `got up (sit ${p.sit.toFixed(2)})`);
  assert.ok(FM.space.toGround(p.x, p.y).Z <= FM.space.toGround(0, FM.beach.SHORE + 10 + 46 + 8 + 6).Z + 0.25, "and stepped up the beach");
});

// #309: the swash reaching someone in a beach chair: they get up, fold the chair and pick it up where it stands,
// and only then step away with it. The chair on the sand never slides along with them.
test("a beach chair the swash reaches is folded and picked up before stepping away, never dragged", () => {
  const { FM, life, dog, env } = emptyBeach(52);
  env.waves = 0;
  FM.life.trigger("chair");
  life.update(1 / 30, 0, env, dog);
  const p = life.entities.find((e) => e.kind === "person");
  const [x, y] = FM.space.fromGround(-3, FM.space.toGround(0, 505).Z);
  Object.assign(p, { x, y, lane: y, dir: 1, heading: 0, vx: 0, sit: 1, sitAt: x, sitUntil: Infinity, greet: null });
  let t = FRAME;
  for (; t < 1000; t += FRAME) life.update(1 / 30, t, env, dog);
  env.waves = 1;
  let onSand = 0;
  for (let i = 0; i < 30 * 10; i++, t += FRAME) {
    const before = FM.space.toGround(p.x, p.y);
    life.update(1 / 30, t, env, dog);
    const g = FM.space.toGround(p.x, p.y);
    if (FM.human.chairPose(p.chair, t).onSand) {
      onSand++;
      assert.ok(Math.hypot(g.X - before.X, g.Z - before.Z) < 1e-9, `frame ${i}: moved with the chair on the sand`);
    }
  }
  assert.ok(onSand > 30, `frames with the chair on the sand: ${onSand}`);
  assert.equal(p.chair, null, "the chair is back in the hand");
  assert.ok(FM.space.toGround(p.x, p.y).Z <= FM.space.toGround(0, FM.beach.SHORE + 10 + 46 + 8 + 6).Z + 0.25, "and stepped up the beach");
});

// #530 C2: "Estelita y la playa" in Administración sets the beach's life (FM.life.setBeach): how many come (density),
// the most people at once, and whether friends come on their own and the least minutes between them.
test("C2 (#530): setBeach caps the people at once and switches the friends' visits", () => {
  // A January afternoon, so the beach groups come too: the cap counts the walkers and them (#655).
  const january = new Date("2027-01-14T18:00:00Z").getTime();
  const low = simulate("day", 60, 5, { density: 0.5, peopleMax: 3, friends: true, friendPauseMin: 6 }, null, january);
  assert.ok(low.maxPeople <= 3, `people at once: ${low.maxPeople}`);
  // At the busiest density the cap still holds, and it is reached.
  const busy = [7, 8, 9].map((seed) => simulate("day", 60, seed, { density: 2, peopleMax: 3, friends: true, friendPauseMin: 6 }, null, january).maxPeople);
  assert.equal(Math.max(...busy), 3, `at density 2 three at once do come, and never more: ${busy}`);
  const one = simulate("day", 30, 7, { density: 2, peopleMax: 1, friends: true, friendPauseMin: 6 }, null, january);
  assert.ok(one.maxPeople <= 1, `people at once with a cap of 1: ${one.maxPeople}`);

  // Friends on (today's default): one comes within the hour by day. Off: never.
  assert.notEqual(simulate("day", 60, 5).friendAt, null, "a friend comes by day with the defaults");
  assert.equal(simulate("day", 60, 5, { density: 1, peopleMax: 2, friends: false, friendPauseMin: 6 }).friendAt, null, "friends off: no friend comes");
  // A longer pause: none before it.
  const late = simulate("day", 60, 5, { density: 1, peopleMax: 2, friends: true, friendPauseMin: 40 }).friendAt;
  assert.ok(late === null || late >= 40, `the first friend after the pause: ${late}`);
});

// A scene that reconnects gets the same "beach" settings again in its hello: that must not push the next friend back.
test("#530: the same beach settings sent again keep the next friend's time; a new pause or friends switch resets it", () => {
  const saved = { density: 1, peopleMax: 4, friends: true, friendPauseMin: 6 };
  const plain = simulate("day", 60, 5, saved).friendAt;
  assert.notEqual(plain, null, "a friend comes within the hour");
  const resent = simulate("day", 60, 5, saved, (FM) => FM.life.setBeach({ ...saved })).friendAt;
  assert.equal(resent, plain, "resending the same settings every minute does not delay the friend");
  const changed = simulate("day", 60, 5, saved, (FM) => FM.life.setBeach({ ...saved, friendPauseMin: FM.life.beach.friendPauseMin === 6 ? 7 : 6 })).friendAt;
  assert.notEqual(changed, plain, "a new pause every minute starts the friend's wait over");
});

test("C2 (#530): setBeach ignores bad values, and Laboratorio's density holds over the saved one until released", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.life.create({ random: seeded(3) });
  FM.life.setBeach({ density: 0.5, peopleMax: 3, friends: false, friendPauseMin: 10 });
  assert.equal(FM.life.density, 0.5);
  assert.deepEqual({ ...FM.life.beach }, { density: 0.5, peopleMax: 3, friends: false, friendPauseMin: 10 });
  FM.life.setBeach({ density: 9, peopleMax: 40, friends: "yes", friendPauseMin: -1 });
  assert.deepEqual({ ...FM.life.beach }, { density: 2, peopleMax: 4, friends: false, friendPauseMin: 3 }, "clamped to the ranges");
  FM.life.setBeach({ density: 0.5, peopleMax: 3, friends: true, friendPauseMin: 10 });
  FM.life.setDensity(2);
  assert.equal(FM.life.density, 2, "the Laboratorio override wins while held");
  FM.life.setBeach({ density: 1.5, peopleMax: 3, friends: true, friendPauseMin: 10 });
  assert.equal(FM.life.density, 2, "a saved change does not undo the override");
  FM.life.setDensity(null);
  assert.equal(FM.life.density, 1.5, "released: the saved value");
});

// ---- #618: in the rain she goes out when the chat asks ------------------------------------------------------

const RAIN = { precipitation: 0.4, drizzle: false, storm: false, temperature: 16 };
const DRIZZLE = { precipitation: 0.15, drizzle: true, storm: false, temperature: 22 };
const SNOW = { precipitation: 0, snow: 0.5, drizzle: false, storm: false, temperature: 0 };
const STORM = { precipitation: 0.8, drizzle: false, storm: true, temperature: 15 };

// A rainy beach with the umbrella, nobody walking by, Estelita settled in the shade after `settle` seconds.
function rainBeach(seed, weather, estelita = "watching_sea", settle = 40) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  FM.beach.UMBRELLA = [1080, 548];
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita, waves: 0.5, bpm: 84, light: 0.7, period: "day", life, weather };
  const pole = FM.space.toGround(1080, 548);
  let i = 0;
  const shadeM = () => {
    const me = FM.space.toGround(dog.info().x, dog.info().y);
    return Math.hypot(me.X - pole.X, me.Z - pole.Z);
  };
  const inShade = () => shadeM() < FM.space.FOOTPRINT.umbrellaShade;
  const step = (fn) => {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    if (fn) fn(t);
    i++;
    return t;
  };
  const run = (seconds, fn) => {
    for (const end = i + Math.round(seconds * 30); i < end; ) step(fn);
  };
  run(settle);
  return { FM, life, dog, env, inShade, shadeM, run, step, now: () => i * FRAME };
}

test("C1: in rain, drizzle or snow a voted state that takes her out takes her out 60 to 90 s, then back under the umbrella", () => {
  let seed = 600;
  for (const [name, weather] of [["rain", RAIN], ["drizzle", DRIZZLE], ["snow", SNOW]]) {
    for (const state of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
      const b = rainBeach(seed++, weather, "sitting");
      assert.ok(b.inShade() && b.life.sheltering, `${name}/${state}: sheltered before the vote`);
      b.env.estelita = state;
      assert.equal(b.FM.life.outing(state), true);
      let left = null;
      let closed = null;
      let backAt = null;
      b.run(150, (t) => {
        const o = b.life.outingState;
        if (left === null && !b.inShade()) left = t;
        if (closed === null && left !== null && !o.open) closed = t;
        if (closed !== null && backAt === null && b.inShade()) backAt = t;
      });
      const o = b.life.outingState;
      assert.ok(left !== null, `${name}/${state}: she left the shade`);
      assert.equal(o.reason, "state");
      const out = (o.until - o.since) / 1000;
      assert.ok(out >= 60 && out <= 90, `${name}/${state}: out ${out.toFixed(1)} s`);
      assert.ok(closed !== null && (closed - o.since) / 1000 <= 90.5, `${name}/${state}: the outing closed in time`);
      assert.ok(backAt !== null, `${name}/${state}: back under the umbrella`);
      assert.ok(b.life.sheltering, `${name}/${state}: sheltering again`);
    }
  }
  // A state that does not take her out is no outing.
  const b = rainBeach(700, RAIN);
  assert.equal(b.FM.life.outing("sleeping"), false);
  assert.equal(b.FM.life.outing("<script>"), false);
});

function everyVisitKind(weather, seed) {
  const visits = {
    greet: { kind: "greet", name: "Ana" },
    play: { kind: "play", name: "Beto" },
    treat: { kind: "treat", name: "Caro" },
    pet: { kind: "pet", name: "Dani" },
    greet_group: { kind: "greet_group", people: [{ name: "Eva" }, { name: "Fede" }] },
    crowd_greet: { kind: "crowd_greet", names: ["Gabi", "Hugo"], count: 12 },
    play_friend: { kind: "play_friend", name: "Ines", friend: { name: "Toto" } },
  };
  for (const [kind, m] of Object.entries(visits)) {
    const b = rainBeach(seed++, weather);
    const asked = b.now();
    assert.equal(b.FM.life.interaction(m), true);
    let started = null;
    let left = false;
    let throws = 0;
    let fetched = false;
    let ended = null;
    let backAt = null;
    const phases = new Set();
    const looks = new Map();
    b.run(240, (t) => {
      const v = b.life.visiting || (b.life.friend && { kind: "play_friend", state: b.life.friend.phase });
      if (v && started === null) started = t;
      if (v) phases.add(v.state);
      if (v && v.throws) throws = Math.max(throws, v.throws);
      if (b.life.ball && b.life.ball.state === "carried") fetched = true;
      if (!b.inShade()) left = true;
      if (started !== null && !v && ended === null) ended = t;
      if (ended !== null && backAt === null && b.inShade() && b.life.sheltering) backAt = t;
      for (const e of b.life.entities) if (e.kind === "person" && (e.visit || e.friendSession)) looks.set(e.id, e.human.look);
    });
    assert.ok(started !== null && started - asked < 1000, `${kind}: started at once (${started})`);
    assert.ok(left, `${kind}: she went out from under the umbrella`);
    assert.ok(ended !== null, `${kind}: the visit got to its end`);
    if (kind === "play") assert.ok(throws >= 1 && fetched, `${kind}: the ball was thrown and brought back`);
    if (kind === "greet" || kind === "pet" || kind === "treat") assert.ok(phases.has("with") && phases.has("bye"), `${kind}: done (${[...phases]})`);
    if (kind === "greet_group" || kind === "crowd_greet") assert.ok(phases.has("greet") || phases.has("bye") || phases.has("leaving"), `${kind}: done (${[...phases]})`);
    if (kind !== "crowd_greet") {
      assert.ok(looks.size >= 1, `${kind}: someone came`);
      for (const look of looks.values()) assert.ok(look.hat === "hood" && !look.umbrella, `${kind}: the visitor wears a hood, hands free`);
    }
    assert.ok(backAt !== null, `${kind}: back under the umbrella`);
  }
}

test("C2: in the rain every kind of visit starts at once, gets to its end with the visitor in a hood, and she goes back under the umbrella", () => {
  everyVisitKind(RAIN, 640);
});

test("C3: asking again starts a new outing; visits in line keep her out 3 minutes at most, then she rests 30 s in the shade", () => {
  // A second outing for the same state, after the first.
  const b = rainBeach(660, RAIN, "trotting");
  b.FM.life.outing("trotting");
  b.run(1);
  const first = b.life.outingState;
  assert.equal(first.open, true);
  b.run(200);
  assert.equal(b.life.outingState.open, false, "the first outing ended");
  assert.ok(b.inShade(), "back under the umbrella");
  b.FM.life.outing("trotting");
  let reopened = null;
  b.run(60, (t) => {
    if (reopened === null && b.life.outingState.open) reopened = t;
  });
  assert.ok(reopened !== null && b.life.outingState.since > first.since, "a new outing started");

  // Three visits in line.
  const v = rainBeach(661, RAIN);
  for (const name of ["Ana", "Beto", "Caro"]) v.FM.life.interaction({ kind: "play", name });
  let since = null;
  let closed = null;
  let backAt = null;
  let lastStart = null;
  let lastEnd = null;
  let late = null;
  let outOfShadeResting = false;
  let wasActive = false;
  const starts = [];
  v.run(600, (t) => {
    const o = v.life.outingState;
    if (since === null && o.open) since = o.since;
    const visit = v.life.visiting;
    const active = Boolean(visit && visit.state !== "bye" && visit.state !== "leaving");
    if (active && !wasActive) {
      starts.push(t);
      if (closed === null) {
        lastStart = t;
        v.FM.life.interaction({ kind: "play", name: `Otro ${starts.length}` }); // the line never empties
      }
    }
    if (!active && wasActive && closed === null) lastEnd = t;
    wasActive = active;
    if (since !== null && closed === null && !o.open) {
      closed = t;
      v.FM.life.interaction({ kind: "greet", name: "Dani" }); // one more, after the outing
    }
    // Back: the scene starts her rest once she has settled in the shade.
    if (closed !== null && backAt === null && !o.open && o.restUntil !== Infinity) backAt = t;
    if (backAt !== null && late === null && active) late = t;
    // The rest is no outing: she shakes at the shade's edge and settles beside the pole (#618), never farther out
    // than a step past the shade, and no outing opens.
    if (backAt !== null && late === null && (o.open || v.shadeM() > v.FM.space.FOOTPRINT.umbrellaShade + 0.2)) outOfShadeResting = true;
  });
  assert.ok(since !== null && closed !== null, "the outing opened and closed");
  assert.ok(starts.length >= 4, `visits followed one another (${starts.length})`);
  assert.ok(closed - since >= 180000, "the line kept her out up to the cap");
  assert.ok(lastStart - since <= 180000, `no visit starts past 3 minutes out (${((lastStart - since) / 1000).toFixed(0)} s)`);
  // The visit ends with the visitor's goodbye (1.6 s), which the outing waits for (#631 C6).
  assert.ok(closed - Math.max(since + 180000, lastEnd) <= 2000 || closed - lastEnd <= 2000, `back once the visit under way ended (${((closed - since) / 1000).toFixed(0)} s out)`);
  assert.ok(backAt !== null, "back under the umbrella");
  assert.ok(late !== null, "the next visit came");
  assert.ok(late - backAt >= 30000, `rested ${((late - backAt) / 1000).toFixed(1)} s first`);
  assert.equal(outOfShadeResting, false, "rested in the shade");
});

// ---- #631: in a storm she goes out when the chat asks, for less time --------------------------------------

test("#631 C1: in a storm each state that takes her out takes her out within 5 s, for 25 to 35 s, then back under the umbrella", () => {
  let seed = 800;
  for (const state of ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]) {
    const b = rainBeach(seed++, STORM, "sitting");
    assert.ok(b.inShade() && b.life.sheltering, `${state}: sheltered before the request`);
    b.env.estelita = state;
    const asked = b.now();
    assert.equal(b.FM.life.outing(state), true);
    let left = null;
    let closed = null;
    let backAt = null;
    b.run(120, (t) => {
      const o = b.life.outingState;
      if (left === null && !b.inShade()) left = t;
      if (closed === null && left !== null && !o.open) closed = t;
      if (closed !== null && backAt === null && b.inShade()) backAt = t;
    });
    const o = b.life.outingState;
    assert.ok(left !== null && left - asked <= 5000, `${state}: she left the shade within 5 s (${left === null ? "never" : left - asked} ms)`);
    assert.equal(o.reason, "state");
    const out = (o.until - o.since) / 1000;
    assert.ok(out >= 25 && out <= 35, `${state}: out ${out.toFixed(1)} s`);
    assert.ok(closed !== null && (closed - o.since) / 1000 <= 35.5, `${state}: the outing closed in time`);
    assert.ok(backAt !== null, `${state}: back under the umbrella`);
    assert.ok(b.life.sheltering, `${state}: sheltering again`);
  }
  const b0 = () => load(["estelita.js", "human.js", "life.js"]).life;
  assert.deepEqual([...b0().STORM_OUTING_MS], [25000, 35000]);
  assert.equal(b0().STORM_OUTING_MAX_MS, 90000);
});

test("#631 C2: in a storm every kind of visit starts at once, gets to its end with the visitor in a hood, and she goes back under the umbrella", () => {
  everyVisitKind(STORM, 820);
});

test("#631 C3: in a storm 4 visits in line keep her out 90 s at most plus the visit under way, then she rests 30 s in the shade", () => {
  const v = rainBeach(830, STORM);
  for (const name of ["Ana", "Beto", "Caro", "Dani"]) v.FM.life.interaction({ kind: "play", name });
  let since = null;
  let closed = null;
  let backAt = null;
  let lastStart = null;
  let lastEnd = null;
  let late = null;
  let outOfShadeResting = false;
  let wasActive = false;
  let asked = false;
  const starts = [];
  v.run(400, (t) => {
    const o = v.life.outingState;
    if (since === null && o.open) since = o.since;
    const visit = v.life.visiting;
    const active = Boolean(visit && visit.state !== "bye" && visit.state !== "leaving");
    if (active && !wasActive) {
      starts.push(t);
      if (closed === null) lastStart = t;
    }
    if (!active && wasActive && closed === null) lastEnd = t;
    wasActive = active;
    if (since !== null && closed === null && !o.open) closed = t;
    // Back: the scene starts her rest once she has settled in the shade.
    if (closed !== null && backAt === null && !o.open && o.restUntil !== Infinity) backAt = t;
    if (backAt !== null && !asked) {
      asked = true;
      v.FM.life.interaction({ kind: "greet", name: "Eva" }); // one more, once she is back
    }
    if (backAt !== null && late === null && active) late = t;
    // The rest is no outing: she shakes at the shade's edge and settles beside the pole (#618), never farther out
    // than a step past the shade, and no outing opens.
    if (backAt !== null && late === null && (o.open || v.shadeM() > v.FM.space.FOOTPRINT.umbrellaShade + 0.2)) outOfShadeResting = true;
  });
  assert.ok(since !== null && closed !== null, "the outing opened and closed");
  assert.ok(starts.length >= 2, `visits followed one another (${starts.length})`);
  assert.ok(starts.some((x) => x > closed), "visits still waited when the cap ended the outing");
  assert.ok(lastStart - since <= 90000, `no visit starts past 90 s out (${((lastStart - since) / 1000).toFixed(0)} s)`);
  assert.ok(closed - Math.max(since + 90000, lastEnd) <= 2000, `out 90 s at most plus the visit under way (its goodbye included) (${((closed - since) / 1000).toFixed(1)} s out, last visit ended at ${((lastEnd - since) / 1000).toFixed(1)} s)`);
  assert.ok(backAt !== null, "back under the umbrella");
  assert.ok(late !== null, "the next visit came");
  assert.ok(late - backAt >= 30000, `rested ${((late - backAt) / 1000).toFixed(1)} s first`);
  assert.equal(outOfShadeResting, false, "rested in the shade");
});

// Her place in the shade is measured as #618 measured it (tests/estelita.test.js C5): under the canopy, or within
// 0.5 m of her spot beside the pole, where her small moments (turning over) take her.
test("#631 C5: in a storm with nobody asking for 10 minutes she never leaves the shade", () => {
  for (const [seed, estelita] of [[840, "trotting"], [841, "chasing_foam"], [842, "sitting"], [843, "sleeping"]]) {
    const b = rainBeach(seed, STORM, estelita);
    const pole = b.FM.space.toGround(1080, 548);
    const spot = { X: pole.X - 0.25, Z: Math.max(1, pole.Z - 0.45) };
    const inPlace = () => {
      const me = b.FM.space.toGround(b.dog.info().x, b.dog.info().y);
      return b.inShade() || Math.hypot(me.X - spot.X, me.Z - spot.Z) < 0.5;
    };
    let out = 0;
    let opened = false;
    let sampled = 0;
    let next = b.now();
    b.run(600, (t) => {
      if (b.life.outingState.open) opened = true;
      if (t < next) return;
      next += 1000; // sampled every second
      sampled++;
      if (!inPlace()) out++;
    });
    assert.ok(sampled >= 599, `${estelita}: sampled ${sampled} s`);
    assert.equal(out, 0, `${estelita}: out of the shade ${out} s of 600`);
    assert.equal(opened, false, `${estelita}: no outing on her own`);
    assert.ok(b.life.sheltering, `${estelita}: sheltering`);
    // What kept her in was that nobody asked, never the storm: asked now, she goes out (#631).
    b.env.estelita = "trotting";
    b.FM.life.outing("trotting");
    let left = false;
    b.run(5, () => {
      if (!inPlace()) left = true;
    });
    assert.ok(left && b.life.outingState.open, `${estelita}: asked after 10 minutes, she goes out`);
  }
});

test("#631: back from a storm's outing she trots in, and a storm that comes again later sends her running", () => {
  const b = rainBeach(850, STORM, "trotting");
  const gait = () => b.life.interest(b.dog.info().x, b.dog.info().y, b.now()).gait;
  assert.equal(gait(), "run", "the storm's first run to the umbrella");
  b.FM.life.outing("trotting");
  let back = null;
  b.run(90, () => {
    const o = b.life.outingState;
    if (o.since && !o.open && back === null) back = gait();
  });
  assert.equal(back, "trot", "back from the outing she trots");
  b.env.weather = RAIN;
  b.run(5);
  b.env.weather = STORM;
  b.run(1);
  assert.equal(gait(), "run", "a new storm sends her running in");
});

// #618 C7, #631 C6: an outing at 30 fps, out, back and the shake, never jumps: in the rain, in a storm (a voted state
// and a visit), and when a storm starts while she is out, which cuts the outing to the storm's times instead of
// sending her running back.
test("C7: an outing in the rain or a storm at 30 fps, out, back, the shake and a storm starting while she is out, never jumps", () => {
  // Paws swing fast in a lope; a pop or a teleport is far bigger (the same steps as estelita.test.js).
  const limits = { x: 14, y: 6, heading: 0.2, hipH: 5, tilt: 0.12, neck: 0.25, head: 0.25, tail: 0.3, flF: 20, hlF: 20 };
  const cases = [
    { name: "rain/chasing_foam", weather: RAIN, state: "chasing_foam" },
    { name: "rain/trotting + storm at 30 s", weather: RAIN, state: "trotting", stormAt: 30 },
    { name: "rain/watching_sea + storm at 10 s", weather: RAIN, state: "watching_sea", stormAt: 10 },
    { name: "storm/watching_sea", weather: STORM, state: "watching_sea" },
    { name: "storm/chasing_foam", weather: STORM, state: "chasing_foam" },
    { name: "rain/greet visit", weather: RAIN, state: "sitting", visit: { kind: "greet", name: "Ana" } },
    { name: "storm/greet visit", weather: STORM, state: "sitting", visit: { kind: "greet", name: "Ana" } },
    { name: "storm/pet visit", weather: STORM, state: "sitting", visit: { kind: "pet", name: "Caro" } },
    { name: "rain/greet visit + storm at 8 s", weather: RAIN, state: "sitting", visit: { kind: "greet", name: "Beto" }, stormAt: 8 },
  ];
  for (const c of cases) {
    const b = rainBeach(690, c.weather, c.state);
    const ctx = fakeContext();
    if (c.visit) b.FM.life.interaction(c.visit);
    else b.FM.life.outing(c.state);
    let prev = null;
    let shook = 0;
    let left = false;
    let since = null;
    let closed = null;
    let visitUnderWayAtStorm = false;
    const start = b.now();
    b.run(200, (t) => {
      if (c.stormAt !== undefined && t - start >= c.stormAt * 1000 && b.env.weather !== STORM) {
        b.env.weather = STORM;
        visitUnderWayAtStorm = Boolean(b.life.visiting);
      }
      b.dog.draw(ctx, t, b.env);
      const now = b.dog.sample();
      if (prev) {
        for (const key of Object.keys(limits)) {
          let delta = Math.abs(now[key] - prev[key]);
          if (key === "heading" || key === "head") delta = Math.abs(Math.atan2(Math.sin(now[key] - prev[key]), Math.cos(now[key] - prev[key])));
          assert.ok(delta <= limits[key], `${c.name} at ${((t - start) / 1000).toFixed(2)} s: ${key} jumped ${delta.toFixed(3)}`);
        }
      }
      prev = now;
      const o = b.life.outingState;
      if (since === null && o.open) since = o.since;
      if (since !== null && closed === null && !o.open) closed = t;
      if (!b.inShade()) left = true;
      shook = Math.max(shook, b.dog.info().shakes);
    });
    assert.ok(left && since !== null, `${c.name}: she went out`);
    assert.ok(closed !== null, `${c.name}: the outing ended`);
    assert.ok(shook >= 2, `${c.name}: she shook when back (${shook})`);
    assert.ok(b.inShade() && b.life.sheltering, `${c.name}: back under the umbrella`);
    if (c.weather === STORM && !c.visit) assert.ok((closed - since) / 1000 <= 35.5, `${c.name}: a storm's outing (${((closed - since) / 1000).toFixed(1)} s)`);
    if (c.stormAt !== undefined && !c.visit) {
      // Cut to the storm's times: past them already, it ends at once; else at its storm time.
      const stormT = start + c.stormAt * 1000;
      assert.ok(closed >= stormT || closed - since <= 35500, `${c.name}: the storm cut the outing`);
      assert.ok(closed - since <= Math.max(35500, stormT - since + 1000), `${c.name}: ended as a storm's outing (${((closed - since) / 1000).toFixed(1)} s)`);
    }
    if (c.stormAt !== undefined && c.visit) assert.ok(visitUnderWayAtStorm && closed - since <= 90000 + 60000, `${c.name}: the visit under way ended, then back`);
  }
});
