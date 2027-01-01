// The "bows, ball and wrestle" session of Estelita and a friend (#646) for a seed of the scene's random, and what it must
// keep. Its 60 seeds are shared by `tests/repro/issue-646.test.mts` and `-2` (#695), so they run at the same time.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { load, seeded, fakeContext } = require("./scene-sandbox.js");

const FRAME = 1000 / 30;
const SEEDS = 60;
const SHARES = 2;

// The seeds of one of the files: 1 to 30, or 31 to 60.
export const seedsOf = (share: number): number[] => Array.from({ length: SEEDS / SHARES }, (_, i) => (share - 1) * (SEEDS / SHARES) + i + 1);

// The "bows, ball, wrestle" session of tests/friends.test.js (seed 21), with the scene's own random seeded too.
function session(sceneSeed: number) {
  const FM = load(["estelita.js", "human.js", "life.js"], { random: seeded(sceneSeed) });
  const life = FM.life.create({ random: seeded(21) });
  const dog = FM.estelita.create({ random: seeded(22) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  const ctx = fakeContext();
  FM.life.trigger("friend", { friend: { temperament: "hyper", plan: ["bows", "ball", "wrestle"] } });
  const U = FM.estelita.UNIT_M;
  let rearNose = 0;
  let longestRear = 0;
  let episode = 0;
  let frames = 0;
  let closest = Infinity;
  for (let i = 0; i < 30 * 600; i++) {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    if (i % 2 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      dog.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
    const fd = life.entities.find((e: any) => e.kind === "dog" && e.friendSession && !e.leashed);
    if (!fd) continue;
    frames++;
    const me = dog.info();
    const s = (y: number) => FM.estelita.scaleAt(y);
    const back = 0.56 * FM.space.SIZE.estelitaWithers;
    const rear = FM.space.toGround(me.x - Math.cos(me.heading) * (back / U) * s(me.y), me.y - Math.sin(me.heading) * (back / U) * FM.estelita.K * s(me.y));
    const nose = FM.space.toGround(fd.x + Math.cos(fd.heading) * (0.4 / U) * s(fd.y), fd.y + Math.sin(fd.heading) * (0.4 / U) * FM.estelita.K * s(fd.y));
    const same = Math.cos(fd.heading - me.heading) > 0.5;
    if (same && Math.hypot(rear.X - nose.X, rear.Z - nose.Z) < 0.3) {
      rearNose += 1 / 30;
      episode += 1 / 30;
      longestRear = Math.max(longestRear, episode);
    } else episode = 0;
    const a = FM.space.toGround(me.x, me.y);
    const b = FM.space.toGround(fd.x, fd.y);
    closest = Math.min(closest, Math.hypot(a.X - b.X, a.Z - b.Z));
  }
  return { rearNose, longestRear, frames, closest };
}

// What the sessions of these seeds do wrong: a nose at her rear beyond a hello, or the two dogs on top of each other.
export function unfriendly(seeds: number[]): string[] {
  const bad: string[] = [];
  for (const seed of seeds) {
    const r = session(seed);
    if (!(r.longestRear < 1 && r.rearNose < 0.01 * (r.frames / 30) && r.closest > 0.55)) {
      bad.push(`seed ${seed}: longest ${r.longestRear.toFixed(1)} s, total ${r.rearNose.toFixed(1)} s of ${(r.frames / 30).toFixed(0)} s, closest ${r.closest.toFixed(2)} m`);
    }
  }
  return bad;
}
