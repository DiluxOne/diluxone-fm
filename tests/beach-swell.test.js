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
