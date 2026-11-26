// #368: on the live stream Estelita and a friend's dog stood stuck together at the left edge by the pier for
// minutes, and the people round them walked in place: each waited for the other to move. Nobody on the beach
// stays stuck: holds are broken, and a watchdog frees whoever still stands for a minute while it should move.
const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate, place, meters } = require("./helpers/beach-sim.js");

const HOUR = 3600;

// A long day at the beach: viewers' visits (fetch among them), friends' dogs (some meeting her at the left edge
// by the pier), people and dogs walking both ways, and Estelita's states one after another.
function busyDay(seed, hours) {
  const schedule = [];
  const visits = ["play", "greet", "treat", "pet"];
  for (let at = 60, i = 0; at < hours * HOUR; at += 420, i++) {
    if (i % 3 === 0) schedule.push({ at, run: (sim) => sim.FM.life.interaction({ kind: visits[(i / 3) % 4], name: "Ana" }) });
    else if (i % 3 === 1) {
      schedule.push({
        at,
        run: (sim) => {
          if (i % 2) place(sim, 70 + (i % 5) * 40, 520 + (i % 3) * 20);
          sim.FM.life.trigger("friend");
        },
      });
    } else schedule.push({ at, run: (sim) => ["leash", "person", "dog", "jogger"].forEach((k) => sim.FM.life.trigger(k)) });
  }
  const states = ["watching_sea", "trotting", "chasing_foam", "sitting"];
  return simulate({ seconds: hours * HOUR, seed, schedule, estelita: (t) => states[Math.floor(t / 900000) % states.length], report: 60 });
}

// The 2026-11-26 case: a friend's dog comes while Estelita stands at the left edge by the pier's first pile on
// the sand, and people, leashed dogs and joggers walk both ways through the piles. onFrame(sim, friendDog) runs
// every frame. x: where she stands (screen px), by default a step right of the pile.
function byThePier(seed, seconds, onFrame, x = null) {
  let pile = null;
  return simulate({
    seconds,
    seed,
    report: 20,
    setup: (sim) => {
      const piles = sim.FM.pier.near();
      pile = piles[piles.length - 1];
    },
    schedule: [
      { at: 1, run: (sim) => (place(sim, x === null ? pile.x + 40 : x, pile.y + 10), sim.FM.life.trigger("friend")) },
      ...[5, 20, 40, 60, 90, 120, 200, 300].map((at) => ({ at, run: (sim) => ["person", "person", "leash", "dog", "jogger"].forEach((k) => sim.FM.life.trigger(k)) })),
    ],
    onFrame: (sim) => {
      if (onFrame) onFrame(sim, sim.life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed) || null);
    },
  });
}

test("C1: Estelita and a friend's dog by the pier's first pile, people walking through: nobody stays stuck", () => {
  for (const seed of [1, 4, 7, 11]) {
    const out = byThePier(seed, 900);
    assert.ok(out.events.some((e) => e.kind === "friend" && e.phase === "routine"), `seed ${seed}: they never played`);
    assert.deepEqual(out.stuck.filter((s) => s.seconds >= 60), [], `seed ${seed}: stuck ${JSON.stringify(out.stuck)}`);
    // The holds break where they happen; the watchdog is the last resort, once at most in a crowd like this.
    assert.ok(out.sim.life.stuck <= 1, `seed ${seed}: the watchdog freed ${out.sim.life.stuck}`);
  }
});

test("C1: the friends' game keeps its spots clear of the pier's piles on the sand", () => {
  for (const seed of [2, 3, 4]) {
    let closest = Infinity;
    byThePier(seed, 600, (sim) => {
      const it = sim.life.interest(sim.her.x, sim.her.y);
      const routine = sim.life.friend && sim.life.friend.routine;
      // Where the game sends her (not the ball's spot, nor her own place while they wait for the throw).
      if (!it || !it.friend || it.id === "ball" || !it.spot || !["foam", "chase", "rest"].includes(routine)) return;
      for (const p of sim.FM.pier.near()) closest = Math.min(closest, meters(sim.FM, it.spot, [p.x, p.y]) - p.r);
    });
    assert.ok(closest >= 0.85, `seed ${seed}: a spot of the game ${closest.toFixed(2)} m from a pile`);
  }
});

test("C1: six hours of visits, friends' dogs and fetch: nobody stands still a minute while walking or playing", () => {
  for (const seed of [5, 10]) {
    const out = busyDay(seed, 6);
    const kinds = new Set(out.events.map((e) => e.kind));
    for (const kind of ["visit", "friend", "person", "dog"]) assert.ok(kinds.has(kind), `seed ${seed}: no ${kind} all day`);
    assert.ok(out.events.some((e) => e.kind === "visit" && e.phase === "throw"), `seed ${seed}: no game of fetch`);
    assert.deepEqual(out.stuck, [], `seed ${seed}: stuck ${JSON.stringify(out.stuck)} (longest ${JSON.stringify(out.longest)})`);
    // The holds are broken where they happen: the watchdog is a last resort, rare.
    assert.ok((out.sim.life.stuck || 0) < 6, `seed ${seed}: the watchdog freed ${out.sim.life.stuck} in 6 h`);
  }
});

test("C2: Estelita and a friend's dog meeting by the left edge and the pier: never on top of each other for 2 s, and both move on", () => {
  // At the pile, and between it and the screen's left edge.
  const cases = [[6], [17], [19], [2, 70], [8, 70], [19, 70]];
  for (const [seed, x] of cases) {
    let overlap = 0;
    let longest = 0;
    let routines = 0;
    let stand = null; // the friend at play, short of its spot: where and since when
    let stood = 0;
    const out = byThePier(seed, 600, (sim, fr) => {
      if (!fr) return void (overlap = 0);
      if (!(fr.goalFar > 0.25) || !stand || Math.hypot(fr.x - stand.x, fr.y - stand.y) > 6) stand = { x: fr.x, y: fr.y, t: sim.t };
      stood = Math.max(stood, (sim.t - stand.t) / 1000);
      // Their bodies: her footprint and the friend's (scene/life.js radius), center to center on the ground.
      const apart = meters(sim.FM, [fr.x, fr.y], [sim.her.x, sim.her.y]);
      const bodies = (sim.her.r || sim.FM.space.FOOTPRINT.estelita) + fr.breed.withers * 0.7;
      overlap = apart < bodies - 0.02 ? overlap + sim.step : 0;
      longest = Math.max(longest, overlap);
    }, x);
    routines = out.events.filter((e) => e.kind === "friend" && e.phase === "routine").length;
    assert.ok(longest <= 2, `seed ${seed}: on top of each other for ${longest.toFixed(1)} s`);
    assert.ok(routines >= 3, `seed ${seed}: only ${routines} routines`);
    // Both move on: neither stands short of where the game sends it for long.
    assert.ok(stood < 10, `seed ${seed}: the friend stood ${stood.toFixed(0)} s short of its spot`);
    assert.ok((out.longest.estelita || 0) < 15, `seed ${seed}: she stood ${(out.longest.estelita || 0).toFixed(0)} s short of her spot`);
  }
});
