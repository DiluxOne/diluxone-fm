// #606: a friend's visit in `bows` or `wrestle` looked frozen on air: both dogs stood within a few pixels of one
// place for up to 70 s, and the owner had nothing to do. The fake lunges, the bounces back and the shifts round her
// front are now walked, and the owner follows the game with the head and changes posture now and then.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const STEP = 1 / 30;
const MOVE_PX = 6;

// A friend's visit playing `routine`, with the real Estelita and nobody else on the beach. onFrame({ FM, k, her,
// fd, owner, s }) runs every frame of the routine, k its seconds; it stops after `seconds` of the routine.
function play(routine, seconds, onFrame, { seed = 5, temperament = "playful" } = {}) {
  const FM = load(["estelita.js", "human.js", "pier.js", "ball.js", "friends.js", "life.js"]);
  const life = FM.life.create({ random: seeded(seed) });
  const dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  let triggered = false;
  let seen = 0;
  for (let i = 0; i < 30 * 240; i++) {
    const t = i * STEP * 1000;
    if (i === 30 && !triggered) triggered = FM.life.trigger("friend", { friend: { temperament, plan: [routine] } });
    dog.update(STEP, t, env);
    life.update(STEP, t, env, dog.info());
    const fd = life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed);
    const s = fd && fd.friendSession;
    if (!s || s.phase !== "play" || !s.routine || s.routine.name !== routine) {
      if (seen) break;
      continue;
    }
    const k = (t - s.routine.t0) / 1000;
    if (k > seconds) break;
    seen++;
    onFrame({ FM, k, t, her: dog.info(), fd, owner: s.owner, s });
  }
  assert.ok(seen > 30 * Math.min(seconds, 30), `${routine} ran ${(seen / 30).toFixed(1)} s`);
}

const ground = (FM, x, y) => FM.space.toGround(x, y);
const meters = (FM, a, b) => {
  const p = ground(FM, a[0], a[1]);
  const q = ground(FM, b[0], b[1]);
  return Math.hypot(p.X - q.X, p.Z - q.Z);
};

// The longest stretch (s) in which a body stays within MOVE_PX of one place, from a list of [k, x, y].
function longestStill(track) {
  let anchor = null;
  let worst = 0;
  for (const [k, x, y] of track) {
    if (!anchor || Math.hypot(x - anchor[1], y - anchor[2]) > MOVE_PX) anchor = [k, x, y];
    worst = Math.max(worst, k - anchor[0]);
  }
  return worst;
}

test("C1: in bows each dog lunges at least 0.25 m toward the other and comes back, and neither stays planted over 6 s", () => {
  const track = { her: [], friend: [] }; // [k, x, y]
  let FMr = null;
  play("bows", 40, ({ FM, k, her, fd }) => {
    FMr = FM;
    track.her.push([k, her.x, her.y]);
    track.friend.push([k, fd.x, fd.y]);
  });
  // From the third cycle on, both are at their spots: in each 3.2 s cycle the one not bowing lunges (from 1 s in)
  // and is back on its spot before its own bow is over (1.2 s into the next cycle).
  const checked = { her: 0, friend: 0 };
  for (let c = 2; (c + 1) * 3.2 + 1.2 <= 40; c++) {
    const who = c % 2 ? "friend" : "her"; // the friend bows in even cycles, she in odd ones
    const path = track[who].filter(([k]) => k >= c * 3.2 + 0.9 && k <= (c + 1) * 3.2 + 1.2);
    const start = path[0].slice(1);
    const out = Math.max(...path.map((p) => meters(FMr, start, p.slice(1))));
    const back = meters(FMr, start, path[path.length - 1].slice(1));
    assert.ok(out >= 0.25, `cycle ${c}: ${who} lunged ${out.toFixed(2)} m`);
    assert.ok(back < 0.1, `cycle ${c}: ${who} ended ${back.toFixed(2)} m from where the lunge began (out ${out.toFixed(2)} m)`);
    checked[who]++;
  }
  assert.ok(checked.her >= 4 && checked.friend >= 4, `lunges checked ${JSON.stringify(checked)}`);
  const still = { her: longestStill(track.her.filter(([k]) => k > 4)), friend: longestStill(track.friend.filter(([k]) => k > 4)) };
  assert.ok(still.her <= 6 && still.friend <= 6, `planted for ${JSON.stringify(still)} s`);
});
