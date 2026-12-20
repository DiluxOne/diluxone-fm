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
