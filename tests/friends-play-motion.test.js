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
  assert.ok(seen >= 30 * (Math.min(seconds, 30) - 0.5), `${routine} ran ${(seen / 30).toFixed(1)} s`);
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

test("C2: in wrestle the friend shifts round her front at least 0.25 m every 6 s, and her heading follows it", () => {
  const track = []; // [k, x, y]
  let FMr = null;
  let facing = 0;
  let frames = 0;
  play("wrestle", 45, ({ FM, k, her, fd }) => {
    FMr = FM;
    track.push([k, fd.x, fd.y]);
    if (k < 3) return;
    // Her heading toward the friend (on the ground: the screen's y is foreshortened by K).
    const to = Math.atan2((fd.y - her.y) / FM.estelita.K, fd.x - her.x);
    frames++;
    if (Math.cos(to - her.heading) > Math.cos(0.8)) facing++;
  });
  const end = track[track.length - 1][0];
  // In every 6 s it goes from one place to another at least 0.25 m away (the widest move within the window).
  const pts = track.filter(([k], i) => k >= 3 && i % 3 === 0);
  let worst = Infinity;
  for (let i = 0; i < pts.length && pts[i][0] + 6 <= end; i++) {
    const win = pts.filter(([k]) => k >= pts[i][0] && k <= pts[i][0] + 6);
    let spread = 0;
    for (const p of win) for (const q of win) spread = Math.max(spread, meters(FMr, p.slice(1), q.slice(1)));
    if (spread < worst) worst = spread;
    assert.ok(spread >= 0.25, `from ${pts[i][0].toFixed(1)} s the friend's place changed only ${spread.toFixed(2)} m in 6 s`);
  }
  assert.ok(end >= 40, `wrestle ran ${end.toFixed(0)} s`);
  assert.ok(facing / frames > 0.75, `she faced the friend ${((100 * facing) / frames).toFixed(0)}% of the time`);
});

for (const routine of ["bows", "wrestle"]) {
  test(`C4: in ${routine} the owner turns toward the dogs and changes posture within 15 s`, () => {
    let turned = false;
    const gestures = [];
    let start = null;
    let stepped = 0;
    let clap = 0;
    let wave = 0;
    play(routine, 15, ({ FM, her, fd, owner }) => {
      const mid = [(her.x + fd.x) / 2, (her.y + fd.y) / 2];
      const to = Math.atan2((mid[1] - owner.y) / FM.estelita.K, mid[0] - owner.x);
      if (Math.cos(to - owner.heading) > Math.cos(0.4)) turned = true;
      if (!start) start = [owner.x, owner.y];
      stepped = Math.max(stepped, Math.hypot(owner.x - start[0], owner.y - start[1]));
      clap = Math.max(clap, owner.clap || 0);
      wave = Math.max(wave, owner.wave || 0);
      const g = owner.idleGesture;
      if (g && gestures[gestures.length - 1] !== g) gestures.push(g);
    });
    assert.ok(turned, "the owner never looked at the dogs");
    assert.ok(gestures.length >= 1, "the owner never changed posture");
    for (const g of gestures) assert.ok(["shift", "clap", "wave"].includes(g.kind) && Number.isFinite(g.t), JSON.stringify(g));
    // The change shows: a step to the side, the hands clapping or an arm up.
    assert.ok(stepped >= 2 || clap > 0.6 || wave > 0.6, `posture: stepped ${stepped.toFixed(1)} px, clap ${clap.toFixed(2)}, wave ${wave.toFixed(2)}`);
  });
}

test("C5: two frames during a lunge of bows or a shift of wrestle show the dogs at different places, and life.friend tells where the friend is", () => {
  for (const routine of ["bows", "wrestle"]) {
    const frames = []; // [k, her, friend, life.friend]
    play(routine, 20, ({ FM, k, her, fd }) => frames.push([k, [her.x, her.y], [fd.x, fd.y], FM.life.friend]));
    // life.friend (FM.debug.state() in the browser) carries the friend dog's place.
    const [, , fr, told] = frames[frames.length - 1];
    assert.ok(told && Number.isFinite(told.x) && Number.isFinite(told.y), `${routine}: life.friend ${JSON.stringify(told && { x: told.x, y: told.y })}`);
    assert.ok(Math.hypot(told.x - fr[0], told.y - fr[1]) < 1, `${routine}: life.friend is where the friend is`);
    // Frames every 0.5 s from 6 s on, as the E2E takes them: within each lunge cycle of bows (3.2 s) or each 6 s of
    // wrestle, two of them show a dog at places more than MOVE_PX apart.
    const at = (k) => frames.reduce((a, f) => (Math.abs(f[0] - k) < Math.abs(a[0] - k) ? f : a));
    const span = routine === "bows" ? 3.2 : 6;
    for (let k = 6; k + span <= 20; k += span) {
      const shots = [];
      for (let j = k; j <= k + span; j += 0.5) shots.push(at(j));
      let moved = 0;
      for (const a of shots) for (const b of shots) moved = Math.max(moved, Math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1]), Math.hypot(a[2][0] - b[2][0], a[2][1] - b[2][1]));
      assert.ok(moved > MOVE_PX, `${routine}: from ${k.toFixed(1)} s no two frames differ (${moved.toFixed(1)} px)`);
    }
  }
});
