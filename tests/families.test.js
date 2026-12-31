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

test("C1: a January afternoon at 25 °C: one group at a time, at most peopleMax of its people, some in the sea, some with a ball", () => {
  const SEEDS = [1, 2, 3];
  const activities = { sea: 0, ball: 0 };
  for (const seed of SEEDS) {
    const b = beach({ seed });
    const dog = fakeDog();
    const seen = { maxGroups: 0, maxPeople: 0, ids: new Set(), sea: new Set(), ball: new Set() };
    b.run(dog, 3600, 10, () => {
      const st = b.life.families;
      seen.maxPeople = Math.max(seen.maxPeople, st.people);
      seen.maxGroups = Math.max(seen.maxGroups, st.groups.length);
      for (const g of st.groups) {
        seen.ids.add(g.id);
        if (g.activity === "sea" && g.members.some((m) => m.depth > 0.2)) seen.sea.add(g.id);
        if (g.activity === "ball" && g.ball) seen.ball.add(g.id);
      }
    });
    assert.ok(seen.ids.size >= 2, `seed ${seed}: groups that came in the hour: ${seen.ids.size}`);
    assert.equal(seen.maxGroups, 1, `seed ${seed}: one group at a time`);
    assert.ok(seen.maxPeople <= b.life.beach.peopleMax, `seed ${seed}: people of the groups at once: ${seen.maxPeople}`);
    activities.sea += seen.sea.size;
    activities.ball += seen.ball.size;
  }
  assert.ok(activities.sea >= 1, "nobody went into the sea");
  assert.ok(activities.ball >= 1, "nobody played with a ball");
});

test("C2: July, night, rain or wind from 40 km/h: nobody goes into the sea, and groups come only when they may", () => {
  // The plan itself, from the date, the hour, the weather and the period.
  const { groupPlan } = beach().FM.families;
  const plan = (iso, weather, period = "day") => groupPlan(new Date(iso), null, weather, period);
  assert.equal(plan("2027-07-14T18:00:00Z", CLEAR_25).may, false, "July");
  assert.equal(plan("2027-05-14T18:00:00Z", CLEAR_25).may, false, "May");
  assert.equal(plan("2027-01-15T02:00:00Z", CLEAR_25, "night").may, false, "night");
  assert.equal(plan("2027-01-14T22:00:00Z", CLEAR_25, "dusk").may, false, "dusk");
  assert.equal(plan("2027-01-14T22:00:00Z", CLEAR_25, "dusk").leave, true, "at dusk they finish and leave");
  assert.deepEqual([plan("2027-11-14T18:00:00Z", CLEAR_25).may, plan("2027-04-14T18:00:00Z", CLEAR_25).may], [true, true], "November and April");
  assert.deepEqual({ ...plan("2027-01-14T18:00:00Z", CLEAR_25) }, { may: true, sea: true, leave: false, wet: false }, "a January afternoon: whether one may come, and what it may do");
  assert.equal(plan("2027-01-14T12:00:00Z", CLEAR_25).may, true, "a January morning");
  assert.equal(plan("2027-01-14T18:00:00Z", { ...CLEAR_25, windKmh: 40 }).sea, false, "wind from 40 km/h");
  assert.equal(plan("2027-01-14T18:00:00Z", { ...CLEAR_25, temperature: 20 }).sea, false, "20 °C");
  assert.equal(plan("2027-01-14T18:00:00Z", { ...CLEAR_25, temperature: 20 }).may, true, "20 °C: they still play on the sand");
  assert.equal(plan("2027-01-14T18:00:00Z", { ...CLEAR_25, temperature: 16 }).may, false, "16 °C");
  assert.equal(plan("2027-01-14T18:00:00Z", null).sea, true, "with no reading, the date and the hour decide");
  const rain = plan("2027-01-14T18:00:00Z", { ...CLEAR_25, precipitation: 0.5 });
  assert.deepEqual([rain.may, rain.leave, rain.wet], [false, true, true], "rain");

  // The beach as it runs: nobody in the sea, and groups only where the plan brings them.
  const run = (options, seconds) => {
    const b = beach(options);
    const out = { groups: 0, sea: 0, ids: new Set() };
    b.run(fakeDog(), seconds, 10, () => {
      const st = b.life.families;
      for (const g of st.groups) out.ids.add(g.id);
      out.groups = Math.max(out.groups, st.groups.length);
      // In the sea: a group that went for it, or anyone deeper than the foam at the edge.
      for (const g of st.groups) for (const m of g.members) if (g.activity === "sea" || m.depth > 0.15) out.sea++;
    });
    out.ids = out.ids.size;
    return out;
  };
  const july = run({ start: at("2027-07-14T18:00:00Z") }, 900);
  assert.deepEqual([july.ids, july.sea], [0, 0], "July: nobody");
  const night = run({ start: at("2027-01-15T02:00:00Z"), period: "night" }, 900);
  assert.deepEqual([night.ids, night.sea], [0, 0], "night: nobody");
  const rainy = run({ weather: { ...CLEAR_25, precipitation: 0.5 } }, 900);
  assert.deepEqual([rainy.ids, rainy.sea], [0, 0], "rain: nobody");
  const windy = run({ weather: { ...CLEAR_25, windKmh: 45 }, seed: 4 }, 1800);
  assert.ok(windy.ids >= 1, "wind: groups still come to play on the sand");
  assert.equal(windy.sea, 0, "wind: nobody in the sea");
  const cool = run({ weather: { ...CLEAR_25, temperature: 20 }, seed: 5 }, 1200);
  assert.ok(cool.ids >= 1 && cool.sea === 0, `20 °C: ${cool.ids} groups, ${cool.sea} frames in the sea`);
  const april = run({ start: at("2027-04-14T18:00:00Z"), seed: 6 }, 1800);
  assert.ok(april.groups <= 1, `April: at most 1 group (${april.groups})`);

  // Rain starting: the ones in the water come out and they all leave.
  const b = beach({ seed: 1 }); // one whose first group goes into the sea, past the knees
  const inWater = () => b.life.families.groups.some((g) => g.members.some((m) => m.depth > 0.2));
  for (let i = 0; i < 3600 && !inWater(); i++) b.run(fakeDog(), 1);
  assert.ok(inWater(), "a group is in the water");
  b.env.weather = { ...CLEAR_25, precipitation: 0.5 };
  b.run(fakeDog(), 90);
  assert.equal(b.life.families.groups.length, 0, "after a minute and a half of rain the beach is empty of groups");
});

test("C3: in the sea the water covers them by the depth where they stand, nobody jumps, and children stay at knee depth", () => {
  let children = 0;
  let deep = 0;
  let wetOut = 0;
  for (const seed of [1, 2, 7, 8, 9, 12]) {
    const b = beach({ seed, density: 0 });
    const { families } = b.FM;
    const ctx = fakeContext();
    const dog = fakeDog();
    const dt = 1 / 30;
    const last = new Map();
    let worstStep = 0;
    let worstChild = 0;
    let farChild = 0;
    let coverOff = 0;
    b.FM.life.trigger("family_sea");
    b.run(dog, 700, 30, (t) => {
      if (Math.round(t / dt / 1000) % 3 === 0) {
        b.life.draw(ctx, t, b.env, "shadows");
        b.life.draw(ctx, t, b.env, "back", dog.info().y);
        b.life.draw(ctx, t, b.env, "front", dog.info().y);
      }
      for (const g of b.life.families.groups) {
        const grown = g.members.filter((m) => !m.child);
        for (const m of g.members) {
          const was = last.get(m.id);
          if (was) worstStep = Math.max(worstStep, Math.hypot(m.X - was.X, m.Z - was.Z) / dt);
          last.set(m.id, m);
          // The water line: the depth where they stand, less a jump (more while floating).
          const depth = families.depthAt(m.x, m.y, t, b.env.waves);
          coverOff = Math.max(coverOff, Math.abs(m.cover - Math.max(0, depth - m.lift)), Math.abs(m.depth - depth));
          if (!m.child && m.depth > 0.7) deep++;
          if (m.wet > 0.5 && m.depth === 0 && g.leaving) wetOut++;
          if (!m.child) continue;
          worstChild = Math.max(worstChild, m.depth);
          if (m.depth > 0.02) farChild = Math.max(farChild, Math.min(...grown.map((a) => Math.hypot(a.X - m.X, a.Z - m.Z))));
        }
        if (g.members.some((m) => m.child)) children++;
      }
    });
    assert.ok(coverOff < 1e-9, `seed ${seed}: the water line is off the depth by ${coverOff} m`);
    assert.ok(worstStep <= families.MAX_STEP_MS + 1e-6, `seed ${seed}: someone moved at ${worstStep.toFixed(2)} m/s in a frame`);
    assert.ok(worstChild <= families.CHILD_MAX_DEPTH, `seed ${seed}: a child went ${worstChild.toFixed(2)} m deep`);
    assert.ok(farChild <= families.NEAR_ADULT_M, `seed ${seed}: a child in the water ${farChild.toFixed(2)} m from the nearest adult`);
    assert.equal(b.life.families.groups.length, 0, `seed ${seed}: they came out and left`);
  }
  assert.ok(children > 0, "some groups brought children");
  assert.ok(deep > 0, "some adults went to the waist or the chest");
  assert.ok(wetOut > 0, "they came out wet");
});

test("C4: a group's ball is always in a hand, at a foot, rolling, or on an arc with its shadow", () => {
  const states = new Set();
  const modes = new Set();
  let checked = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const b = beach({ seed, density: 0 });
    const { FM } = b;
    const ctx = fakeContext();
    const dog = fakeDog();
    const last = new Map();
    FM.life.trigger("family_ball");
    b.run(dog, 400, 30, (t) => {
      b.life.draw(ctx, t, b.env, "back", dog.info().y);
      b.life.draw(ctx, t, b.env, "front", dog.info().y);
      for (const g of b.life.families.groups) {
        const q = g.ball;
        if (!q) {
          last.delete(g.id);
          continue;
        }
        modes.add(g.mode);
        states.add(q.state);
        checked++;
        const where = `seed ${seed} at ${Math.round(t)} ms, ${q.state}`;
        assert.ok(["held", "foot", "rolling", "arc"].includes(q.state), where);
        const by = g.members.find((m) => m.id === q.by);
        assert.ok(by, `${where}: whose ball`);
        const sand = q.sy - q.lift - q.r; // its centre resting on the sand there
        if (q.state === "held") {
          const hand = FM.ball.handAnchor(by);
          assert.ok(Math.hypot(hand.x - q.x, hand.y - q.y) < 1, `${where}: not in the hand`);
        } else if (q.state === "foot") {
          const foot = FM.ball.footAnchor(by);
          const under = FM.space.toGround(q.sx, q.sy);
          assert.ok(Math.hypot(foot.X - under.X, foot.Z - under.Z) < 1e-6 && Math.abs(q.y - sand) < 1e-6, `${where}: not at the foot`);
        } else if (q.state === "rolling") {
          assert.ok(Math.abs(q.y - sand) < 1e-6, `${where}: off the sand`);
        } else {
          assert.ok(q.shadow && q.y <= sand + 1e-6, `${where}: an arc with its shadow, above the sand`);
        }
        const was = last.get(g.id);
        if (was) assert.ok(Math.hypot(q.x - was.x, q.y - was.y) < 40, `${where}: the ball jumped ${Math.hypot(q.x - was.x, q.y - was.y).toFixed(1)} px`);
        last.set(g.id, q);
      }
    });
  }
  assert.ok(checked > 1000, `frames checked: ${checked}`);
  assert.deepEqual([...states].sort(), ["arc", "foot", "held", "rolling"], "every kind of moment showed");
  assert.deepEqual([...modes].sort(), ["kick", "throw"], "they threw it and kicked it");
});

test("C5: of many groups that leave, 40% to 60% greet Estelita first, and all of them walk out of the frame", () => {
  const FM = load(["estelita.js", "human.js", "ball.js", "families.js"]);
  // Short stays, so 400 groups come and go in a few simulated hours; the rest is as on the beach.
  const families = FM.families.create({ random: seeded(11), stayS: [10, 30] });
  const env = { period: "day", waves: 0.5, light: 1 };
  const her = { x: 640, y: 600, asleep: false, r: 0.42 };
  const ctx = { date: new Date(JANUARY_15H), weather: CLEAR_25, busy: false, near: [], visitors: [] };
  const dt = 0.1;
  let t = 0;
  let spawned = 0;
  while (families.state.departed.length < 400 && t < 10 * HOUR) {
    t += dt * 1000;
    if (families.groups.length < 3 && spawned < 400) spawned += families.spawn(t, env, her, ctx, FM.families.ACTIVITIES[spawned % 3], true) ? 1 : 0;
    families.update(dt, t, env, her, ctx);
    // She goes to whoever waits to greet her.
    const it = families.interest(her.x, her.y);
    if (it && it.kind === "greet") {
      const dx = it.spot[0] - her.x;
      const dy = it.spot[1] - her.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        her.x += (dx / d) * Math.min(d, 12);
        her.y += (dy / d) * Math.min(d, 12);
      }
    }
  }
  const gone = families.state.departed;
  assert.equal(gone.length, 400, `groups that left: ${gone.length}`);
  const greeted = gone.filter((g) => g.greeted).length / gone.length;
  assert.ok(greeted >= 0.4 && greeted <= 0.6, `${(greeted * 100).toFixed(1)}% greeted her first`);
  const inside = gone.filter((g) => g.x >= -FM.families.OFF_PX && g.x <= 1280 + FM.families.OFF_PX);
  assert.equal(inside.length, 0, "every group walked out of the frame");
});

test("C6: with groups on the beach a viewer's visit starts as soon as it does today, and no group covers Estelita", () => {
  // In front of her (nearer the camera) and across her body on screen.
  const covering = (FM, m, me) => {
    const a = FM.space.toGround(m.x, m.y);
    const h = FM.space.toGround(me.x, me.y);
    return a.Z < h.Z - 0.15 && Math.abs(m.x - me.x) < 0.15 * m.Hm * FM.space.ppm(m.y) + 0.3 * FM.space.ppm(me.y);
  };
  for (const seed of [3, 8]) {
    const started = {};
    for (const groups of [false, true]) {
      const b = beach({ seed, density: groups ? 1 : 0 });
      const { FM } = b;
      const estelita = FM.estelita.create({ random: seeded(seed + 1) });
      const env = Object.assign(b.env, { estelita: "watching_sea", bpm: 84, life: b.life });
      const dog = { info: () => estelita.info() };
      const ctx = fakeContext();
      if (groups) for (const kind of ["family_sea", "family_ball", "family_sand"]) FM.life.trigger(kind);
      let frame = 0;
      let asked = null;
      let cover = 0;
      let overlap = 0;
      let most = 0;
      b.run(dog, 200, 30, (t) => {
        frame++;
        estelita.update(1 / 30, t, env);
        if (frame % 3 === 0) {
          b.life.draw(ctx, t, env, "back", estelita.info().y);
          estelita.draw(ctx, t, env);
          b.life.draw(ctx, t, env, "front", estelita.info().y);
        }
        if (frame === 30 * 90) {
          FM.life.interaction({ kind: "greet", name: "Rogelio" });
          asked = frame;
        }
        if (asked && started[groups] === undefined && b.life.visiting) started[groups] = frame - asked;
        const me = estelita.info();
        const st = b.life.families;
        most = Math.max(most, st.groups.length);
        for (const g of st.groups) {
          for (const m of g.members) {
            if (covering(FM, m, me)) cover++;
            const a = FM.space.toGround(m.x, m.y);
            const h = FM.space.toGround(me.x, me.y);
            overlap = Math.max(overlap, (m.child ? 0.2 : FM.space.FOOTPRINT.person) + me.r - Math.hypot(a.X - h.X, a.Z - h.Z));
          }
        }
      });
      if (groups) {
        assert.ok(most >= 3, `seed ${seed}: groups on the beach: ${most}`);
        assert.equal(cover, 0, `seed ${seed}: a group covered her in ${cover} frames`);
        assert.ok(overlap < 0.08, `seed ${seed}: a group member overlapped her by ${overlap.toFixed(2)} m`);
      }
    }
    assert.equal(started[true], started[false], `seed ${seed}: the visit started ${started[true]} frames after it was asked with groups, ${started[false]} without`);
    assert.equal(started[true], 1, `seed ${seed}: it starts on the next frame`);
  }
});

test("a ball game starts whoever plays: a group with children gets its ball, each child next to an adult", () => {
  let withKids = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const b = beach({ seed, density: 0 });
    b.FM.life.trigger("family_ball");
    let ballAt = null;
    let kids = 0;
    b.run(fakeDog(), 60, 10, (t) => {
      const g = b.life.families.groups.find((x) => x.activity === "ball");
      if (!g) return;
      kids = g.members.filter((m) => m.child).length;
      if (ballAt === null && g.ball) ballAt = t;
    });
    if (kids) withKids++;
    assert.ok(ballAt !== null, `seed ${seed}: a group with ${kids} children never got its ball in 60 s`);
  }
  assert.ok(withKids >= 5, `groups with children checked: ${withKids}`);
});

test("groups asked for by hand, one after the other, keep to 8 people of the groups on the beach", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const b = beach({ seed, density: 0 });
    let most = 0;
    let groups = 0;
    for (const kind of ["family_sea", "family_ball", "family_sand"]) {
      b.FM.life.trigger(kind);
      b.run(fakeDog(), 1, 10, () => {
        const st = b.life.families;
        most = Math.max(most, st.people);
        groups = Math.max(groups, st.groups.filter((g) => !g.leaving).length);
      });
    }
    b.run(fakeDog(), 30, 10, () => {
      most = Math.max(most, b.life.families.people);
    });
    assert.equal(groups, 3, `seed ${seed}: the three groups asked for stay`);
    assert.ok(most <= 8, `seed ${seed}: ${most} people of the groups at once`);
  }
});

test("every camp is at least 3 m from Estelita and leaves a free way across the beach (#654)", () => {
  let camps = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const FM = load(["estelita.js", "human.js", "ball.js", "families.js"]);
    const families = FM.families.create({ random: seeded(seed), stayS: [30, 90] });
    const env = { period: "day", waves: 0.5, light: 1 };
    const her = { x: 300 + seed * 120, y: 540, asleep: false, r: 0.42 };
    const ctx = { date: new Date(JANUARY_15H), weather: CLEAR_25, busy: false, near: [], visitors: [] };
    const seen = new Set();
    const dt = 0.1;
    for (let t = dt * 1000; t < 1800000; t += dt * 1000) {
      if (!families.groups.length) families.spawn(t, env, her, ctx, null, false, { maxPeople: 4 });
      families.update(dt, t, env, her, ctx);
      for (const g of families.groups) {
        if (seen.has(g.id)) continue;
        seen.add(g.id);
        camps++;
        const at = FM.space.toGround(her.x, her.y);
        const d = Math.hypot(g.camp.X - at.X, g.camp.Z - at.Z);
        assert.ok(d >= FM.families.CLEAR_M, `seed ${seed}: a camp ${d.toFixed(2)} m from Estelita`);
        const lane = typeof families.freeLane === "function" ? families.freeLane() : null;
        assert.ok(lane && lane.z1 - lane.z0 >= FM.families.LANE_M - 1e-9, `seed ${seed}: a camp left no free way across: ${JSON.stringify(lane)}`);
      }
    }
  }
  assert.ok(camps >= 12, `camps checked: ${camps}`);
});

test("families.spawn brings a group of maxPeople at most, for what the plan and their number allow (#655)", () => {
  const FM = load(["estelita.js", "human.js", "ball.js", "families.js"]);
  const env = { period: "day", waves: 0.5, light: 1 };
  const her = { x: 640, y: 600, asleep: false, r: 0.42 };
  const ctx = { date: new Date(JANUARY_15H), weather: CLEAR_25, busy: false, near: [], visitors: [] };
  const cool = { ...ctx, weather: { ...CLEAR_25, temperature: 20 } };
  const sizes = new Map();
  for (let seed = 1; seed <= 60; seed++) {
    for (const maxPeople of [0, 1, 2, 3, 4, 9]) {
      const g = FM.families.create({ random: seeded(seed) }).spawn(1000, env, her, ctx, null, false, { maxPeople });
      assert.ok(g, `seed ${seed}: a group of ${maxPeople} at most comes`);
      const most = Math.min(4, Math.max(1, maxPeople));
      assert.ok(g.members.length >= 1 && g.members.length <= most, `seed ${seed}: ${g.members.length} people, over ${most}`);
      sizes.set(maxPeople, Math.max(sizes.get(maxPeople) || 0, g.members.length));
      if (most === 1) assert.deepEqual([g.activity, g.kind], ["sea", "solo"], "one alone goes into the sea: the ball and the sand need two");
      if (g.members.some((m) => m.child)) assert.ok(g.members.some((m) => !m.child), "a child comes with an adult");
    }
    const families = FM.families.create({ random: seeded(seed) });
    assert.equal(families.spawn(1000, env, her, cool, null, false, { maxPeople: 1 }), null, "too cool for the sea: nothing for one alone");
    assert.notEqual(families.spawn(1000, env, her, cool, null, false, { maxPeople: 3 }).activity, "sea");
    assert.equal(families.spawn(1000, { ...env, period: "night" }, her, ctx, null, false, { maxPeople: 3 }), null, "nobody at night");
  }
  assert.deepEqual([...sizes.values()], [1, 1, 2, 3, 4, 4], "and groups that large do come");
  assert.equal(FM.families.create({ random: seeded(1) }).spawn(1000, env, her, ctx, "castle", true), null, "an unknown activity");
});

// ---- out of a visit's way (#656) ----------------------------------------------------------------------------------

// A group alone with a lying Estelita, at `row` and x 300, and the context a visit gives them: step(seconds, ctx,
// each) runs frames.
function withVisit(activity, { seed = 1, waves = 0.5, row = 600, options = {} } = {}) {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(seed + 7919) });
  const fam = FM.families.create({ random: seeded(seed), ...options });
  const env = { period: "day", waves, light: 1, weather: CLEAR_25 };
  const dog = { x: 300, y: row, asleep: false, speed: 0, r: 0.42 };
  const base = { date: new Date(JANUARY_15H), weather: CLEAR_25, busy: false, near: [], visitors: [], visiting: false };
  let t = 0;
  const g = fam.spawn(t, env, dog, base, activity, true);
  assert.ok(g, "the group came");
  const step = (seconds, ctx = {}, each = () => {}) => {
    for (const end = t + seconds * 1000; t < end; ) {
      t += 1000 / 30;
      fam.update(1 / 30, t, env, dog, { ...base, ...ctx });
      each(t);
    }
  };
  // Puts a member at a point on the ground.
  const put = (m, X, Z) => {
    const [x, y] = FM.space.fromGround(X, Z);
    Object.assign(m, { X, Z, x, y, aside: null });
  };
  return { FM, fam, env, dog, g, step, put, Zof: (y) => FM.space.toGround(0, y).Z, get t() { return t; } };
}

test("a member in a visit's way steps aside to the side with room, and stays there until the visit is over (#656)", () => {
  // The visitor comes from the right on a row; the band's edges are the dry line and row 566.
  const cases = [
    { what: "toward the water's edge", waves: 0.2, row: 560, side: 1 },
    { what: "toward the camera when the water is near", waves: 0.2, row: 510, side: -1 },
  ];
  for (const { what, waves, row, side } of cases) {
    const w = withVisit("sand", { waves });
    w.step(60);
    const Z = w.Zof(row);
    const visitors = [{ x: 1200, y: row }];
    const ctx = { visiting: true, busy: true, visitors };
    w.g.members.forEach((m, i) => w.put(m, 1 + i * 0.8, Z));
    w.step(2.5, ctx);
    const at = w.g.members.map((m) => {
      assert.ok(Math.abs((m.Z - Z) * side - 1) < 0.1, `${what}: a meter from the row, at ${(m.Z - Z).toFixed(2)} m`);
      return [m.X, m.Z];
    });
    // Nobody left to clear the way for (the visitor is with her, or on their way out): they wait where they are.
    w.step(20, { visiting: true, busy: true });
    assert.deepEqual(w.g.members.map((m) => [m.X, m.Z]), at, `${what}: they stay aside`);
    assert.ok(w.fam.state.groups[0].members.every((m) => m.aside), "and say so");
    w.step(10);
    assert.ok(w.fam.state.groups[0].members.every((m) => m.aside === null), "the visit over, they go on");
    assert.notDeepEqual(w.g.members.map((m) => [m.X, m.Z]), at);
  }
});

test("with no meter free on either side they take what there is, along the beach too when that is little (#656)", () => {
  // Waves at 1: the band is little more than a meter deep.
  for (const [row, along] of [[552, true], [562, false]]) {
    const w = withVisit("ball", { waves: 0.5 });
    w.step(1);
    w.env.waves = 1;
    const Z = w.Zof(row);
    const m = w.g.members[0];
    w.g.members.forEach((o, i) => w.put(o, 1 + i * 1.5, Z));
    w.step(3, { visiting: true, busy: true, visitors: [{ x: 1200, y: row }] });
    assert.ok(Math.abs(m.Z - Z) > 0.5, `row ${row}: ${Math.abs(m.Z - Z).toFixed(2)} m aside`);
    assert.equal(m.X > 1.5, along, `row ${row}: moved along the beach by ${(m.X - 1).toFixed(2)} m`);
  }
});

test("stepping aside a child stays near an adult, whoever of them was in the way (#656)", () => {
  for (const seed of [1, 2, 3, 4]) {
    for (const who of ["child", "adult"]) {
      const w = withVisit("sand", { seed });
      w.step(60);
      const Z = w.Zof(560);
      const inWay = w.g.members.filter((m) => m.child === (who === "child"));
      const rest = w.g.members.filter((m) => !inWay.includes(m));
      inWay.forEach((m, i) => w.put(m, 0.5 + i * 0.7, Z));
      rest.forEach((m, i) => w.put(m, 0.5 + i * 0.7, Z + 1.9));
      const kids = w.g.members.filter((m) => m.child);
      const check = () => {
        for (const k of kids) {
          const near = Math.min(...w.g.members.filter((a) => !a.child).map((a) => Math.hypot(a.X - k.X, a.Z - k.Z)));
          assert.ok(near <= 3, `seed ${seed}, ${who}: a child ${near.toFixed(2)} m from the nearest adult`);
        }
      };
      w.step(6, { visiting: true, busy: true, visitors: [{ x: 1200, y: 560 }] }, check);
      assert.ok(inWay.every((m) => Math.abs(m.Z - Z) >= 0.95), `seed ${seed}, ${who}: out of the way`);
    }
  }
});

test("a group that is leaving still leaves during a visit, on the row aside, also with only its child in the way (#656)", () => {
  for (const only of [null, "child"]) {
    const w = withVisit("sand", { options: { stayS: [5, 5] } });
    while (w.g.state !== "exit") w.step(1 / 30);
    const row = 560;
    const Z = w.Zof(row);
    // About to walk out as the visit comes in.
    w.g.members.forEach((m, i) => w.put(m, 0.5 + i * 0.7, only && !m.child ? Z + 1.2 : Z));
    w.g.out = null;
    w.step(40, { visiting: true, busy: true, visitors: [{ x: 1200, y: row }] });
    assert.equal(w.fam.groups.length, 0, `${only || "everyone"} in the way: they left`);
    const { x } = w.fam.state.departed[0];
    assert.ok(x > 1280, `they left at x ${Math.round(x)}: away from her, not past her`);
  }
});

test("whoever the ball is on its way to takes it before stepping aside: it never jumps to them (#656)", () => {
  let waited = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const w = withVisit("ball", { seed });
    for (let i = 0; i < 6000 && !(w.g.ball && w.g.ball.state === "flying" && w.g.ball.kind === "throw" && !w.g.ball.miss); i++) w.step(1 / 30);
    if (!w.g.ball || w.g.ball.state !== "flying") continue; // this group kicks it
    const to = w.g.members.find((m) => m.id === w.g.ball.to);
    let last = w.fam.state.groups[0].ball;
    const ctx = { visiting: true, busy: true, visitors: [{ x: 1200, y: to.y }, { x: 20, y: to.y }] };
    w.dog.y = to.y;
    w.step(4, ctx, () => {
      const b = w.fam.state.groups[0].ball;
      // Turning round takes it from one side of them to the other, under half a meter (50 px).
      if (last && b) assert.ok(Math.hypot(b.x - last.x, b.y - last.y) < 70, `seed ${seed}: the ball jumped ${Math.hypot(b.x - last.x, b.y - last.y).toFixed(0)} px`);
      if (b && b.state === "arc") {
        waited++;
        assert.equal(to.aside, null, `seed ${seed}: they left before it reached them`);
      }
      last = b;
    });
    assert.ok(to.aside, `seed ${seed}: then they step aside`);
  }
  assert.ok(waited > 0, "a ball was in the air");
});
