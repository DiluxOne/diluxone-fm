// #554: people and dogs who meet Estelita on the beach go round her by walking there: the body turns a little
// toward the free lane, walks a smooth curve and turns back to its way, the ground always covered where it faces.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const STEP = 1 / 30; // sampled at 30 fps
const W = 1280;
const DEG = Math.PI / 180;

// The beach's life on the sandbox beach, with Estelita lying still at (hx, hy) (asleep unless awake).
function beach(seed, hx, hy, awake) {
  const FM = load(FILES, { random: seeded(seed + 7919) });
  FM.activity = { emit: () => {} };
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const her = { x: hx, y: hy, r: FM.space.FOOTPRINT.estelitaLow, asleep: !awake, speed: 0, still: awake ? "stand" : "rest", nudge() {} };
  const env = { estelita: awake ? "watching_sea" : "sleeping", waves: 0.5, bpm: 90, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 20 } };
  return { FM, life, her, env };
}

// A walker of kind ("person", "jogger" or "dog") put on her row (offset dz meters in depth) off the screen on the
// side opposite dir, at least 6 m before her. Returns the beach and the walker.
function walker(kind, dir, seed, opts = {}) {
  const [hx, hy] = opts.her || [640, 540];
  const b = beach(seed, hx, hy, opts.awake);
  const { FM, life, her, env } = b;
  FM.life.trigger(kind);
  life.update(STEP, 0, env, her);
  const e = life.entities.find((x) => x.kind === (kind === "dog" ? "dog" : "person"));
  const g = FM.space.toGround(hx, hy);
  const edge = dir === 1 ? Math.min(FM.space.toGround(-40, hy).X, g.X - 6) : Math.max(FM.space.toGround(W + 40, hy).X, g.X + 6);
  const [x, y] = FM.space.fromGround(edge, g.Z + (opts.dz || 0));
  Object.assign(e, { x, y, lane: y, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined });
  if (kind === "dog") e.running = false; // a walking dog keeps its row (a running one follows the foam)
  e.vx = e.speed;
  return { ...b, e, g };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Runs the walker past her until it leaves the frame (or a minute goes by); each frame with movement, the ground
// direction of the step against the body's heading. Returns the samples.
function run(b, until = 60) {
  const { FM, life, her, env, e } = b;
  const out = { frames: [], left: false };
  for (let t = STEP * 1000, i = 0; i < until / STEP && !out.left; i++, t += STEP * 1000) {
    const from = FM.space.toGround(e.x, e.y);
    const h0 = e.heading;
    life.update(STEP, t, env, her);
    const to = FM.space.toGround(e.x, e.y);
    const dX = to.X - from.X;
    const dZ = to.Z - from.Z;
    const moved = Math.hypot(dX, dZ);
    out.frames.push({ t, X: to.X, Z: to.Z, moved, dir: moved > 1e-9 ? Math.atan2(-dZ, dX) : null, h0, heading: e.heading, ex: e });
    if (e.dir === b.e.dir && (e.dir === 1 ? e.x > W + 60 : e.x < -60)) out.left = true;
  }
  return out;
}

test("C1: a walker and a loose dog going round Estelita move on the ground where their body faces, both ways", () => {
  for (const kind of ["person", "dog"]) {
    for (const dir of [1, -1]) {
      for (const seed of [3, 8, 21]) {
        const label = `${kind}, dir ${dir}, seed ${seed}`;
        const b = walker(kind, dir, seed);
        const r = run(b);
        assert.ok(r.left, `${label}: never left the frame on the other side`);
        assert.equal(b.e.turnedBack || 0, 0, `${label}: turned back`);
        // It went round her: off her row by more than the footprints while level with her.
        const level = r.frames.filter((f) => Math.abs(f.X - b.g.X) < 0.2);
        assert.ok(level.length > 0, `${label}: never level with her`);
        assert.ok(level.every((f) => Math.abs(f.Z - b.g.Z) > 0.4), `${label}: walked through her row`);
        let worst = 0;
        for (const f of r.frames) {
          if (f.moved < 0.002) continue; // a frame with movement: at least 2 mm on the ground
          worst = Math.max(worst, Math.abs(wrap(f.dir - f.heading)));
        }
        assert.ok(worst <= 15 * DEG, `${label}: moved ${(worst / DEG).toFixed(1)}° off where it faced`);
      }
    }
  }
});

test("C2: their heading turns at most at the walker's own turning rate, never jumps, and is back on its way once past her", () => {
  for (const kind of ["person", "dog"]) {
    for (const dir of [1, -1]) {
      for (const seed of [3, 8, 21]) {
        const label = `${kind}, dir ${dir}, seed ${seed}`;
        const b = walker(kind, dir, seed);
        const r = run(b);
        const rate = b.e.turnRate;
        assert.ok(Number.isFinite(rate) && rate > 0, `${label}: no turning rate of its own`);
        assert.ok(rate <= (kind === "dog" ? 3.2 : 2.4), `${label}: turns at ${rate.toFixed(2)} rad/s`);
        let fastest = 0;
        for (const f of r.frames) fastest = Math.max(fastest, Math.abs(wrap(f.heading - f.h0)) / STEP);
        assert.ok(fastest <= rate + 1e-9, `${label}: turned at ${fastest.toFixed(2)} rad/s (its rate ${rate.toFixed(2)})`);
        // It turned toward a lane at all (a swerve), and once 3 m past her it faces its way again: within the slow
        // meander of its own lane (a few degrees), never still turned round her.
        assert.ok(r.frames.some((f) => Math.abs(wrap(f.heading - (dir === 1 ? 0 : Math.PI))) > 5 * DEG), `${label}: never turned toward a lane`);
        const past = r.frames.filter((f) => (f.X - b.g.X) * dir > 3);
        assert.ok(past.length > 0, `${label}: never 3 m past her`);
        for (const f of past) {
          const off = Math.abs(wrap(f.heading - (dir === 1 ? 0 : Math.PI)));
          assert.ok(off < 8 * DEG, `${label}: ${((f.X - b.g.X) * dir).toFixed(1)} m past her, still ${(off / DEG).toFixed(1)}° off its way`);
        }
      }
    }
  }
});

// Speeds on the ground (m/s) of e through a pass: each frame's step, its part along the way, and the closest its
// footprint came to hers (m, below 0 inside it).
function speeds(b, until = 60) {
  const { FM, life, her, env, e } = b;
  const out = { total: [], along: [], gap: Infinity, left: false };
  for (let t = STEP * 1000, i = 0; i < until / STEP && !out.left; i++, t += STEP * 1000) {
    const from = FM.space.toGround(e.x, e.y);
    life.update(STEP, t, env, her);
    const to = FM.space.toGround(e.x, e.y);
    const at = FM.space.toGround(her.x, her.y);
    out.gap = Math.min(out.gap, Math.hypot(to.X - at.X, to.Z - at.Z) - her.r - FM.space.FOOTPRINT.person);
    if (e.x > 0 && e.x < W) {
      out.total.push(Math.hypot(to.X - from.X, to.Z - from.Z) / STEP);
      out.along.push(((to.X - from.X) * e.dir) / STEP);
    }
    if (e.dir === 1 ? e.x > W + 60 : e.x < -60) out.left = true;
  }
  return out;
}

test("C3: with a free lane seen from afar a walker passes her at 70% of its pace at least; with none it slows down smoothly, never into her", () => {
  for (const kind of ["person", "jogger"]) {
    for (const dir of [1, -1]) {
      for (const seed of [3, 8, 21]) {
        for (const dz of [0, 0.25, -0.25]) {
          const label = `${kind}, dir ${dir}, seed ${seed}, ${dz} m off her row`;
          const b = walker(kind, dir, seed, { dz });
          b.her.nudge = (dx, dy) => Object.assign(b.her, { x: b.her.x + dx, y: b.her.y + dy });
          const pace = b.e.speed * b.FM.estelita.UNIT_M;
          const r = speeds(b);
          assert.ok(r.left, `${label}: never got past her`);
          const slowest = Math.min(...r.total);
          assert.ok(slowest >= 0.7 * pace, `${label}: slowed to ${((100 * slowest) / pace).toFixed(0)}% of its pace`);
          assert.ok(r.gap > 0, `${label}: ${(-r.gap).toFixed(2)} m into her`);
        }
        // No free lane: the waves at their biggest leave a lane band too narrow to go round her standing in it.
        const label = `${kind}, dir ${dir}, seed ${seed}, no free lane`;
        const b = walker(kind, dir, seed, { her: [640, 551] });
        Object.assign(b.her, { r: b.FM.space.FOOTPRINT.estelita, nudge: (dx, dy) => Object.assign(b.her, { x: b.her.x + dx, y: b.her.y + dy }) });
        b.env.waves = 1;
        const pace = b.e.speed * b.FM.estelita.UNIT_M;
        const r = speeds(b);
        assert.ok(r.left, `${label}: never got past her`);
        assert.equal(b.e.turnedBack || 0, 0, `${label}: turned back`);
        assert.ok(Math.min(...r.along) < 0.5 * pace, `${label}: never slowed down for her`);
        let jolt = 0;
        for (let i = 1; i < r.along.length; i++) jolt = Math.max(jolt, Math.abs(r.along[i] - r.along[i - 1]) / STEP);
        assert.ok(jolt <= 1.5 * pace, `${label}: its pace changed by ${jolt.toFixed(2)} m/s² (pace ${pace.toFixed(2)} m/s)`);
        assert.ok(r.gap > 0, `${label}: ${(-r.gap).toFixed(2)} m into her`);
      }
    }
  }
});

// The real Estelita (scene/estelita.js) in state, standing on the sandbox beach, and a walker of kind on her row
// (dz m off it) coming from the side opposite dir. Runs `settle` seconds first (to fall asleep, say).
function withHer(state, kind, dir, seed, settle, dz = 0.6) {
  const FM = load(FILES, { random: seeded(seed + 7919) });
  FM.activity = { emit: () => {} };
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: state, waves: 0.5, bpm: 90, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 20 } };
  let t = 0;
  for (; t < settle * 1000; t += STEP * 1000) {
    if (t < 1000) dog.info().nudge(640 - dog.info().x, 540 - dog.info().y); // on the open sand, in the lane band
    dog.update(STEP, t, env);
    life.update(STEP, t, env, dog.info());
  }
  FM.life.trigger(kind);
  dog.update(STEP, t, env);
  life.update(STEP, (t += STEP * 1000), env, dog.info());
  const e = life.entities.find((x) => x.kind === (kind === "dog" ? "dog" : "person"));
  const her = dog.info();
  const g = FM.space.toGround(her.x, her.y);
  const [x, y] = FM.space.fromGround(g.X - dir * 6, g.Z + dz);
  Object.assign(e, { x, y, lane: y, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined, vx: e.speed });
  return { FM, life, dog, env, e, t };
}

test("C4: a person passing within 2.5 m of Estelita awake looks at her and she at them; asleep, she does not move", () => {
  for (const dir of [1, -1]) {
    for (const seed of [4, 9]) {
      const label = `dir ${dir}, seed ${seed}`;
      // Awake, sitting on the sand: their heads turn to each other while they are close.
      {
        const { FM, life, dog, env, e, t: t0 } = withHer("sitting", "person", dir, seed, 3);
        let theirs = 0;
        let hers = 0;
        let close = 0;
        let lookedFar = 0;
        for (let t = t0; t < t0 + 20000 && !e.gone; t += STEP * 1000) {
          dog.update(STEP, t, env);
          const her = dog.info();
          life.update(STEP, t, env, her);
          const a = FM.space.toGround(e.x, e.y);
          const b = FM.space.toGround(her.x, her.y);
          const d = Math.hypot(a.X - b.X, a.Z - b.Z);
          const toHer = Math.atan2((her.y - e.y) / FM.estelita.K, her.x - e.x);
          const toThem = Math.atan2((e.y - her.y) / FM.estelita.K, e.x - her.x);
          if (d < 2.5 && (b.X - a.X) * e.dir > 0.5) {
            close++;
            // Their head, against where she is: nearer than their body faces.
            const head = e.heading + (e.lookTurn || 0);
            if (Math.abs(wrap(toHer - head)) < Math.abs(wrap(toHer - e.heading)) - 0.1) theirs++;
            if (Math.abs(wrap(toThem - her.headHeading)) < Math.abs(wrap(toThem - her.heading)) - 0.1) hers++;
          }
          if (d > 4 && Math.abs(e.lookTurn || 0) > 0.05) lookedFar++;
        }
        assert.ok(close > 10, `${label}: never passed close by her`);
        assert.ok(theirs > close / 3, `${label}: they looked at her ${theirs} of ${close} close frames`);
        assert.ok(hers > close / 3, `${label}: she looked at them ${hers} of ${close} close frames`);
        assert.ok(Math.abs(e.lookTurn || 0) <= 1.1 + 1e-9, `${label}: head turned ${e.lookTurn} rad`);
        assert.equal(lookedFar, 0, `${label}: looked round at her from afar`);
      }
      // Asleep: her head stays where it is while they pass.
      {
        const { FM, life, dog, env, e, t: t0 } = withHer("sleeping", "person", dir, seed, 40);
        assert.ok(dog.info().asleep, `${label}: she is not asleep`);
        const heads = [];
        for (let t = t0; t < t0 + 20000 && !e.gone; t += STEP * 1000) {
          dog.update(STEP, t, env);
          life.update(STEP, t, env, dog.info());
          heads.push(dog.info().headHeading - dog.info().heading);
        }
        const moved = Math.max(...heads) - Math.min(...heads);
        assert.ok(moved < 0.1, `${label}: asleep, her head turned ${moved.toFixed(2)} rad`);
        assert.equal(life.nearestPasser ? 0 : 1, 0, "the beach tells her who passes");
      }
    }
  }
});

test("C5: walking her way, Estelita pauses a moment for someone coming straight at her, and walks on", () => {
  let checked = 0;
  for (const seed of [2, 5, 11, 17]) {
    const FM = load(FILES, { random: seeded(seed + 7919) });
    FM.activity = { emit: () => {} };
    const life = FM.life.create({ random: seeded(seed) });
    const dog = FM.estelita.create({ random: seeded(seed + 1) });
    FM.life.setDensity(0);
    const env = { estelita: "trotting", waves: 0.5, bpm: 90, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 20 } };
    let t = 0;
    let e = null;
    let paused = false;
    let walkedOn = false;
    let placedAt = 0;
    for (; t < 90000 && !walkedOn; t += STEP * 1000) {
      dog.update(STEP, t, env);
      const her = dog.info();
      life.update(STEP, t, env, her);
      if (!e && t > 3000 && her.speed > 40 && Math.abs(Math.cos(her.heading)) > 0.95 && her.x > 300 && her.x < 980) {
        // Someone on her row 2 m ahead of her, walking toward her.
        FM.life.trigger("person");
        life.update(STEP, t, env, her);
        e = life.entities.find((x) => x.kind === "person");
        const g = FM.space.toGround(her.x, her.y);
        const way = Math.cos(her.heading) > 0 ? 1 : -1;
        const [x, y] = FM.space.fromGround(g.X + way * 2, g.Z);
        Object.assign(e, { x, y, lane: y, dir: -way, heading: way === 1 ? Math.PI : 0, avoidY: undefined, vx: e.speed });
        placedAt = t;
        continue;
      }
      if (e && !paused && t - placedAt < 1500 && her.speed < 5) paused = true;
      if (paused && her.speed > 40) walkedOn = true;
    }
    if (!e) continue;
    checked++;
    assert.ok(paused, `seed ${seed}: never paused for someone coming straight at her`);
    assert.ok(walkedOn, `seed ${seed}: never walked on after the pause`);
  }
  assert.ok(checked >= 2, `only ${checked} meetings set up`);
});

test("C6: the dev center's person_toward sends a walker on her row, who curves round her and goes on", () => {
  for (const seed of [3, 8, 21]) {
    for (const hy of [520, 545]) {
      const label = `seed ${seed}, her row ${hy}`;
      const b = beach(seed, 640, hy, true);
      const { FM, life, her, env } = b;
      assert.ok(FM.life.TRIGGERS.includes("person_toward"), "person_toward is a life kind");
      assert.equal(FM.life.trigger("person_toward"), true);
      life.update(STEP, 0, env, her);
      const e = life.entities.find((x) => x.kind === "person");
      assert.ok(e, `${label}: nobody came`);
      assert.equal(e.style, "walk", `${label}: not a walker`);
      const g = FM.space.toGround(her.x, her.y);
      assert.ok(Math.abs(FM.space.toGround(e.x, e.lane).Z - g.Z) < 0.2, `${label}: its lane is not her row`);
      const dir = e.dir;
      const r = run({ ...b, e, g });
      assert.ok(r.left, `${label}: never went on past her`);
      const level = r.frames.filter((f) => Math.abs(f.X - g.X) < 0.2);
      assert.ok(level.length > 0 && level.every((f) => Math.abs(f.Z - g.Z) > 0.4), `${label}: walked through her`);
      assert.ok(r.frames.some((f) => Math.abs(wrap(f.heading - (dir === 1 ? 0 : Math.PI))) > 5 * DEG), `${label}: never curved`);
    }
  }
});

// A jogger held, frame by frame: its ground speed (m/s) and its gait's jog weight. walkAt: how long (s) after its
// speed first fell to a walk the weight stayed above 0.1 (null if never slowed); jogsAgain: jogging at the end.
function jogged(b, until = 60) {
  const { FM, life, her, env, e } = b;
  const out = { slowed: false, lag: 0, worstLag: 0, jogsAgain: false, left: false, slowest: Infinity };
  let since = null;
  for (let t = STEP * 1000, i = 0; i < until / STEP && !out.left; i++, t += STEP * 1000) {
    const from = FM.space.toGround(e.x, e.y);
    life.update(STEP, t, env, her);
    const to = FM.space.toGround(e.x, e.y);
    const ms = Math.hypot(to.X - from.X, to.Z - from.Z) / STEP;
    out.slowest = Math.min(out.slowest, ms);
    if (ms < 1.5) {
      out.slowed = true;
      if (since === null) since = t;
      if (e.human.jog > 0.1) out.worstLag = Math.max(out.worstLag, (t - since) / 1000);
    } else if (ms > 1.7) since = null;
    if (out.slowed && ms > 2.2 && e.human.jog > 0.9) out.jogsAgain = true;
    if (e.dir === 1 ? e.x > W + 60 : e.x < -60) out.left = true;
  }
  return out;
}

test("C7: a jogger held by Estelita or by someone with a dog walks within 1 s, and jogs again once free", () => {
  let heldByPair = 0;
  for (const dir of [1, -1]) {
    for (const seed of [3, 8, 21]) {
      // Held by her: no free lane round her.
      {
        const label = `held by her, dir ${dir}, seed ${seed}`;
        const b = walker("jogger", dir, seed, { her: [640, 551] });
        Object.assign(b.her, { r: b.FM.space.FOOTPRINT.estelita, nudge: (dx, dy) => Object.assign(b.her, { x: b.her.x + dx, y: b.her.y + dy }) });
        b.env.waves = 1;
        const r = jogged(b);
        assert.ok(r.left, `${label}: never got past her`);
        assert.ok(r.slowed, `${label}: never slowed to a walk`);
        assert.ok(r.worstLag <= 1 + 1e-9, `${label}: still jogging ${r.worstLag.toFixed(2)} s after slowing to a walk`);
        assert.ok(r.jogsAgain, `${label}: never jogged again`);
      }
      // Held by someone walking a dog on the leash ahead of it on its lane, with no room to pass (the swash below,
      // her asleep far away).
      {
        const label = `held by a leashed pair, dir ${dir}, seed ${seed}`;
        const b = walker("jogger", dir, seed, { her: [dir === 1 ? 1200 : 80, 470] });
        const { FM, life, env, e } = b;
        env.waves = 1;
        FM.life.trigger("leash");
        life.update(STEP, STEP * 1000, env, b.her);
        const p = life.entities.find((x) => x.kind === "person" && x !== e);
        const d = life.entities.find((x) => x.kind === "dog" && x.owner === p);
        const g = FM.space.toGround(e.x, e.y);
        const [px, py] = FM.space.fromGround(g.X + dir * 4, g.Z);
        Object.assign(p, { x: px, y: py, lane: py, dir, heading: dir === 1 ? 0 : Math.PI, avoidY: undefined, vx: p.speed });
        if (d) Object.assign(d, { x: px - dir * 30, y: Math.min(py + 8, FM.life.LANE_BOTTOM), dir, heading: p.heading, vx: p.speed });
        const r = jogged(b, 40);
        if (!r.slowed) continue; // it found its way round them: nothing held it
        heldByPair++;
        assert.ok(r.worstLag <= 1 + 1e-9, `${label}: still jogging ${r.worstLag.toFixed(2)} s after slowing to a walk`);
      }
    }
  }
  // The leashed pair really held a jogger in some of the runs: the check above is not skipped in every one.
  assert.ok(heldByPair >= 1, `no run had a jogger held by the leashed pair (${heldByPair} of 6)`);
});

test("C7: ten minutes of many joggers on a full beach: no footprints overlap", () => {
  const FM = load(FILES, { random: seeded(31) });
  FM.activity = { emit: () => {} };
  const life = FM.life.create({ random: seeded(17) });
  const dog = FM.estelita.create({ random: seeded(18) });
  FM.life.setDensity(2);
  const states = ["sleeping", "trotting", "watching_sea", "sitting"];
  const env = { estelita: "sleeping", waves: 0.5, bpm: 84, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 20 } };
  let worst = 0;
  let checks = 0;
  let joggers = 0;
  for (let i = 0; i < 30 * 60 * 10; i++) {
    const t = (i * 1000) / 30;
    if (i % (30 * 60) === 0) env.estelita = states[(i / (30 * 60)) % states.length];
    if (i % (30 * 6) === 0) FM.life.trigger(i % (30 * 18) === 0 ? "leash" : "jogger");
    dog.update(STEP, t, env);
    life.update(STEP, t, env, dog.info());
    joggers = Math.max(joggers, life.entities.filter((e) => e.kind === "person" && e.style === "jog").length);
    const bodies = life.obstacles();
    const me = dog.info();
    bodies.push({ id: "estelita", x: me.x, y: me.y, r: me.r });
    for (let a = 0; a < bodies.length; a++) {
      for (let c = a + 1; c < bodies.length; c++) {
        const ga = FM.space.toGround(bodies[a].x, bodies[a].y);
        const gb = FM.space.toGround(bodies[c].x, bodies[c].y);
        worst = Math.max(worst, bodies[a].r + bodies[c].r - Math.hypot(ga.X - gb.X, ga.Z - gb.Z));
        checks++;
      }
    }
  }
  assert.ok(joggers >= 3, `at most ${joggers} joggers at once`);
  assert.ok(checks > 1000, `pairs checked: ${checks}`);
  assert.ok(worst < 0.08, `deepest overlap ${worst.toFixed(3)} m`);
});

test("easeSlow: after the pole lets go, a person who still holds the walker eases its pace back, never in a jump", () => {
  const FM = load(FILES, { random: seeded(11) });
  assert.equal(typeof FM.life.easeSlow, "function", "life eases a held walker's pace");
  const e = { slowK: 1, heldBy: "static" };
  FM.life.easeSlow(e, 0.2, STEP); // held by a pile: slows at once
  assert.equal(e.slowK, 0.2);
  e.heldBy = "walker";
  FM.life.easeSlow(e, 0.6, STEP); // the pile lets go: up at once to what the person still allows
  assert.equal(e.slowK, 0.6);
  assert.equal(e.slowBy, "walker");
  e.heldBy = null;
  FM.life.easeSlow(e, 1, STEP); // free: gathers pace, never a jump
  assert.ok(e.slowK > 0.6 && e.slowK < 0.75, `eased to ${e.slowK}`);
  for (let i = 0; i < 60; i++) FM.life.easeSlow(e, 1, STEP);
  assert.ok(e.slowK > 0.99);
});
