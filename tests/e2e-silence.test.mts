// The silence rule of the Sala de escucha end-to-end test (#510): a demo is judged by a series of meter readings over
// time, from the moment its audio started, so a slow start on a busy runner is "waiting", never "silent", while a
// demo that really stays quiet, or whose audio never starts, is "silent" with its level in the reason.
import test from "node:test";
import assert from "node:assert/strict";

type Sample = { atMs: number; db: number; started: boolean };
type Verdict = { state: "sounding" | "waiting" | "silent"; maxDb: number; startedAtMs: number | null; listenedMs: number; reason: string };
const helper: { soundVerdict?: (samples: Sample[], opts?: { thresholdDb?: number; windowMs?: number; deadlineMs?: number }) => Verdict } =
  await import("../e2e/helpers/silence.mts").catch(() => ({}));

const verdict = (samples: Sample[]) => {
  assert.equal(typeof helper.soundVerdict, "function", "e2e/helpers/silence.mts exports soundVerdict");
  return helper.soundVerdict!(samples);
};

// Readings every 100 ms from `from` to `to` (exclusive).
function series(from: number, to: number, db: number, started: boolean): Sample[] {
  const out: Sample[] = [];
  for (let t = from; t < to; t += 100) out.push({ atMs: t, db, started });
  return out;
}

test("a late start is waiting until the sound and sounding after it, never silent (C1)", () => {
  const before = series(0, 4_000, -Infinity, false);
  const quietStart = series(4_000, 5_000, -Infinity, true);
  const sound = series(5_000, 5_500, -40, true);
  for (let i = 1; i <= before.length + quietStart.length; i++) {
    assert.equal(verdict([...before, ...quietStart].slice(0, i)).state, "waiting", `after ${i} readings`);
  }
  const v = verdict([...before, ...quietStart, ...sound]);
  assert.equal(v.state, "sounding");
  assert.equal(v.startedAtMs, 4_000);
  assert.equal(v.maxDb, -40);
});

test("started but quiet for 3 s, then loud, is sounding (C1)", () => {
  const quiet = series(0, 3_000, -90, true);
  assert.equal(verdict(quiet).state, "waiting");
  assert.equal(verdict([...quiet, ...series(3_000, 3_200, -30, true)]).state, "sounding");
});

test("readings before the start never count against the demo, nor for it (C1)", () => {
  const v = verdict(series(0, 10_000, -90, false));
  assert.equal(v.state, "waiting");
  assert.equal(v.startedAtMs, null);
});

test("started and silent through the whole window is silent, with the loudest level in the reason (C2)", () => {
  const samples = series(0, 8_100, -90, true);
  samples[3].db = -Infinity;
  samples[10].db = -85.5;
  const v = verdict(samples);
  assert.equal(v.state, "silent");
  assert.equal(v.maxDb, -85.5);
  assert.ok(v.listenedMs >= 8_000);
  assert.match(v.reason, /-85\.5 dB/);
  assert.equal(verdict(series(0, 8_100, -Infinity, true)).state, "silent");
  assert.match(verdict(series(0, 8_100, -Infinity, true)).reason, /-Infinity dB/);
});

test("audio that never starts by the deadline is silent and says so (C2)", () => {
  const v = verdict(series(0, 20_100, -Infinity, false));
  assert.equal(v.state, "silent");
  assert.equal(v.startedAtMs, null);
  assert.match(v.reason, /never started/);
});

test("a start late in the deadline still gets its whole window", () => {
  const samples = [...series(0, 18_000, -Infinity, false), ...series(18_000, 24_000, -Infinity, true)];
  assert.equal(verdict(samples).state, "waiting");
  assert.equal(verdict([...samples, ...series(24_000, 24_100, -50, true)]).state, "sounding");
});

test("a reading with no number is no sound and never stops the listening", () => {
  const samples = series(0, 8_100, NaN, true);
  assert.equal(verdict(samples.slice(0, 10)).state, "waiting");
  assert.equal(verdict(samples).state, "silent");
});
