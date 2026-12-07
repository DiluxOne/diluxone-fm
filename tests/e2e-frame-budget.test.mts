// The frame-rate rule of the beach-burst end-to-end test (#410): it judges the scene's requestAnimationFrame deltas
// by the frames the main thread drops, not by the average frame rate, so a loaded shared runner passes and a burst
// handler that blocks the main thread fails.
import test from "node:test";
import assert from "node:assert/strict";

type Verdict = { ok: boolean; frames: number; gaps: number; lostMs: number; longestMs: number; reason: string };
const helper: { frameVerdict?: (deltas: number[]) => Verdict } = await import("../e2e/helpers/frame-budget.mts").catch(() => ({}));

// A seeded pseudo-random source, so each trace is the same on every run.
function random(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1_664_525 + 1_013_904_223) >>> 0) / 2 ** 32);
}

// 30 s of frames at an uneven 15–25 fps, with a hiccup of 100–200 ms every few seconds: a busy shared runner.
function loadedRunner(seed: number) {
  const rnd = random(seed);
  const deltas: number[] = [];
  let t = 0;
  let nextHiccup = 2_000;
  while (t < 30_000) {
    let d = 1000 / (15 + rnd() * 10);
    if (t >= nextHiccup) {
      d = 100 + rnd() * 100;
      nextHiccup = t + 2_000 + rnd() * 3_000;
    }
    deltas.push(d);
    t += d;
  }
  return deltas;
}

test("a loaded runner's trace (15–25 fps, a few 100–200 ms hiccups) passes (C1)", () => {
  assert.equal(typeof helper.frameVerdict, "function", "e2e/helpers/frame-budget.mts exports frameVerdict(deltas)");
  for (const seed of [1, 2, 3, 42, 410]) {
    const verdict = helper.frameVerdict!(loadedRunner(seed));
    assert.equal(verdict.ok, true, `seed ${seed}: ${verdict.reason}`);
    assert.equal(verdict.gaps, 0);
    assert.ok(verdict.frames > 400);
  }
  // A smooth 60 fps scene passes too, and a lone 300 ms stall (a GC, a tab switch) is tolerated.
  assert.equal(helper.frameVerdict!(Array(1800).fill(1000 / 60)).ok, true);
  const stall = helper.frameVerdict!([...Array(900).fill(1000 / 60), 300, ...Array(900).fill(1000 / 60)]);
  assert.equal(stall.ok, true, stall.reason);
  assert.equal(stall.gaps, 1);
  assert.equal(stall.longestMs, 300);
});
