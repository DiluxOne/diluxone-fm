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

// Runs the beach with a friend; returns what happened and the closest calls. `sceneSeed` seeds what the scene draws
// from its own Math.random (human.js), so a run repeats exactly (#646).
function run({ seconds, friend, estelita = "watching_sea", seed = 11, sceneSeed = seed + 2, period = "day", sleepFirst = 0, request = null, setup = null, onFrame = null }) {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(sceneSeed) });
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

// #646: what the scene draws from Math.random (the people's looks and steps) changed on every run, so the tests here
// passed or failed by chance.
test("the same seed gives the same run, the scene's own random included", () => {
  const once = () => {
    const out = run({ seconds: 300, friend: { temperament: "hyper", plan: ["bows", "ball", "wrestle"] }, seed: 21 });
    const { routines, phases, rearNose, longestRear, rearBy, worst, closest, frames, fetched, leashes } = out;
    return { routines: [...routines], phases, rearNose, longestRear, rearBy, worst, closest, frames, fetched: [...fetched], leashes };
  };
  const first = once();
  assert.ok(first.frames > 30 * 60, `together for ${(first.frames / 30).toFixed(0)} s`);
  assert.deepEqual(once(), first);
});

test("bows, wrestling and the ball for both: friendly geometry all along", () => {
  const out = run({ seconds: 600, friend: { temperament: "hyper", plan: ["bows", "ball", "wrestle"] }, seed: 21 });
  assert.ok(out.routines.has("ball") && out.routines.has("bows") && out.routines.has("wrestle"), out.phases.join(" "));
  assert.ok(out.longestRear < 1, `nose at her rear for ${out.longestRear.toFixed(1)} s in a row`);
  assert.ok(out.rearNose < 0.01 * (out.frames / 30), `nose at her rear ${out.rearNose.toFixed(1)} s in all`);
  assert.ok(out.closest > 0.55, `closest ${out.closest.toFixed(2)} m`);
});

// #646: bringing the ball back, the one without it went to a spot 1.2 m from the carrier toward wherever it already
// was: ahead of the carrier, that spot was on the carrier's own way, so the friend ran in her wake with its nose at
// her rear (and behind her, the friend's spot was at her rear). The people's own draws (human.js) are not seeded by
// the beach's seed, so this picks scene seeds whose draws put her ahead of the friend carrying the ball.
test("bringing the ball back, the other runs beside the carrier, never nose to rear in its wake", () => {
  const seeds = [68, 127, 136, 215]; // each held her nose at the rear 1.3 to 1.7 s before the fix
  for (const seed of seeds) {
    const out = run({ seconds: 600, friend: { temperament: "hyper", plan: ["bows", "ball", "wrestle"] }, seed: 21, sceneSeed: seed });
    assert.ok(out.routines.has("ball"), `seed ${seed}: ${out.phases.join(" ")}`);
    assert.ok(out.longestRear < 1, `seed ${seed}: nose at her rear for ${out.longestRear.toFixed(1)} s in a row`);
    assert.ok(out.closest > 0.55, `seed ${seed}: closest ${out.closest.toFixed(2)} m`);
  }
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
// of it, for good, and the game never ended. The scene seed is the one of the
// run that met it: the owner's look (scene/human.js) comes from the scene's own random.
test("the owner gets a ball dropped at the edge of their reach, and the session ends", () => {
  const out = run({ seconds: 330, friend: {}, sceneSeed: 1001 });
  assert.deepEqual(out.leashes.slice(0, 6), ["arriving", "unclipping", "free", "calling", "clipping", "away"]);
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
  // And with the people's own draws pinned (human.js is not seeded by the beach's seed): after the ball is dropped
  // the other one's spot lay on the carrier's way, so these two held its nose at her rear 1.7 s (#646). With 13 and
  // 148 the wash is under them as it brings the ball back: off the dry sand, it once had no side to step to.
  for (const [draw, routines] of [[undefined, ["wrestle", "ball"]], [76, ["wrestle", "ball"]], [115, ["wrestle", "ball"]], [13, ["ball"]], [148, ["ball"]]]) {
    for (const routine of routines) {
      const took = [];
      let placed = null;
      let next = null;
      let closest = Infinity;
      run({
        seconds: 120,
        friend: { temperament: "hyper", plan: [routine] },
        seed: 21,
        sceneSeed: draw,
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
      assert.ok(took.length >= 5, `${routine} (draw ${draw}): placed ${took.length} times`);
      const worst = Math.max(...took);
      assert.ok(worst <= 1000, `${routine} (draw ${draw}): clear of her rear after ${(worst / 1000).toFixed(2)} s at the worst (${took.map((x) => (x / 1000).toFixed(2)).join(", ")})`);
      assert.ok(closest > 0.55, `${routine} (draw ${draw}): bodies ${closest.toFixed(2)} m apart at the closest`);
    }
  }
});

// #554: the hello is no exception to "the umbrella's shade is no place for the game". Estelita sitting in the
// shade when the friend comes off the leash trots out of it to greet, as the merged beach once caught her not.
test("a friend unclipped while she sits in the umbrella's shade greets her out of it", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(5) });
  const dog = FM.estelita.create({ random: seeded(6) });
  FM.life.setDensity(0);
  const env = { estelita: "sitting", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  let t = 0;
  const step = () => {
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    t += FRAME;
  };
  for (let i = 0; i < 30 * 5; i++) step();
  const g = FM.space.toGround(dog.info().x, dog.info().y);
  FM.beach.UMBRELLA = FM.space.fromGround(g.X + 0.5, g.Z);
  const u = FM.space.toGround(FM.beach.UMBRELLA[0], FM.beach.UMBRELLA[1]);
  const shadeAt = () => {
    const me = FM.space.toGround(dog.info().x, dog.info().y);
    return Math.hypot(me.X - u.X, me.Z - u.Z);
  };
  assert.ok(shadeAt() < FM.space.FOOTPRINT.umbrellaShade, "she starts in the shade");
  FM.life.trigger("friend");
  let hello = false;
  let end = null;
  for (let i = 0; i < 30 * 90 && end === null; i++) {
    step();
    const f = life.friend;
    if (f && f.phase === "hello") hello = true;
    else if (hello) end = shadeAt();
  }
  assert.ok(hello && end !== null, "the friend came off the leash and greeted her");
  assert.ok(end >= FM.space.FOOTPRINT.umbrellaShade, `the hello ended ${end.toFixed(2)} m from the umbrella, in its shade`);
});

// #589: the tug's stick is a stick. It was drawn from one dog's head to the other's, plus a quarter beyond each
// end, so two dogs a few metres apart were joined by a line metres long. Records every stroke: its path, width.
function strokeContext() {
  const strokes = [];
  let path = [];
  const state = { lineWidth: 1, strokeStyle: "#000" };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === "beginPath") return () => (path = []);
      if (key === "moveTo" || key === "lineTo") return (x, y) => path.push([x, y]);
      if (key === "quadraticCurveTo") return (cx, cy, x, y) => path.push([x, y]);
      if (key === "stroke") return () => strokes.push({ path: path.slice(), width: target.lineWidth, color: target.strokeStyle });
      if (key in target) return target[key];
      if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop() {} });
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx, strokes };
}

function tugSession(FM, { herMouth, frMouth, row, stick }) {
  const s = FM.friends.createSession({ rnd: seeded(7), breed: "golden", temperament: "playful" });
  const dogInfo = { x: herMouth.x - 40, y: row, head: [herMouth.x - 5, herMouth.y - 6], body: { mouth: { ...herMouth } } };
  s.dog = { x: frMouth.x + 40, y: row, head: [frMouth.x + 5, frMouth.y - 6], body: { mouth: { ...frMouth } } };
  s.owner = { x: 100, y: row };
  s.stick = stick;
  return { s, dogInfo };
}

test("the tug's stick is 0.7 m long at the dogs' depth, never the gap between them, and about 5 cm thick (#589)", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const row = 560;
  const ppm = FM.space.ppm(row);
  const herMouth = { x: 400, y: row - 40 };
  const frMouth = { x: 400 + 3 * ppm, y: row - 40 }; // 3 m apart on the same row
  const span = (strokes) => {
    let best = 0;
    for (const st of strokes) for (const a of st.path) for (const b of st.path) best = Math.max(best, Math.hypot(a[0] - b[0], a[1] - b[1]));
    return best;
  };
  for (const stick of ["between", "her", "friend"]) {
    const { s, dogInfo } = tugSession(FM, { herMouth, frMouth, row, stick });
    const { ctx, strokes } = strokeContext();
    s.draw(ctx, {}, dogInfo, (c) => c);
    assert.ok(strokes.length >= 2, `${stick}: an outline and a body (${strokes.length} strokes)`);
    const length = span(strokes);
    assert.ok(Math.abs(length - 0.7 * ppm) <= 0.05 * 0.7 * ppm, `${stick}: the stick is ${(length / ppm).toFixed(2)} m on screen, not 0.7 m`);
    const widest = Math.max(...strokes.map((st) => st.width));
    assert.ok(widest >= 0.045 * ppm && widest <= 0.08 * ppm, `${stick}: ${(widest / ppm * 100).toFixed(1)} cm thick`);
    const ends = strokes[0].path;
    const mid = [(ends[0][0] + ends[ends.length - 1][0]) / 2, (ends[0][1] + ends[ends.length - 1][1]) / 2];
    if (stick === "between") {
      const centre = [(herMouth.x + frMouth.x) / 2, herMouth.y];
      assert.ok(Math.hypot(mid[0] - centre[0], mid[1] - centre[1]) < 0.05 * ppm, `between: centred between the mouths (${mid} vs ${centre})`);
    } else {
      const m = stick === "her" ? herMouth : frMouth;
      assert.ok(Math.hypot(mid[0] - m.x, mid[1] - m.y) < 0.05 * ppm, `${stick}: centred on the mouth (${mid} vs ${m.x},${m.y})`);
    }
  }
});

// #589: the two dogs hold the stick with their mouths. The tug brings them head to head, the stick's length apart,
// before the pull; a pull whose dogs drift further apart than that ends with one of them running off with it.
// The mouths' distance in metres: along the ground and in height, a small dog's mouth being lower than hers.
function mouthGap(FM, her, friend) {
  const g = (dog) => {
    const m = FM.ball.mouthAnchor(dog);
    return { ...FM.space.toGround(m.x, m.row), h: (m.row - m.y) / FM.space.ppm(m.row) };
  };
  const a = g(her);
  const b = g(friend);
  return Math.hypot(a.X - b.X, a.Z - b.Z, a.h - b.h);
}

test("the tug starts its pull with the mouths the stick's length apart, and they stay within it (#589)", () => {
  let STICK = 0;
  const starts = [];
  const pulling = [];
  let was = null;
  run({
    seconds: 80,
    seed: 13,
    friend: { temperament: "playful", plan: ["tug"] },
    onFrame: ({ FM, her, friend, routine }) => {
      STICK = FM.friends.STICK_M;
      const mode = routine === "tug" && friend ? friend.friendSession.routine.mode : null;
      if (mode === "pull" && her.body && friend.body) {
        const gap = mouthGap(FM, her, friend);
        if (was !== "pull") starts.push(gap);
        else pulling.push(gap);
      }
      was = mode;
    },
  });
  assert.ok(STICK > 0, "STICK_M is exported");
  assert.ok(starts.length >= 1, "a pull began");
  for (const gap of starts) assert.ok(Math.abs(gap - STICK) <= 0.1 * STICK, `the pull began with the mouths ${gap.toFixed(2)} m apart`);
  assert.ok(pulling.length > 0, "frames of pull");
  const out = pulling.filter((gap) => gap > 1.1 * STICK);
  assert.equal(out.length, 0, `pulling with the mouths up to ${Math.max(...pulling).toFixed(2)} m apart (${out.length} frames beyond ${(1.1 * STICK).toFixed(2)} m)`);
});

test("walking in to the grab, one dog carries the stick: it is between them only with the mouths the stick's length apart (#589)", () => {
  let STICK = 0;
  const between = [];
  const carried = [];
  run({
    seconds: 80,
    seed: 13,
    friend: { temperament: "playful", plan: ["tug"] },
    onFrame: ({ FM, her, friend, routine }) => {
      STICK = FM.friends.STICK_M;
      if (routine !== "tug" || !friend || !her.body || !friend.body) return;
      const fs = friend.friendSession;
      if (fs.routine.mode !== "grab") return;
      const gap = mouthGap(FM, her, friend);
      if (fs.stick === "between") between.push(gap);
      else if (fs.stick) carried.push(fs.stick);
    },
  });
  assert.ok(carried.length > 0, "while they walk in, a dog carries it");
  assert.ok(carried.every((who) => who === "her" || who === "friend"), `carried by ${[...new Set(carried)]}`);
  const far = between.filter((gap) => gap > 1.1 * STICK + 0.02);
  assert.equal(far.length, 0, `between mouths up to ${Math.max(0, ...between).toFixed(2)} m apart`);
});

test("a tug whose dogs drift apart ends: one wins and runs with the stick (#589)", () => {
  let pushed = null;
  let pullFrames = 0;
  let after = null;
  run({
    seconds: 80,
    seed: 13,
    friend: { temperament: "playful", plan: ["tug"] },
    onFrame: ({ FM, t, friend, routine }) => {
      if (routine !== "tug" || !friend) return;
      const r = friend.friendSession.routine;
      if (pushed === null) {
        if (r.mode !== "pull") return;
        if (++pullFrames < 15) return;
        // Pushed 1.5 m further from her, along the beach.
        const g = FM.space.toGround(friend.x, friend.y);
        const side = g.X >= friend.friendSession.herAt.X ? 1 : -1;
        const [x, y] = FM.space.fromGround(g.X + side * 1.5, g.Z);
        friend.x = x;
        friend.y = y;
        pushed = { t, until: r.until2 };
        return;
      }
      if (after === null && t - pushed.t <= 500) {
        if (r.mode === "run") after = { mode: r.mode, winner: r.winner, ms: t - pushed.t };
      }
    },
  });
  assert.ok(pushed, "a pull began");
  assert.ok(pushed.until - pushed.t > 1000, "the pull would have gone on a while");
  assert.ok(after, "the routine moved to run within half a second of the drift");
  assert.ok(["her", "friend"].includes(after.winner), `a winner: ${after.winner}`);
});

// #589: under a cloudy sky the stick's brown, mixed toward the night's blue, went grey. Its colour comes from the
// light alone and stays a brown that stands out from the sand.
test("under an overcast sky the stick stays brown and stands out from the sand (#589)", () => {
  const { loadWeatherScene, parseColor } = require("./helpers/weather-scene.js");
  const { PRESETS } = require("../scene/weather-model.js");
  const sky = loadWeatherScene();
  sky.skyWeather.set({ type: "weather", ...PRESETS.nublado, cloud: 100 });
  for (let i = 0, t = 0; i < 30 * 20; i++) sky.skyWeather.update(0.05, (t += 50));
  const FM = load(["ball.js", "friends.js"], { beach: true });
  assert.equal(typeof FM.friends.stickColor, "function", "FM.friends.stickColor is exported");
  const lum = (hex) => {
    const c = parseColor(hex);
    const ch = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  };
  const hue = (hex) => {
    const { r, g, b } = parseColor(hex);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max === min) return NaN;
    const h = max === r ? (g - b) / (max - min) : max === g ? 2 + (b - r) / (max - min) : 4 + (r - g) / (max - min);
    return (h * 60 + 360) % 360;
  };
  for (const period of ["day", "dawn", "dusk"]) {
    const P = sky.skyWeather.adjust(sky.beach.PALETTES[period]);
    assert.notEqual(P, sky.beach.PALETTES[period], `${period}: the overcast sky changes the palette`);
    const color = FM.friends.stickColor(P.light);
    const h = hue(color);
    assert.ok(h >= 20 && h <= 45, `${period}: the stick is ${color}, hue ${h.toFixed(0)}°`);
    const [hi, lo] = [lum(P.sand), lum(color)].sort((a, b) => b - a);
    const contrast = (hi + 0.05) / (lo + 0.05);
    assert.ok(contrast >= 3, `${period}: ${color} on the sand ${P.sand} is ${contrast.toFixed(2)}:1`);
  }
});
