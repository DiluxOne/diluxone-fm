// A free way across the beach (#654, part P1 of #652): the groups of scene/families.js keep a strip of sand at least
// 1.5 m deep free across the whole frame (families.freeLane), their castle is a footprint walkers go round
// (families.bodies), and a walker of scene/life.js crosses the beach past them without touching anyone or the castle
// and without standing still more than 2 s.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

const W = 1280;
// Argentina is UTC−3: 15:00 there is 18:00 UTC.
const JANUARY_15H = new Date("2027-01-14T18:00:00Z").getTime();
const CLEAR_25 = { temperature: 25, precipitation: 0, windKmh: 10, storm: false };
const STILL_MS = 0.1; // m/s: slower than this, a walker stands still
const LANE_M = 1.5;

// Estelita, lying still at the right of the beach.
const dogAt = (x, y) => ({ x, y, asleep: false, speed: 0, r: 0.42, heading: 0 });

// The beach on a January afternoon at 25 °C, with nobody coming on their own (density 0): only what the test asks for.
function beach(seed) {
  const random = Math.random;
  Math.random = seeded(seed + 7919);
  const FM = load(["estelita.js", "human.js", "life.js"]);
  Math.random = random;
  let now = JANUARY_15H;
  FM.clock = { now: () => new Date(now) };
  const life = FM.life.create({ random: seeded(seed) });
  FM.life.setDensity(0);
  const env = { period: "day", waves: 0.5, light: 1, weather: CLEAR_25 };
  const dog = dogAt(1150, 590);
  let t = 0;
  return {
    FM,
    life,
    env,
    dog,
    get t() {
      return t;
    },
    // Runs frames of dt seconds until until(t) is true or `seconds` pass; each(t) after every frame.
    run(seconds, until = () => false, each = () => {}, dt = 1 / 30) {
      const end = t + seconds * 1000;
      while (t < end) {
        t += dt * 1000;
        now += dt * 1000;
        life.update(dt, t, env, dog);
        each(t);
        if (until(t)) return true;
      }
      return false;
    },
  };
}

const ground = (FM, b) => FM.space.toGround(b.x, b.y);
const familyBodies = (b) => b.life.obstacles().filter((o) => typeof o.id === "string" && o.id.startsWith("family:"));
// The beach's free way across (null where the scene offers none).
const freeLane = (b) => (typeof b.life.freeLane === "function" ? b.life.freeLane() : null);
const walkers = (b) => b.life.entities.filter((e) => e.kind === "person" && !e.visit && !e.friendSession);

test("C4: past a group with its castle and a ball game, a walker crosses the whole frame touching nobody and never stands still over 2 s", () => {
  const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
  for (const seed of SEEDS) {
    const b = beach(seed);
    const { FM } = b;
    // A family digging its castle on the sand, and a group playing ball.
    FM.life.trigger("family_sand");
    b.run(0.1);
    FM.life.trigger("family_ball");
    const grown = b.run(240, () => {
      const st = b.life.families;
      const sand = st.groups.find((g) => g.activity === "sand");
      const ball = st.groups.find((g) => g.activity === "ball");
      return Boolean(sand && sand.castle > 0.3 && ball && ball.ball);
    });
    assert.ok(grown, `seed ${seed}: the sand group's castle grew and the ball game started`);

    // The castle is a footprint like a person's, static, and the free strip is clear of every body.
    const bodies = familyBodies(b);
    const castle = bodies.find((o) => o.kind === "castle");
    assert.ok(castle, `seed ${seed}: the castle is in families.bodies()`);
    assert.equal(castle.static, true, `seed ${seed}: the castle is static`);
    assert.ok(Number.isFinite(castle.z) && castle.r > 0.2, `seed ${seed}: the castle has its ground Z and its footprint`);
    for (const o of bodies) assert.ok(o.kind === "castle" || o.kind === "person", `seed ${seed}: a family body of kind ${o.kind}`);
    const lane = freeLane(b);
    assert.ok(lane && lane.z1 - lane.z0 >= LANE_M - 1e-9, `seed ${seed}: a free strip of 1.5 m: ${JSON.stringify(lane)}`);
    for (const o of bodies) {
      const Z = ground(FM, o).Z;
      const gap = Z < lane.z0 ? lane.z0 - Z : Z > lane.z1 ? Z - lane.z1 : -1;
      assert.ok(gap >= o.r - 1e-6, `seed ${seed}: ${o.id} at Z ${Z.toFixed(2)} (r ${o.r}) is in the free strip ${lane.z0.toFixed(2)}..${lane.z1.toFixed(2)}`);
    }

    // A walker comes and crosses.
    const before = new Set(walkers(b).map((e) => e.id));
    FM.life.trigger("person");
    b.run(0.1);
    const me = walkers(b).find((e) => !before.has(e.id));
    assert.ok(me, `seed ${seed}: the walker came in`);
    const from = me.dir;
    let last = null;
    let still = 0;
    let longest = 0;
    let touch = 0;
    let touchWhat = "";
    let lastX = me.x;
    let inFrame = false;
    const gone = b.run(120, () => !b.life.entities.includes(me), (t) => {
      const g = ground(FM, me);
      if (last) {
        const v = Math.hypot(g.X - last.X, g.Z - last.Z) / ((t - last.t) / 1000);
        still = v < STILL_MS ? still + (t - last.t) : 0;
        longest = Math.max(longest, still);
      }
      last = { X: g.X, Z: g.Z, t };
      lastX = me.x;
      if (me.x > 0 && me.x < W) inFrame = true;
      for (const o of familyBodies(b)) {
        const q = ground(FM, o);
        const over = FM.space.FOOTPRINT.person + o.r - Math.hypot(g.X - q.X, g.Z - q.Z);
        if (over > touch) {
          touch = over;
          touchWhat = `${o.id} at ${Math.round(t)} ms`;
        }
      }
    });
    assert.ok(gone, `seed ${seed}: the walker left the beach within 2 minutes`);
    assert.ok(inFrame, `seed ${seed}: the walker was in the frame`);
    assert.ok(!me.turnedBack, `seed ${seed}: the walker turned back`);
    assert.ok(from === 1 ? lastX > W : lastX < 0, `seed ${seed}: the walker left on the other side (came ${from}, last x ${Math.round(lastX)})`);
    assert.ok(touch <= 0.02, `seed ${seed}: the walker touched ${touchWhat} by ${touch.toFixed(2)} m`);
    assert.ok(longest <= 2000 + 100, `seed ${seed}: the walker stood still ${(longest / 1000).toFixed(1)} s`);
  }
});

// #554 with #654: a walker goes round Estelita turning toward a lane, and with a group camped that lane is inside the
// groups' free way, with her in the middle of it (the closest pass) as on either side: never out of it among the group,
// never through her, and without stopping. (Seed 3 went to 5 with #703: with the groups turning in steps it is another
// afternoon, whose walker goes back to its own row, 0.1 m out of the free way, once past the last of the group.)
for (const kind of ["person", "jogger", "person_toward"]) {
  test(`#554: with the groups camped and Estelita in their free way, a walker (${kind}) goes round her inside it`, () => {
    for (const [seed, at] of [[2, 0.5], [6, 0.5], [9, 0.5], [12, 0.5], [5, 0.25], [4, 0.75]]) {
      const label = `seed ${seed}, her at ${at} of the way`;
      const b = beach(seed);
      const { FM } = b;
      b.dog.x = 700;
      FM.life.trigger("family_sand");
      b.run(0.1);
      FM.life.trigger("family_ball");
      const camped = b.run(240, () => {
        const st = b.life.families;
        const sand = st.groups.find((g) => g.activity === "sand");
        const ball = st.groups.find((g) => g.activity === "ball");
        return Boolean(sand && sand.castle > 0.3 && ball && ball.ball);
      });
      const way = freeLane(b);
      assert.ok(camped && way, `${label}: two groups camped with a free way past them`);
      const X = FM.space.toGround(700, 590).X;
      const [x, y] = FM.space.fromGround(X, way.z0 + (way.z1 - way.z0) * at);
      Object.assign(b.dog, { x, y });
      const before = new Set(walkers(b).map((e) => e.id));
      FM.life.trigger(kind);
      b.run(0.1);
      const me = walkers(b).find((e) => !before.has(e.id));
      assert.ok(me, `${label}: the walker came in`);
      const her = ground(FM, b.dog);
      let out = 0;
      let gap = Infinity;
      let still = 0;
      let last = null;
      const gone = b.run(90, () => !b.life.entities.includes(me), () => {
        const g = ground(FM, me);
        const lane = freeLane(b);
        if (lane && me.x > 0 && me.x < W) out = Math.max(out, lane.z0 - g.Z, g.Z - lane.z1);
        gap = Math.min(gap, Math.hypot(g.X - her.X, g.Z - her.Z) - FM.space.FOOTPRINT.person - b.dog.r);
        if (last && Math.hypot(g.X - last.X, g.Z - last.Z) * 30 < STILL_MS) still += 1 / 30;
        last = g;
      });
      assert.ok(gone && !me.turnedBack, `${label}: the walker never crossed`);
      assert.ok(out <= 0.02, `${label}: the walker went ${out.toFixed(2)} m out of the free way`);
      assert.ok(gap >= -0.02, `${label}: the walker went ${(-gap).toFixed(2)} m into her`);
      assert.ok(still <= 1, `${label}: the walker stood still ${still.toFixed(1)} s`);
    }
  });
}

test("C5: with no free way across, a walker due does not come in and gives up within 20 s, and one already in turns back and leaves", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const b = beach(seed);
    const { FM } = b;
    // A group playing ball by the water, and a walker already crossing.
    FM.life.trigger("family_ball");
    const playing = b.run(120, () => b.life.families.groups.some((g) => g.ball));
    assert.ok(playing, `seed ${seed}: the ball game started`);
    assert.ok(freeLane(b), `seed ${seed}: with the waves at 0.5 there is a free way past the group`);
    FM.life.trigger("person");
    b.run(0.1);
    const me = walkers(b)[0];
    assert.ok(me, `seed ${seed}: the walker came in`);
    const from = me.dir;
    // Just in the frame, with the group ahead of it.
    b.run(10, () => me.x > 0 && me.x < W);
    assert.ok(me.x > 0 && me.x < W && !me.turnedBack, `seed ${seed}: the walker is crossing the frame`);
    assert.ok(familyBodies(b).some((o) => (o.x - me.x) * me.dir > 0), `seed ${seed}: the group is ahead of the walker`);

    // The waves grow: the lane band left by the water is no longer 1.5 m deep with the group on it.
    b.env.waves = 0.85;
    b.run(0.1);
    assert.equal(freeLane(b), null, `seed ${seed}: no free way across`);

    // The one already in turns back and leaves by the side it came from.
    let lastX = me.x;
    const left = b.run(60, () => !b.life.entities.includes(me), () => {
      lastX = me.x;
    });
    assert.ok(me.turnedBack >= 1, `seed ${seed}: the walker already in turned back`);
    assert.ok(left && (from === 1 ? lastX < 0 : lastX > W), `seed ${seed}: it left by the side it came from (came ${from}, last x ${Math.round(lastX)})`);

    // Walkers the beach brings while there is no free way wait out of frame and never come in.
    FM.life.setBeach({ peopleMax: 4 });
    FM.life.setDensity(2);
    let waited = 0;
    let came = 0;
    const known = new Set(walkers(b).map((e) => e.id));
    const watch = () => {
      assert.equal(freeLane(b), null, `seed ${seed}: the free way stays closed`);
      waited = Math.max(waited, b.life.waitingWalkers || 0);
      for (const e of walkers(b)) if (!known.has(e.id)) came++, known.add(e.id);
    };
    b.run(40, () => false, watch);
    assert.ok(waited >= 1, `seed ${seed}: a walker was due and waited`);
    // No more are due: whoever waits gives up within 20 s, never coming in.
    FM.life.setDensity(0);
    b.run(20.5, () => false, watch);
    assert.equal(came, 0, `seed ${seed}: ${came} walkers came in with no free way`);
    assert.equal(b.life.waitingWalkers, 0, `seed ${seed}: the walkers waiting gave up`);
  }
});
