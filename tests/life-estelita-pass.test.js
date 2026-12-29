// #429: seen on air on 2026-12-13, Estelita asleep on the dune at the left and a walker with a small dog on the
// leash coming her way along her row: the walker stopped in front of her and turned back. Walkers, with or
// without a dog on the leash, go round her on a free lane, at a walk, and walk on the way they were going.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");
const { simulate, place } = require("./helpers/stuck-sim.js");

const FILES = ["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"];
const STEP = 1 / 15;
const W = 1280;
const MOVE_PX = 6; // the stuck harness's "stands still": within this of one place
const STAND_S = 2;

// Where she lies: on the real beach's dune at the left (its lift above 0) and on the open sand.
const DUNE = [[181, 557], [120, 540], [250, 540]];
const SAND = [[420, 545], [640, 530], [900, 555], [1150, 540]];

// The beach's life on the real beach (its dune, the pier's piles, the umbrella), with Estelita lying still at
// (hx, hy): from scene/life.js she is what the frame's dogInfo says, here a dog lying down (her low footprint, or
// her standing one with r) that does not move.
function beach(seed, hx, hy, r) {
  const FM = load(FILES, { beach: true, random: seeded(seed + 7919) });
  FM.activity = { emit: () => {} };
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const her = { x: hx, y: hy, r: r || FM.space.FOOTPRINT.estelitaLow, asleep: true, speed: 0, still: "rest", nudge() {} };
  const env = { estelita: "sleeping", waves: 0.5, bpm: 90, light: 1, period: "day", life, weather: { precipitation: 0, temperature: 20 } };
  return { FM, life, her, env };
}

// A leashed walker put on her row off the screen on the side opposite dir, at least 6 m before her, its dog a step
// ahead of it.
// Returns what the pair did until the walker left the frame on the other side (or two minutes went by).
function pass(hx, hy, dir, seed, r) {
  const { FM, life, her, env } = beach(seed, hx, hy, r);
  FM.life.trigger("leash");
  life.update(STEP, 0, env, her);
  const p = life.entities.find((e) => e.kind === "person");
  const d = life.entities.find((e) => e.kind === "dog" && e.owner === p);
  const g = FM.space.toGround(hx, hy);
  const edge = dir === 1 ? Math.min(FM.space.toGround(-60, hy).X, g.X - 6) : Math.max(FM.space.toGround(W + 60, hy).X, g.X + 6);
  const heading = dir === 1 ? 0 : Math.PI;
  const [x, y] = FM.space.fromGround(edge, g.Z);
  Object.assign(p, { x, y, lane: y, dir, heading, avoidY: undefined, vx: p.speed });
  const [dx, dy] = FM.space.fromGround(edge + dir * 0.9, g.Z);
  Object.assign(d, { x: dx, y: dy, lane: dy, dir, heading, avoidY: undefined });
  const out = { longest: 0, across: 0, left: false };
  let stand = null;
  for (let t = STEP * 1000; t < 120000 && !out.left; t += STEP * 1000) {
    life.update(STEP, t, env, her);
    if (p.dir === dir && (dir === 1 ? p.x > W + 60 : p.x < -60)) out.left = true;
    if (!stand || Math.hypot(p.x - stand.x, p.y - stand.y) > MOVE_PX) stand = { x: p.x, y: p.y, t };
    out.longest = Math.max(out.longest, (t - stand.t) / 1000);
    // Level with her, the dog is on its person's side of her row (never across it, the rope round her).
    const gp = FM.space.toGround(p.x, p.y);
    const gd = FM.space.toGround(d.x, d.y);
    if (Math.abs(gd.X - g.X) < her.r + 0.5 && Math.sign(gd.Z - g.Z) !== Math.sign(gp.Z - g.Z)) out.across++;
  }
  out.turnedBack = p.turnedBack || 0;
  out.onDune = FM.beach.liftAt(hx, hy) > 0;
  return out;
}

test("C1: Estelita lying on the dune or the sand, a walker with a leashed dog on her row goes round her from either side", () => {
  for (const [hx, hy] of [...DUNE, ...SAND]) {
    for (const dir of [1, -1]) {
      for (const [seed, size] of [[3, null], [8, 0.42]]) {
        const label = `her at ${hx},${hy}, dir ${dir}, seed ${seed}${size ? ", standing" : ""}`;
        const r = pass(hx, hy, dir, seed, size);
        if (DUNE.some(([x, y]) => x === hx && y === hy)) assert.ok(r.onDune, `${label}: not on the dune`);
        assert.equal(r.turnedBack, 0, `${label}: the walker turned back`);
        assert.ok(r.left, `${label}: the walker never left the frame on the other side`);
        assert.ok(r.longest <= STAND_S, `${label}: the walker stood still ${r.longest.toFixed(1)} s`);
        assert.equal(r.across, 0, `${label}: the dog was across her row from its person`);
      }
    }
  }
});

// Is it Estelita that holds e (heldWhat, giveWay's tightest hold), with its partner on the leash (its dog, or its
// person) not held by anyone else? Then a stand of e is hers: a pair waiting on another walker stands for them.
function herHold(e, mate) {
  const her = (x) => Boolean(x && x.heldWhat && x.heldWhat.id === "estelita");
  const other = (x) => Boolean(x && x.heldWhat && x.heldWhat.id !== "estelita");
  return (her(e) && !other(mate)) || (her(mate) && !other(e));
}

// Ten minutes of the beach at max density with Estelita asleep on her bed on the dune, a walker (leashed dogs among
// them) coming every few seconds from either side on top of the beach's own. Returns the turns made while she held
// the walker or its dog, the longest stand (within MOVE_PX, while it wants to walk) she held it, and her sleep (frames
// asleep, and asleep on the dune).
function crowd(seed, every) {
  const kinds = ["leash", "person", "leash", "jogger"];
  const schedule = [];
  for (let at = 5, i = 0; at < 600; at += every, i++) schedule.push({ at, run: (sim) => sim.FM.life.trigger(kinds[i % kinds.length]) });
  const prev = new Map();
  const stands = new Map();
  const out = { turns: [], longest: 0, who: null, asleep: 0, frames: 0, onDune: 0, walkers: 0 };
  simulate({
    seconds: 600,
    seed,
    beach: true,
    density: 2,
    estelita: "sleeping",
    schedule,
    onFrame: (sim) => {
      out.frames++;
      if (sim.her.asleep) {
        out.asleep++;
        if (sim.FM.beach.liftAt(sim.her.x, sim.her.y) > 0) out.onDune++;
      }
      const all = sim.life.entities;
      for (const e of all) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        const mate = e.kind === "person" ? all.find((d) => d.kind === "dog" && d.leashed && d.owner === e) : e.leashed ? e.owner : null;
        const held = herHold(e, mate);
        const was = prev.get(e.id);
        if (!prev.has(e.id) && e.kind === "person") out.walkers++;
        // A turn decided while she held it (the frame before): never.
        if (was && was.dir !== e.dir && !e.leashed && was.held) out.turns.push({ id: e.id, x: Math.round(e.x), at: Math.round(sim.t / 1000) });
        prev.set(e.id, { dir: e.dir, held });
        // A stand, as the stuck harness measures it, while she holds it, on screen or a step off it.
        const s = stands.get(e.id);
        if (e.x < -40 || e.x > W + 40 || !held || !((e.want || 0) > 0) || !s || Math.hypot(e.x - s.x, e.y - s.y) > MOVE_PX) {
          stands.set(e.id, { x: e.x, y: e.y, t: sim.t });
          continue;
        }
        const seconds = (sim.t - s.t) / 1000;
        if (seconds > out.longest) {
          out.longest = seconds;
          out.who = { id: e.id, kind: e.kind, x: Math.round(e.x), at: Math.round(s.t / 1000) };
        }
      }
    },
  });
  return out;
}

test("C2: ten minutes of walkers every few seconds by Estelita asleep on the dune: none turns back for her or stands 2 s", () => {
  // She sleeps most of the runs taken together: a single seed may see her shift in her sleep, stand, get pushed off
  // her bed by whoever passes and walk a while (her own behaviour, out of #429's scope).
  const slept = { asleep: 0, frames: 0 };
  for (const [seed, every] of [[1, 4], [2, 6], [3, 5]]) {
    const r = crowd(seed, every);
    slept.asleep += r.asleep;
    slept.frames += r.frames;
    assert.ok(r.asleep > 0, `seed ${seed}: she never slept`);
    // The crowd may nudge her a little (separate), but she sleeps on the dune.
    assert.ok(r.onDune > 0.9 * r.asleep, `seed ${seed}: she slept off the dune ${(100 - (100 * r.onDune) / r.asleep).toFixed(0)}% of the time`);
    assert.ok(r.walkers >= 100, `seed ${seed}: only ${r.walkers} walkers`);
    assert.deepEqual(r.turns, [], `seed ${seed}: turned back while she held them`);
    assert.ok(r.longest <= STAND_S, `seed ${seed}: a walker she held stood ${r.longest.toFixed(1)} s ${JSON.stringify(r.who)}`);
  }
  assert.ok(slept.asleep > slept.frames / 3, `she slept ${((100 * slept.asleep) / slept.frames).toFixed(0)}% of the runs`);
});

// Every walker coming onto a quiet beach with Estelita lying at (hx, hy): the lane it starts on, and its leashed
// dog's, in ground depth at her X, against her footprint there. Returns the closest each came to her row, less
// the footprints (meters; below 0 the lane runs through her).
function spawns(seed, hx, hy, n) {
  const { FM, life, her, env } = beach(seed, hx, hy);
  const at = FM.space.toGround(hx, hy);
  const out = { people: 0, dogs: 0, closest: Infinity, worst: null };
  const check = (who, y, r) => {
    const gap = Math.abs(FM.space.toGround(hx, y).Z - at.Z) - her.r - r;
    if (gap < out.closest) {
      out.closest = gap;
      out.worst = { who, y: Math.round(y) };
    }
  };
  let t = 0;
  for (let i = 0; i < n; i++) {
    FM.life.trigger(["person", "leash", "jogger", "leash"][i % 4]);
    life.update(STEP, (t += 1000), env, her);
    for (const e of life.entities) {
      if (e.kind === "person") {
        out.people++;
        check("person", e.lane, FM.space.FOOTPRINT.person);
      } else if (e.kind === "dog" && e.leashed) {
        out.dogs++;
        check("dog", Math.min(e.owner.lane + 8, FM.life.LANE_BOTTOM), e.breed.withers * 0.7);
      }
    }
    life.entities.length = 0; // the next one comes onto an empty beach
  }
  return out;
}

test("C3: Estelita lying in the lane band with free lanes beside her: no walker, nor its dog, starts on a lane through her", () => {
  // Each spot leaves rows of the walkers' lane band (dry sand to LANE_BOTTOM) clear of her for a leashed pair, on
  // the dry sand's side or the sea's: at (1150, 540) none is, and the nearest way round applies instead (C1).
  for (const [hx, hy] of [[640, 530], [420, 545], [900, 520], [1150, 525], [300, 528]]) {
    for (const seed of [5, 9]) {
      const r = spawns(seed, hx, hy, 200);
      assert.ok(r.people === 200 && r.dogs === 100, `her at ${hx},${hy}, seed ${seed}: ${r.people} people, ${r.dogs} dogs`);
      assert.ok(r.closest >= 0, `her at ${hx},${hy}, seed ${seed}: a ${r.worst.who}'s lane at y ${r.worst.y} ran ${(-r.closest).toFixed(2)} m into her`);
    }
  }
});

// #554 C5: the limits the beach already holds hold with walkers going round her, the pier's piles on the sand
// among them. The leash harness's busy beach (tests/helpers/leash-run.js: max density, three leashed pairs, a loose
// dog and a person every 15 s, three minutes, Estelita in one state) on the real beach with the pier (its piles
// are obstacles everyone walks between), people walking and jogging too. The limits as they are: no two bodies
// (people, dogs, Estelita) overlap past the leash harness's 0.15 m, nobody who wants to walk stands still more
// than 10 s (the full beach's jam limit: not moving and not turning), and no leash stretches past its length
// (LEASH_M, with the harness's 0.1 m).
function busyPier(seed, estelita) {
  const schedule = [];
  for (let at = 0; at < 180; at += 15) schedule.push({ at, run: (sim) => ["leash", "leash", "dog", "person", "jogger", "leash"].forEach((k) => sim.FM.life.trigger(k)) });
  const out = { worst: 0, which: "", pairs: 0, leash: 0, leashed: 0, still: 0, who: "", walkers: new Set(), dogs: new Set(), piles: 0 };
  const walking = (e) => (e.kind === "person" || (e.kind === "dog" && !e.leashed)) && e.want > 0;
  const stands = new Map();
  let before = new Map();
  let herR = null;
  const { sim } = simulate({
    seconds: 180,
    seed,
    beach: true,
    density: 2,
    estelita,
    schedule,
    report: Infinity,
    onFrame: (sim) => {
      const { FM, life } = sim;
      const now = new Map();
      for (const e of life.entities) {
        if (e.kind !== "person" && e.kind !== "dog") continue;
        (e.kind === "person" ? out.walkers : out.dogs).add(e.id);
        const g = FM.space.toGround(e.x, e.y);
        now.set(e.id, { X: g.X, Z: g.Z, heading: e.heading });
        const b = before.get(e.id);
        if (!b || !walking(e)) stands.delete(e.id);
        else {
          const still = Math.hypot(g.X - b.X, g.Z - b.Z) < 0.05 * sim.step && Math.abs(e.heading - b.heading) < 1e-3;
          const s = still ? (stands.get(e.id) || 0) + sim.step : 0;
          stands.set(e.id, s);
          if (s > out.still) {
            out.still = s;
            out.who = `${e.kind} at ${Math.round(e.x)},${Math.round(e.y)} t=${Math.round(sim.t / 1000)} s`;
          }
        }
        if (e.kind === "dog" && e.leashed && e.owner) {
          const o = FM.space.toGround(e.owner.x, e.owner.y);
          out.leashed++;
          out.leash = Math.max(out.leash, Math.hypot(g.X - o.X, g.Z - o.Z));
        }
      }
      before = now;
      const all = life.obstacles().filter((o) => !o.static && o.x > 0 && o.x < W);
      // Her footprint grows the frame she stands up (lying, then standing): whoever was beside her clear of the
      // lying one is not walking into her, so she counts with the smaller of this frame's and the last.
      all.push({ id: "estelita", x: sim.her.x, y: sim.her.y, r: Math.min(sim.her.r, herR === null ? sim.her.r : herR) });
      herR = sim.her.r;
      for (let a = 0; a < all.length; a++) {
        for (let b = a + 1; b < all.length; b++) {
          const ga = FM.space.toGround(all[a].x, all[a].y);
          const gb = FM.space.toGround(all[b].x, all[b].y);
          const o = all[a].r + all[b].r - Math.hypot(ga.X - gb.X, ga.Z - gb.Z);
          out.pairs++;
          if (o > out.worst) {
            out.worst = o;
            out.which = `${all[a].id} / ${all[b].id} t=${Math.round(sim.t / 1000)} s`;
          }
        }
      }
    },
  });
  out.piles = sim.life.obstacles().filter((o) => String(o.id).startsWith("pier-pile")).length;
  out.max = sim.FM.life.LEASH_M;
  return out;
}

test("C5: many walkers, dogs and the pier: no overlap, nobody still over 10 s, no leash past its length", () => {
  for (const [seed, estelita] of [[8, "sleeping"], [12, "trotting"], [13, "sitting"]]) {
    const r = busyPier(seed, estelita);
    const label = `seed ${seed} (${estelita})`;
    assert.ok(r.piles > 0, `${label}: no pier piles on the sand`);
    assert.ok(r.walkers.size >= 40 && r.dogs.size >= 30, `${label}: only ${r.walkers.size} walkers and ${r.dogs.size} dogs`);
    assert.ok(r.pairs > 1000, `${label}: pairs ${r.pairs}`);
    assert.ok(r.worst < 0.15, `${label}: ${r.which} ${r.worst.toFixed(2)} m into each other`);
    assert.ok(r.still <= 10, `${label}: a walker stood still for ${r.still.toFixed(1)} s: ${r.who}`);
    assert.ok(r.leashed > 1000, `${label}: only ${r.leashed} leash frames to check`);
    assert.ok(r.leash <= r.max + 0.1, `${label}: a leash stretched to ${r.leash.toFixed(2)} m`);
  }
});
