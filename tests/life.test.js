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

function simulate(period, minutes, seed) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = fakeDog();
  const env = { period, waves: 0.5, light: period === "night" ? 0.4 : 1 };
  const stats = { maxPeople: 0, maxLooseDogs: 0, greetings: 0, birds: 0, kinds: new Set(), outOfLane: 0, arrivals: [] };
  const greeted = new Set();
  const seen = new Set();
  const ctx = fakeContext();
  for (let i = 0; i < 30 * 60 * minutes; i++) {
    const t = i * FRAME;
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
    const people = life.entities.filter((e) => e.kind === "person");
    stats.maxPeople = Math.max(stats.maxPeople, people.length);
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
  const life = FM.life.create({ random: seeded(17) });
  const dog = FM.estelita.create({ random: seeded(18) });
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
test("a full beach never jams: no walker stays still for more than 10 s", () => {
  for (let seed = 1; seed <= 5; seed++) {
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

// Pablo's leash across half the beach, and two dogs drawn inside each other: a leash is a physical constraint,
// and every pair keeps its footprint (owner and dog, leashed dogs, the dog friend at play included).
// #116: the person keeps the leash: every frame it stays within its length, and a taut leash never moves its
// dog back against its own heading. With bodies, the overlap between footprints is measured too.
function leashRun(seed, estelita, bodies) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(2);
  const env = { estelita, waves: 0.5, bpm: 84, light: 1, period: "day", life };
  let longest = 0;
  let worst = 0;
  let pairs = 0;
  let which = "";
  let leashed = 0;
  let taut = 0;
  let back = 0;
  const before = new Map(); // dog → { X, taut } as of the last frame
  for (let i = 0; i < 30 * 60 * 3; i++) {
    const t = i * FRAME;
    if (i % (30 * 15) === 0) for (const k of ["leash", "leash", "dog", "person"]) FM.life.trigger(k);
    if (i === 30 * 60) FM.life.trigger("friend");
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    const now = new Map();
    for (const d of life.entities) {
      if (d.kind !== "dog" || !d.leashed || !d.owner) continue;
      const a = FM.space.toGround(d.x, d.y);
      const b = FM.space.toGround(d.owner.x, d.owner.y);
      const length = Math.hypot(a.X - b.X, a.Z - b.Z);
      leashed++;
      longest = Math.max(longest, length);
      const last = before.get(d);
      if (last && last.taut) {
        taut++;
        back = Math.max(back, (last.X - a.X) * d.dir);
      }
      now.set(d, { X: a.X, taut: length >= FM.life.LEASH_M - 0.1 });
    }
    before.clear();
    for (const [d, v] of now) before.set(d, v);
    if (!bodies) continue;
    // On screen (people waiting to come in off the edge do not show).
    const all = life.obstacles().filter((o) => o.id !== "umbrella" && o.x > 0 && o.x < 1280);
    const me = dog.info();
    all.push({ id: "estelita", x: me.x, y: me.y, r: me.r });
    for (let a = 0; a < all.length; a++) {
      for (let b = a + 1; b < all.length; b++) {
        const ga = FM.space.toGround(all[a].x, all[a].y);
        const gb = FM.space.toGround(all[b].x, all[b].y);
        const o = all[a].r + all[b].r - Math.hypot(ga.X - gb.X, ga.Z - gb.Z);
        if (o > worst) {
          worst = o;
          const kind = (id) => {
            const e = life.entities.find((x) => x.id === id);
            return e ? `${e.kind}${e.leashed ? "(leash)" : ""}${e.friendSession ? "(friend)" : ""}${e.style ? `:${e.style}` : ""}` : id;
          };
          which = `${kind(all[a].id)} / ${kind(all[b].id)}`;
        }
        pairs++;
      }
    }
  }
  return { seed, estelita, longest, worst, which, pairs, leashed, taut, back, max: FM.life.LEASH_M };
}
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

// The same busy beach over many seeds (#116 peaked near 4 m under stress).
let stressResults = null;
const stress = () => (stressResults = stressResults || Array.from({ length: 20 }, (_, i) => leashRun(i + 1, ["sleeping", "trotting", "sitting"][(i + 1) % 3], false)));

test("a leash never stretches past 1.9 m, seeds 1 to 20 at max density", () => {
  for (const r of stress()) assert.ok(r.longest <= 1.9, `seed ${r.seed}: a leash stretched to ${r.longest.toFixed(2)} m`);
});

test("a taut leash never moves its dog back against its heading", () => {
  const runs = [...leashes(), ...stress()];
  assert.ok(runs.reduce((n, r) => n + r.taut, 0) > 1000, "no taut leash to check");
  // A micrometer allows for the rounding of a row change (screen to ground and back).
  for (const r of runs) assert.ok(r.back <= 1e-6, `seed ${r.seed}: a taut leash moved its dog ${r.back.toExponential(2)} m back`);
});

// #140: any rain and she goes under the umbrella, dry, and stays there; the beach empties; visits wait.
test("rain: she takes shelter under the umbrella (asleep there at night), visits wait, the beach empties", () => {
  for (const estelita of ["chasing_foam", "sleeping"]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    FM.beach.UMBRELLA = [1080, 548];
    const life = FM.life.create({ random: seeded(61) });
    const dog = FM.estelita.create({ random: seeded(62) });
    FM.life.setDensity(0);
    const env = { estelita, waves: 0.6, bpm: 84, light: 0.7, period: "day", life, weather: { precipitation: 0, temperature: 18 } };
    const pole = FM.space.toGround(1080, 548);
    let underFor = 0;
    let visited = false;
    for (let i = 0; i < 30 * 150; i++) {
      const t = i * FRAME;
      if (i === 30 * 20) {
        env.weather = { precipitation: 0.4, drizzle: false, storm: false, temperature: 12 };
        FM.life.interaction({ kind: "greet", name: "Ana" });
      }
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      if (life.visiting) visited = true;
      const me = FM.space.toGround(dog.info().x, dog.info().y);
      const d = Math.hypot(me.X - pole.X, me.Z - pole.Z);
      if (i > 30 * 20 && d < FM.space.FOOTPRINT.umbrellaShade && dog.info().speed < 3) underFor += 1 / 30;
    }
    assert.ok(life.sheltering, `${estelita}: sheltering in the rain`);
    assert.ok(underFor > 60, `${estelita}: under the umbrella ${underFor.toFixed(0)} s of the last 130`);
    if (estelita === "sleeping") assert.ok(dog.info().asleep, "asleep under the umbrella");
    else assert.ok(["down", "rest"].includes(dog.info().still), `lying there (${dog.info().still})`);
    assert.equal(visited, false, "the visit waits until it clears");
    // It clears: the visit comes.
    env.weather = { precipitation: 0, temperature: 18 };
    let came = false;
    for (let i = 30 * 150; i < 30 * 200; i++) {
      dog.update(1 / 30, i * FRAME, env);
      life.update(1 / 30, i * FRAME, env, dog.info());
      if (life.visiting) came = true;
    }
    assert.ok(came, `${estelita}: the visit came once it cleared`);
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
