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
