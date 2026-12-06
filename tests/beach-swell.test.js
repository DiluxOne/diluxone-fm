// The swell's clock (scene/beach.js): a change in the waves never races the shore break, the foam or Estelita's
// foam-chasing through many cycles at once; the phase grows by speed × the frame's step and the speed eases.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");

const FRAME = 1000 / 30;
const UPTIME = 2 * 3600 * 1000; // two hours on air, where a phase from total time races the most
const VALUES = [0, 0.2, 0.5, 0.8, 1];
const hzOf = (waves) => 1 / (9 - 3.5 * waves);
const FULL_RANGE = hzOf(1) - hzOf(0);

const freshBeach = () => loadBrowser(["space.js", "beach.js"]).FM.beach;

// Drives one frame the way the scene does (shoreline, receding and breaker at the same t) and records the
// moments a break starts (the breaker rising from zero) and Estelita's foam-chase turns (receding flips).
function observer(beach) {
  const seen = { breaks: [], flips: [], hz: [] };
  let lastBreak = null;
  let lastReceding = null;
  seen.frame = (t, waves) => {
    beach.shoreline(t, waves, 300);
    const r = beach.receding(t, waves);
    const b = beach.breaker(t, waves);
    if (lastBreak !== null && lastBreak <= 0 && b > 0) seen.breaks.push(t);
    if (lastReceding !== null && r !== lastReceding) seen.flips.push(t);
    lastBreak = b;
    lastReceding = r;
    if (typeof beach.swell === "function") seen.hz.push([t, beach.swell().hz]);
  };
  return seen;
}

const minGap = (times) => times.slice(1).reduce((m, t, i) => Math.min(m, t - times[i]), Infinity);

test("C1: a pass changing the waves never breaks more than once every 2 s and the speed eases over at least 3 s", () => {
  for (const from of VALUES) {
    for (const to of VALUES) {
      if (from === to) continue;
      for (const eased of [false, true]) {
        const label = `${from} → ${to} ${eased ? "eased" : "raw"}`;
        const beach = freshBeach();
        const seen = observer(beach);
        let t = UPTIME;
        let waves = from;
        // Settle at the old value, then change it at `change` and watch for 30 s.
        for (const end = t + 20_000; t < end; t += FRAME) seen.frame(t, waves);
        const change = t;
        seen.breaks.length = 0;
        seen.flips.length = 0;
        seen.hz.length = 0;
        for (const end = t + 30_000; t < end; t += FRAME) {
          waves = eased ? waves + (to - waves) * (1 - Math.exp(-FRAME / 1000 / 1.6)) : to;
          seen.frame(t, waves);
        }
        assert.ok(minGap(seen.breaks) >= 2000, `${label}: breaks ${minGap(seen.breaks)} ms apart`);
        assert.ok(minGap(seen.flips) >= 2000, `${label}: foam-chase turns ${minGap(seen.flips)} ms apart`);

        assert.equal(typeof beach.swell, "function", "beach.swell() reads the swell's speed");
        const target = hzOf(to);
        const near = ([, hz]) => Math.abs(hz - target) <= Math.abs(target) * 0.01;
        const at = (ms) => seen.hz.find(([time]) => time >= change + ms);
        assert.ok(!near(at(3000)), `${label}: the speed is already there at 3 s`);
        assert.ok(near(at(20_000)), `${label}: the speed is not there by 20 s`);
        for (let i = 1; i < seen.hz.length; i++) {
          const step = Math.abs(seen.hz[i][1] - seen.hz[i - 1][1]);
          assert.ok(step <= FULL_RANGE * 0.02, `${label}: the speed jumped ${step} in one frame`);
        }
      }
    }
  }
});

// A small seeded generator, so the hour of random wave changes is the same on every run.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("C2: an hour with random wave changes every 5 minutes never breaks faster than the highest waves", () => {
  const rnd = seeded(397);
  const beach = freshBeach();
  const seen = observer(beach);
  const fastest = (1000 / hzOf(1)) - FRAME; // one break every 5.5 s at waves = 1, less one frame of sampling
  let target = rnd();
  let waves = target;
  let t = 0;
  for (const end = 3600 * 1000; t < end; t += FRAME) {
    if (Math.floor(t / 300_000) !== Math.floor((t - FRAME) / 300_000)) target = rnd();
    waves += (target - waves) * (1 - Math.exp(-FRAME / 1000 / 1.6));
    seen.frame(t, waves);
  }
  assert.ok(seen.breaks.length > 3600 / 9 - 10, `only ${seen.breaks.length} breaks in an hour`);
  const perSecond = new Map();
  for (const time of seen.breaks) perSecond.set(Math.floor(time / 1000), (perSecond.get(Math.floor(time / 1000)) || 0) + 1);
  assert.ok(Math.max(...perSecond.values()) <= 1, `${Math.max(...perSecond.values())} breaks in one second`);
  assert.ok(minGap(seen.breaks) >= fastest, `breaks ${minGap(seen.breaks)} ms apart, faster than the highest waves`);
});
