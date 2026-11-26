// #368: on the live stream Estelita and a friend's dog stood stuck together at the left edge by the pier for
// minutes, and the people round them walked in place: each waited for the other to move. Nobody on the beach
// stays stuck: holds are broken, and a watchdog frees whoever still stands for a minute while it should move.
const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate, place } = require("./helpers/beach-sim.js");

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
