// Estelita's dog friends, with the real Estelita: long, varied play, then home on the leash. Only friendly
// play, ever: no mounting, no nosing at the rear beyond a hello.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const FRAME = 1000 / 30;

test("the repertoire is friendly play only: nothing sexual, no mounting, no rear sniffing", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const words = JSON.stringify(FM.friends.ROUTINES).toLowerCase();
  for (const bad of ["mount", "hump", "rear", "butt", "mate", "mating", "breed", "sex", "celo", "heat", "montar", "aparear"]) {
    assert.ok(!words.includes(bad), `routines mention ${bad}`);
  }
  for (const [name, r] of Object.entries(FM.friends.ROUTINES)) {
    assert.ok(r.seconds[0] >= 5 && r.seconds[1] <= 240, name);
    assert.ok(r.moves.length >= 2, name);
  }
});

// Runs the beach with a friend; returns what happened and the closest calls.
function run({ seconds, friend, estelita = "watching_sea", seed = 11, period = "day", sleepFirst = 0, request = null, setup = null, onFrame = null }) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  if (setup) setup(FM);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita, waves: 0.5, bpm: 90, light: period === "night" ? 0.4 : 1, period, life };
  const ctx = fakeContext();
  const out = { routines: new Map(), phases: [], rearNose: 0, worst: 0, closest: Infinity, asleepAtStart: false, fetched: new Set(), info: null, frames: 0, rearBy: {}, longestRear: 0, leashes: [], leashDrawn: 0 };
  let episode = 0;
  const U = FM.estelita.UNIT_M;
  let current = null;
  let started = 0;
  for (let i = 0; i < 30 * (seconds + sleepFirst); i++) {
    const t = i * FRAME;
    if (i === 30 * sleepFirst) {
      out.asleepAtStart = dog.info().asleep;
      if (request) FM.life.interaction(request);
      else if (friend !== undefined) FM.life.trigger("friend", friend ? { friend } : undefined);
    }
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    if (i % 2 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      dog.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
    const f = life.friend;
    if (f && !out.info) out.info = f;
    if (f && out.leashes[out.leashes.length - 1] !== f.leash) out.leashes.push(f.leash);
    const phase = f ? `${f.phase}:${f.routine || ""}` : "none";
    if (out.phases[out.phases.length - 1] !== phase) out.phases.push(phase);
    if (f && f.phase === "play") {
      if (current !== f.routine) {
        if (current) out.routines.set(current, (out.routines.get(current) || 0) + (t - started) / 1000);
        current = f.routine;
        started = t;
      }
    }
    // The geometry: her rear and the friend's nose; their bodies.
    const fd = life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
    if (onFrame) onFrame({ FM, t, her: dog.info(), friend: fd, routine: f && f.phase === "play" ? f.routine : null });
    if (fd) {
      out.frames++;
      const me = dog.info();
      const s = (y) => FM.estelita.scaleAt(y);
      const back = 0.56 * FM.space.SIZE.estelitaWithers; // her rear, behind her center, for her size
      const rear = FM.space.toGround(me.x - Math.cos(me.heading) * (back / U) * s(me.y), me.y - Math.sin(me.heading) * (back / U) * FM.estelita.K * s(me.y));
      const nose = FM.space.toGround(fd.x + Math.cos(fd.heading) * (0.4 / U) * s(fd.y), fd.y + Math.sin(fd.heading) * (0.4 / U) * FM.estelita.K * s(fd.y));
      const same = Math.cos(fd.heading - me.heading) > 0.5;
      if (same && Math.hypot(rear.X - nose.X, rear.Z - nose.Z) < 0.3) {
        out.rearNose += 1 / 30;
        out.rearBy[phase] = (out.rearBy[phase] || 0) + 1 / 30;
        episode += 1 / 30;
        out.longestRear = Math.max(out.longestRear, episode);
      } else episode = 0;
      const a = FM.space.toGround(me.x, me.y);
      const b = FM.space.toGround(fd.x, fd.y);
      const d = Math.hypot(a.X - b.X, a.Z - b.Z);
      out.closest = Math.min(out.closest, d);
      out.worst = Math.max(out.worst, me.r + fd.breed.withers * 0.7 - d);
    }
  }
  if (current) out.routines.set(current, (out.routines.get(current) || 0) + 0);
  out.life = life;
  out.FM = FM;
  return out;
}

test("a long session: several routines of a minute or more, then home on the leash", () => {
  const out = run({ seconds: 900, friend: { temperament: "playful", plan: ["chase", "wrestle", "rest", "tug", "foam"] }, seed: 12 });
  const names = [...out.routines.keys()];
  assert.deepEqual(names, ["chase", "wrestle", "rest", "tug", "foam"], out.phases.join(" "));
  for (const [name, secs] of out.routines) {
    if (!secs) continue;
    // #611: a rest is short (10 to 18 s), the games a minute or so.
    if (name === "rest") assert.ok(secs >= 10 && secs <= 18.1, `rest lasted ${secs.toFixed(1)} s`);
    else assert.ok(secs >= 38, `${name} lasted ${secs.toFixed(0)} s`);
  }
  assert.ok(out.phases.includes("leaving:leaving"), out.phases.join(" "));
  assert.equal(out.phases[out.phases.length - 1], "none", "they went home");
  // At most a moment in passing (a turn, a swap), never a sniffing session: under a second at a time and under
  // 1% of the time they spend together.
  assert.ok(out.longestRear < 1, `nose at her rear for ${out.longestRear.toFixed(1)} s in a row`);
  assert.ok(out.rearNose < 0.01 * (out.frames / 30), `nose at her rear ${out.rearNose.toFixed(1)} s in all: ${JSON.stringify(out.rearBy)}`);
  assert.ok(out.closest > 0.55, `bodies ${out.closest.toFixed(2)} m apart at the closest: never on top of each other`);
  assert.ok(out.worst < 0.15, `overlap ${out.worst.toFixed(2)} m`);
});

// #611: a rest that lasted up to a minute read as a frozen scene on air. A rest starts for 10 to 18 s for every
// temperament, the routine's own length and the watchdog's rest (unstick) alike.
test("C1: a rest lasts 10 to 18 s for every temperament, and so does the watchdog's", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const { ROUTINES, TEMPERAMENTS } = FM.friends;
  assert.ok(ROUTINES.rest.seconds[0] >= 10 && ROUTINES.rest.seconds[1] <= 18, `rest ${ROUTINES.rest.seconds}`);
  for (const temperament of Object.keys(TEMPERAMENTS)) {
    const [lo, hi] = TEMPERAMENTS[temperament].rest;
    assert.ok(lo >= 10 && hi <= 18 && lo <= hi, `${temperament}: rest ${lo}-${hi} s`);
    for (let seed = 1; seed <= 40; seed++) {
      const s = FM.friends.createSession({ rnd: seeded(seed), temperament });
      s.phase = "play";
      s.unstick(5000);
      assert.equal(s.routine.name, "rest");
      const secs = (s.routine.until - s.routine.t0) / 1000;
      assert.ok(secs >= 10 && secs <= 18, `${temperament} (seed ${seed}): the rest lasts ${secs.toFixed(1)} s`);
    }
  }
  // On the beach, from the rest's start to the next game.
  for (const temperament of Object.keys(TEMPERAMENTS)) {
    const out = run({ seconds: 110, friend: { temperament, plan: ["rest", "bows"] }, seed: 13 });
    assert.ok(out.routines.has("bows"), `${temperament}: ${out.phases.join(" ")}`);
    const secs = out.routines.get("rest");
    assert.ok(secs >= 10 && secs <= 18.1, `${temperament}: the rest lasted ${secs.toFixed(1)} s`);
  }
});

test("bows, wrestling and the ball for both: friendly geometry all along", () => {
  const out = run({ seconds: 600, friend: { temperament: "hyper", plan: ["bows", "ball", "wrestle"] }, seed: 21 });
  assert.ok(out.routines.has("ball") && out.routines.has("bows") && out.routines.has("wrestle"), out.phases.join(" "));
  assert.ok(out.longestRear < 1, `nose at her rear for ${out.longestRear.toFixed(1)} s in a row`);
  assert.ok(out.rearNose < 0.01 * (out.frames / 30), `nose at her rear ${out.rearNose.toFixed(1)} s in all`);
  assert.ok(out.closest > 0.55, `closest ${out.closest.toFixed(2)} m`);
});

test("temperaments and breeds change the friend; a puppy is small", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const puppy = FM.friends.createSession({ rnd: seeded(3), temperament: "puppy", breed: "golden" });
  const adult = FM.friends.createSession({ rnd: seeded(3), temperament: "playful", breed: "golden", color: "black" });
  assert.ok(puppy.breed.withers < adult.breed.withers * 0.7);
  assert.equal(adult.breed.coat, FM.friends.COATS.black);
  assert.equal(adult.breedKey, "golden");
  const plans = new Set();
  for (let i = 0; i < 20; i++) plans.add(FM.friends.createSession({ rnd: seeded(100 + i) }).plan.join(","));
  assert.ok(plans.size > 10, "sessions vary");
});

test("friends come on their own by day, never at night", () => {
  for (const period of ["day", "night"]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const life = FM.life.create({ random: seeded(7) });
    const dog = FM.estelita.create({ random: seeded(8) });
    const env = { estelita: period === "night" ? "sleeping" : "watching_sea", waves: 0.5, bpm: 84, light: period === "night" ? 0.4 : 1, period, life };
    let came = 0;
    let was = null;
    for (let i = 0; i < 30 * 60 * 30; i++) {
      const t = i * FRAME;
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      const f = life.friend;
      if (f && !was) came++;
      was = f;
    }
    if (period === "day") assert.ok(came >= 1, "a friend came in half an hour of day");
    else assert.equal(came, 0, "nobody brings a dog to play at night");
  }
});

test("from the chat: Toby the golden comes to play, and wakes her up", () => {
  const out = run({ seconds: 120, estelita: "sleeping", sleepFirst: 60, request: { kind: "play_friend", name: "Rogelio", friend: { name: "Toby", breed: "golden", color: "golden" } } });
  assert.ok(out.asleepAtStart);
  assert.equal(out.info.name, "Toby");
  assert.equal(out.info.breed, "golden");
  assert.ok(out.phases.some((p) => p.startsWith("play:")), out.phases.join(" "));
});

test("the playing_with_friend state brings a friend and they keep playing while it holds; then the friend goes", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(31) });
  const dog = FM.estelita.create({ random: seeded(32) });
  FM.life.setDensity(0);
  const env = { estelita: "playing_with_friend", waves: 0.5, bpm: 90, light: 0.4, period: "night", life };
  const routines = new Set();
  let i = 0;
  for (; i < 30 * 60 * 15; i++) {
    dog.update(1 / 30, i * FRAME, env);
    life.update(1 / 30, i * FRAME, env, dog.info());
    const f = life.friend;
    if (f && f.phase === "play") routines.add(f.routine);
  }
  assert.ok(life.friend && life.friend.phase === "play", "still playing after 15 minutes, even at night (it was asked)");
  assert.ok(routines.size >= 4, [...routines].join(","));
  env.estelita = "watching_sea";
  for (let j = 0; j < 30 * 60 * 4; j++, i++) {
    dog.update(1 / 30, i * FRAME, env);
    life.update(1 / 30, i * FRAME, env, dog.info());
  }
  assert.equal(life.friend, null, "the friend went home when the state changed");
});

test("the dev center starts a routine: with the friend there, or a friend comes for it", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(41) });
  const dog = FM.estelita.create({ random: seeded(42) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  assert.equal(FM.life.trigger("friend_routine", { routine: "mounting" }), false);
  assert.equal(FM.life.trigger("friend_routine", { routine: "tug" }), true);
  let first = null;
  let i = 0;
  for (; i < 30 * 90 && !first; i++) {
    dog.update(1 / 30, i * FRAME, env);
    life.update(1 / 30, i * FRAME, env, dog.info());
    if (life.friend && life.friend.phase === "play") first = life.friend.routine;
  }
  assert.equal(first, "tug");
  FM.life.trigger("friend_routine", { routine: "ball" });
  dog.update(1 / 30, i * FRAME, env);
  life.update(1 / 30, i * FRAME, env, dog.info());
  assert.equal(life.friend.routine, "ball");
});

// #132: "jugar con un amigo · pelea cara a cara" sent while she slept, and she kept sleeping while the friend
// waited. Anything asked for wakes her up and she plays.
test("a play routine asked for wakes her up, and she plays it with the friend", () => {
  for (const ask of [(FM) => FM.life.trigger("friend_routine", { routine: "wrestle" }), (FM) => FM.life.trigger("friend")]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const life = FM.life.create({ random: seeded(51) });
    const dog = FM.estelita.create({ random: seeded(52) });
    FM.life.setDensity(0);
    const env = { estelita: "sleeping", waves: 0.5, bpm: 84, light: 0.4, period: "night", life };
    let asleepBefore = false;
    let woke = false;
    let closest = Infinity;
    let routine = null;
    for (let i = 0; i < 30 * 160; i++) {
      const t = i * FRAME;
      if (i === 30 * 60) {
        asleepBefore = dog.info().asleep;
        ask(FM);
      }
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      if (i <= 30 * 60) continue;
      const f = life.friend;
      if (f && f.phase === "play") {
        routine = routine || f.routine;
        if (!dog.info().asleep) woke = true;
        const fd = life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
        if (fd) {
          const a = FM.space.toGround(fd.x, fd.y);
          const b = FM.space.toGround(dog.info().x, dog.info().y);
          closest = Math.min(closest, Math.hypot(a.X - b.X, a.Z - b.Z));
        }
      }
    }
    assert.ok(asleepBefore, "she was asleep");
    assert.ok(woke, "she woke up to play");
    assert.ok(closest < 1.5, `she went to the friend (${closest.toFixed(2)} m at the closest)`);
    if (ask.toString().includes("wrestle")) assert.equal(routine, "wrestle");
  }
});

test("a friend who comes on its own lets her sleep", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const s = FM.friends.createSession({ rnd: seeded(3) });
  assert.equal(s.wake, false);
  s.playNow("tug");
  assert.equal(s.wake, true, "but a routine asked for wakes her");
});

test("the leash state machine: unclip when the owner stops, call and clip back on to leave", () => {
  const { createLeash, leashStep } = load(["estelita.js", "human.js", "life.js"]).friends;
  let lg = createLeash();
  assert.equal(lg.state, "arriving");
  assert.ok(lg.onDog && lg.held);
  lg = leashStep(lg, { t: 1000, standing: false, leaving: false, dist: 0.9 });
  assert.equal(lg.state, "arriving", "walking in it stays clipped");
  lg = leashStep(lg, { t: 2000, standing: true, leaving: false, dist: 0.9 });
  assert.equal(lg.state, "unclipping");
  assert.equal(lg.crouch, 1, "the owner bends down");
  assert.ok(lg.onDog);
  lg = leashStep(lg, { t: 2500, standing: true, leaving: false, dist: 0.9 });
  assert.equal(lg.state, "unclipping", "it takes a moment");
  lg = leashStep(lg, { t: 4000, standing: true, leaving: false, dist: 0.9 });
  assert.equal(lg.state, "free");
  assert.ok(lg.held && !lg.onDog, "the leash stays in their hand, off the dog");
  lg = leashStep(lg, { t: 9000, standing: true, leaving: false, dist: 6 });
  assert.equal(lg.state, "free", "it stays free while they play");
  lg = leashStep(lg, { t: 20000, standing: true, leaving: true, dist: 6 });
  assert.equal(lg.state, "calling");
  assert.equal(lg.wave, 1, "an arm gesture");
  lg = leashStep(lg, { t: 20500, standing: true, leaving: true, dist: 6 });
  assert.equal(lg.state, "calling", "far away: keeps calling");
  lg = leashStep(lg, { t: 20600, standing: true, leaving: true, dist: 0.5 });
  assert.equal(lg.state, "calling", "the gesture is not skipped");
  lg = leashStep(lg, { t: 21500, standing: true, leaving: true, dist: 0.5 });
  assert.equal(lg.state, "clipping");
  assert.equal(lg.crouch, 1);
  assert.ok(lg.held && !lg.onDog);
  lg = leashStep(lg, { t: 23500, standing: true, leaving: true, dist: 0.5 });
  assert.equal(lg.state, "away");
  assert.ok(lg.onDog && lg.held);
  assert.equal(leashStep(lg, { t: 30000, standing: true, leaving: true, dist: 0.5 }), lg, "away is final");
});

test("a friend session unclips the leash, keeps it in hand while they play, and clips it back to leave", () => {
  const out = run({ seconds: 330, friend: {} });
  assert.deepEqual(out.leashes.slice(0, 6), ["arriving", "unclipping", "free", "calling", "clipping", "away"]);
  const f = out.life.entities.find((e) => e.friendSession);
  if (f && f.owner) assert.ok(f.owner.leash.held, "the leash never leaves the owner");
});

// #368: a ball dropped right at the edge of the owner's reach (0.5 m) once left the crouched hand a few pixels short
// of it, for good, and the game never ended. The owner's look (scene/human.js) is unseeded: seeded here, the run
// that met it.
test("the owner gets a ball dropped at the edge of their reach, and the session ends", () => {
  const random = Math.random;
  Math.random = seeded(1001);
  try {
    const out = run({ seconds: 330, friend: {} });
    assert.deepEqual(out.leashes.slice(0, 6), ["arriving", "unclipping", "free", "calling", "clipping", "away"]);
  } finally {
    Math.random = random;
  }
});

test("the chase reads as play: bows, the chaser role swaps, runs along the shore and never through the umbrella", () => {
  const umbrella = [1100, 640];
  const events = [];
  const ran = { x: 0, z: 0 }; // screen pixels run along the shore (x) and across it (y)
  let last = null;
  let pole = null;
  let nearest = Infinity;
  let frames = 0;
  const out = run({
    seconds: 130,
    seed: 5,
    friend: { temperament: "playful", plan: ["chase"] },
    setup: (FM) => {
      FM.beach.UMBRELLA = umbrella;
      FM.activity = { emit: (e) => e.kind === "friend" && events.push(e) }; // the quiet moments (bow, swap) never reach the real feed
      pole = FM.space.toGround(umbrella[0], umbrella[1]);
    },
    onFrame: ({ FM, her, friend, routine }) => {
      if (routine !== "chase" || !friend) return;
      frames++;
      const at = [her, friend].map((d) => FM.space.toGround(d.x, d.y));
      for (const p of at) nearest = Math.min(nearest, Math.hypot(p.X - pole.X, p.Z - pole.Z));
      // While the friend is really running (over 90 px/s on screen), which way does it go?
      if (last && Math.hypot(friend.x - last[0], friend.y - last[1]) > 3) {
        ran.x += Math.abs(friend.x - last[0]);
        ran.z += Math.abs(friend.y - last[1]);
      }
      last = [friend.x, friend.y];
    },
  });
  assert.ok(out.routines.has("chase"), out.phases.join(" "));
  assert.ok(frames > 30 * 40, `chased for ${(frames / 30).toFixed(0)} s`);
  const bows = events.filter((e) => e.phase === "bow").length;
  const swaps = events.filter((e) => e.phase === "swap");
  assert.ok(bows >= 3, `${bows} play bows`);
  assert.ok(swaps.length >= 4, `${swaps.length} role swaps`);
  assert.ok(swaps.some((e, i) => i && e.runner !== swaps[i - 1].runner), "the chaser changes");
  assert.equal(new Set(swaps.map((e) => e.runner)).size, 2, "each of them leads");
  assert.ok(ran.x > 2.5 * ran.z, `the friend ran ${ran.x.toFixed(0)} px along the shore and ${ran.z.toFixed(0)} px across it`);
  assert.ok(nearest > out.FM.space.FOOTPRINT.umbrellaShade, `${nearest.toFixed(2)} m from the umbrella at the closest`);
});

// #438: a dog at play carries its tail up and wags it fast, Estelita and the friend alike. The tip of the
// drawn tail (tailPoints) stays above the croup over the whole wag, for the friend's breed and for her.
test("at play both dogs carry the tail up and wag it fast, in every routine", () => {
  for (const routine of ["chase", "bows", "wrestle", "tug", "foam", "ball"]) {
    const FM = load(["estelita.js", "human.js", "life.js"]);
    const { tailPoints } = FM.estelita;
    assert.equal(typeof tailPoints, "function", "tailPoints is exported");
    const life = FM.life.create({ random: seeded(61) });
    const dog = FM.estelita.create({ random: seeded(62) });
    FM.life.setDensity(0);
    const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
    FM.life.trigger("friend_routine", { routine });
    const raised = (breed, height, wag) => {
      const base = [0, 40];
      const tip = tailPoints(base, { wrap: 0 }, { tail: height, wag }, breed).at(-1);
      return tip[2] > base[1];
    };
    let since = null;
    let checked = 0;
    for (let i = 0; i < 30 * 150 && checked < 30 * 20; i++) {
      const t = i * FRAME;
      dog.update(1 / 30, t, env);
      life.update(1 / 30, t, env, dog.info());
      const f = life.friend;
      if (!f || f.phase !== "play" || f.routine !== routine) {
        since = null;
        continue;
      }
      if (since === null) since = t;
      if (t - since < 4000) continue; // the springs settle
      const fd = life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
      if (!fd) continue;
      checked++;
      const her = dog.sample().tailNow;
      const its = fd.rig.tail;
      assert.ok(her && her.hz >= 3, `${routine}: her wag at ${her && her.hz} Hz`);
      assert.ok(its.hz >= 3, `${routine}: the friend's wag at ${its.hz} Hz`);
      for (const wag of [-0.7, 0, 0.7]) {
        assert.ok(raised(undefined, her.height, wag), `${routine}: her tail at ${her.height.toFixed(2)} is not above her back`);
        assert.ok(raised(fd.breed, its.height, wag), `${routine}: the ${fd.breed.tail} tail at ${its.height.toFixed(2)} is not above the friend's back`);
      }
    }
    assert.ok(checked > 30 * 5, `${routine}: played for ${(checked / 30).toFixed(1)} s after settling`);
  }
});

// #646: placed nose to rear behind her, facing her way, during wrestle and during the ball, the friend steps off
// her rear within a second (a rear guard every frame, whatever the random drew), never onto her body. Placed again
// every few seconds of the routine, so it holds wherever the game has them.
test("put nose to rear behind her in wrestle or the ball, the friend is clear of her rear within 1 s", () => {
  for (const routine of ["wrestle", "ball"]) {
    const took = [];
    let placed = null;
    let next = null;
    let closest = Infinity;
    run({
      seconds: 120,
      friend: { temperament: "hyper", plan: [routine] },
      seed: 21,
      onFrame: ({ FM, t, her, friend, routine: now }) => {
        if (!friend || now !== routine) return;
        if (next === null) next = t + 4000; // the routine under way
        const U = FM.estelita.UNIT_M;
        const s = (y) => FM.estelita.scaleAt(y);
        const back = 0.56 * FM.space.SIZE.estelitaWithers;
        const rear = FM.space.toGround(her.x - Math.cos(her.heading) * (back / U) * s(her.y), her.y - Math.sin(her.heading) * (back / U) * FM.estelita.K * s(her.y));
        if (placed === null) {
          if (t < next) return;
          // Its nose on her rear, facing the way she faces.
          const [x, y] = FM.space.fromGround(rear.X, rear.Z);
          friend.heading = her.heading;
          friend.x = x - Math.cos(her.heading) * (0.4 / U) * s(y);
          friend.y = y - Math.sin(her.heading) * (0.4 / U) * FM.estelita.K * s(y);
          placed = t;
          return;
        }
        const nose = FM.space.toGround(friend.x + Math.cos(friend.heading) * (0.4 / U) * s(friend.y), friend.y + Math.sin(friend.heading) * (0.4 / U) * FM.estelita.K * s(friend.y));
        const a = FM.space.toGround(her.x, her.y);
        const b = FM.space.toGround(friend.x, friend.y);
        closest = Math.min(closest, Math.hypot(a.X - b.X, a.Z - b.Z));
        const same = Math.cos(friend.heading - her.heading) > 0.5;
        if (!same || Math.hypot(rear.X - nose.X, rear.Z - nose.Z) >= 0.3 || t - placed > 3000) {
          took.push(t - placed);
          placed = null;
          next = t + 3000;
        }
      },
    });
    assert.ok(took.length >= 5, `${routine}: placed ${took.length} times`);
    const worst = Math.max(...took);
    assert.ok(worst <= 1000, `${routine}: clear of her rear after ${(worst / 1000).toFixed(2)} s at the worst (${took.map((x) => (x / 1000).toFixed(2)).join(", ")})`);
    assert.ok(closest > 0.55, `${routine}: bodies ${closest.toFixed(2)} m apart at the closest`);
  }
});
