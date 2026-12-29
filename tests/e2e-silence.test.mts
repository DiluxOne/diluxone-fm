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

// A held-back start (#551): the test itself releases the Transport after it has seen silence, so the order of what it
// observed proves the late start, never a time counted from a moment the machine's load moves.
const late: { lateStartProblem?: (samples: Sample[], releasedAtMs: number, opts?: { thresholdDb?: number; windowMs?: number; deadlineMs?: number }) => string | null } =
  helper as never;
const lateProblem = (samples: Sample[], releasedAtMs: number) => {
  assert.equal(typeof late.lateStartProblem, "function", "e2e/helpers/silence.mts exports lateStartProblem");
  return late.lateStartProblem!(samples, releasedAtMs);
};

// Readings every `step` ms: silent and not started from `from` for one batch of 10, the release right after it, then
// `gap` ms not started yet, a quiet start, and sound.
function heldTimeline(from: number, step = 100, gap = 300) {
  const samples: Sample[] = [];
  let t = from;
  for (let i = 0; i < 10; i++, t += step) samples.push({ atMs: t, db: -Infinity, started: false });
  const releasedAtMs = t - step / 2;
  for (const end = t + gap; t < end; t += step) samples.push({ atMs: t, db: -Infinity, started: false });
  for (let i = 0; i < 5; i++, t += step) samples.push({ atMs: t, db: -90, started: true });
  for (let i = 0; i < 3; i++, t += step) samples.push({ atMs: t, db: -35, started: true });
  return { samples, releasedAtMs };
}

test("a held-back start that is silent before the release and sounds after it has no problem, whatever the time to ■ Detener (C1)", () => {
  for (const offset of [0, 500, 1_000, 2_000, 4_000, 7_000, 10_000]) {
    const { samples, releasedAtMs } = heldTimeline(offset);
    assert.equal(lateProblem(samples, releasedAtMs), null, `first reading ${offset} ms after ■ Detener`);
  }
});

test("a held-back start that starts at the first reading after the release has no problem (C1)", () => {
  const { samples, releasedAtMs } = heldTimeline(0, 100, 0);
  assert.equal(lateProblem(samples, releasedAtMs), null);
});

test("a held-back start that stays silent after the release has a problem naming its level (C2)", () => {
  const { samples, releasedAtMs } = heldTimeline(0);
  const quiet = samples.map((s) => (s.started ? { ...s, db: -90 } : s));
  let t = quiet[quiet.length - 1].atMs + 100;
  for (const end = t + 8_000; t < end; t += 100) quiet.push({ atMs: t, db: -90, started: true });
  assert.match(lateProblem(quiet, releasedAtMs) ?? "", /silent after the release.*-90 dB/);
});

test("a page that gave up on a held-back start, its audio stopped before any sound, has a problem (C2)", () => {
  const { samples, releasedAtMs } = heldTimeline(0);
  const gaveUp = samples.filter((s) => s.db <= -70);
  let t = gaveUp[gaveUp.length - 1].atMs + 100;
  for (const end = t + 20_000; t < end; t += 100) gaveUp.push({ atMs: t, db: -Infinity, started: false });
  assert.match(lateProblem(gaveUp, releasedAtMs) ?? "", /gave up/);
});

test("readings that end before the verdict have a problem (C2)", () => {
  const { samples, releasedAtMs } = heldTimeline(0);
  assert.match(lateProblem(samples.filter((s) => s.db <= -70), releasedAtMs) ?? "", /ended before the verdict/);
});

test("a start that was not held, started or loud before the release, has a problem (C2)", () => {
  const { samples, releasedAtMs } = heldTimeline(0);
  const started = samples.map((s, i) => (i === 3 ? { ...s, started: true } : s));
  assert.match(lateProblem(started, releasedAtMs) ?? "", /had started at 300 ms, before the release/);
  const loud = samples.map((s, i) => (i === 4 ? { ...s, db: -20 } : s));
  assert.match(lateProblem(loud, releasedAtMs) ?? "", /sounded \(-20 dB\) at 400 ms, before the release/);
});

test("no reading before the release, or no start after it, has a problem (C2)", () => {
  const { samples, releasedAtMs } = heldTimeline(0);
  assert.match(lateProblem(samples, -1) ?? "", /no reading before the release/);
  assert.match(lateProblem(samples, NaN) ?? "", /no release time/);
  const never = samples.map((s) => ({ ...s, started: false, db: -Infinity }));
  assert.match(lateProblem(never, releasedAtMs) ?? "", /never started after the release/);
});

test("10 held-back timelines with readings 4× wider and ■ Detener reached late all have no problem (C3)", () => {
  for (let run = 0; run < 10; run++) {
    const { samples, releasedAtMs } = heldTimeline(6_000 + run * 400, 400, 400 * (run % 4));
    assert.equal(lateProblem(samples, releasedAtMs), null, `run ${run + 1}`);
  }
});
