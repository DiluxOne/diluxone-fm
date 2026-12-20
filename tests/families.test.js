// Groups who spend a while at the beach in summer (#577, scene/families.js): when they come, how the water covers
// them, their ball, how they leave and how they fit with Estelita's visits.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const HOUR = 3600000;
// Argentina is UTC−3: 15:00 there is 18:00 UTC.
const at = (iso) => new Date(iso).getTime();
const JANUARY_15H = at("2027-01-14T18:00:00Z");
const CLEAR_25 = { temperature: 25, precipitation: 0, windKmh: 10, storm: false };

// A stand-in for Estelita that walks to whoever waits to greet her.
function fakeDog() {
  const d = { x: 700, y: 600, asleep: false, speed: 0, r: 0.42 };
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

// The beach with its clock at `start` (ms, UTC) moving with the frames, and the weather given.
function beach({ start = JANUARY_15H, weather = CLEAR_25, seed = 1, period = "day", density = 1, files = [] } = {}) {
  const FM = load(["estelita.js", "human.js", ...files, "life.js"]);
  let now = start;
  FM.clock = { now: () => new Date(now) };
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(density);
  const env = { period, waves: 0.5, light: period === "night" ? 0.4 : 1, weather };
  return {
    FM,
    life,
    env,
    // Runs `seconds` at `fps`, calling each(t) after every frame.
    run(dog, seconds, fps = 10, each = () => {}) {
      const dt = 1 / fps;
      for (let i = 0; i < seconds * fps; i++) {
        const t = (now - start) + dt * 1000;
        now += dt * 1000;
        life.update(dt, t, env, dog.info());
        const it = life.interest(dog.info().x, dog.info().y, t);
        if (dog.step) dog.step(it && it.kind === "greet" ? it.spot : null);
        each(t);
      }
    },
  };
}

test("C1: a January afternoon at 25 °C: 1 to 3 groups, at most 8 of their people, some in the sea, some with a ball", () => {
  const SEEDS = [1, 2];
  for (const seed of SEEDS) {
    const b = beach({ seed });
    const dog = fakeDog();
    const seen = { maxGroups: 0, minGroups: Infinity, maxPeople: 0, sea: new Set(), ball: new Set(), inWater: 0 };
    let t0 = null;
    b.run(dog, 3600, 10, (t) => {
      const st = b.life.families;
      if (t0 === null && st.groups.length) t0 = t;
      seen.maxPeople = Math.max(seen.maxPeople, st.people);
      seen.maxGroups = Math.max(seen.maxGroups, st.groups.length);
      if (t0 !== null && t - t0 > 60000) seen.minGroups = Math.min(seen.minGroups, st.groups.length);
      for (const g of st.groups) {
        if (g.activity === "sea" && g.members.some((m) => m.depth > 0.2)) seen.sea.add(g.id);
        if (g.activity === "ball" && g.ball) seen.ball.add(g.id);
      }
    });
    assert.ok(t0 !== null && t0 < 30000, `seed ${seed}: the first group comes soon (${t0} ms)`);
    assert.ok(seen.maxGroups <= 3 && seen.minGroups >= 1, `seed ${seed}: groups at a time ${seen.minGroups}..${seen.maxGroups}`);
    assert.ok(seen.maxPeople <= 8, `seed ${seed}: people of the groups at once: ${seen.maxPeople}`);
    assert.ok(seen.sea.size >= 1, `seed ${seed}: nobody went into the sea`);
    assert.ok(seen.ball.size >= 1, `seed ${seed}: nobody played with a ball`);
  }
});
