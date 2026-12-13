// #429: seen on air on 2026-12-13, Estelita asleep on the dune at the left and a walker with a small dog on the
// leash coming her way along her row: the walker stopped in front of her and turned back. Walkers, with or
// without a dog on the leash, go round her on a free lane, at a walk, and walk on the way they were going.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded } = require("./helpers/scene-sandbox.js");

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
