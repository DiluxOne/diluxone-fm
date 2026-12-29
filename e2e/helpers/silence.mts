// The silence rule of the Sala de escucha end-to-end test (#510), pure so tests/e2e-silence.test.mts can check it.
// A demo is judged from a series of readings over time, not one early sample: each reading is the time since the
// button said "■ Detener", the meter's loudest level in dBFS, and whether the audio has started (the Tone context
// running, the Transport started and its clock past 0). Readings before the start never count against the demo, so a
// slow start on a busy runner is "waiting". After the start it listens for WINDOW_MS, long enough for the first bars:
// any reading above THRESHOLD_DB is "sounding"; a whole window at or under it is "silent", and so is audio that never
// started by DEADLINE_MS.
export const THRESHOLD_DB = -70;
export const WINDOW_MS = 8_000;
export const DEADLINE_MS = 20_000;

export type SoundSample = { atMs: number; db: number; started: boolean };
export type SoundState = "sounding" | "waiting" | "silent";
export type SoundVerdict = { state: SoundState; maxDb: number; startedAtMs: number | null; listenedMs: number; reason: string };
export type SoundOptions = { thresholdDb?: number; windowMs?: number; deadlineMs?: number };

const dB = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 10) / 10} dB` : `${v} dB`);

export function soundVerdict(samples: SoundSample[], opts: SoundOptions = {}): SoundVerdict {
  const thresholdDb = opts.thresholdDb ?? THRESHOLD_DB;
  const windowMs = opts.windowMs ?? WINDOW_MS;
  const deadlineMs = opts.deadlineMs ?? DEADLINE_MS;
  // A reading with no number is no sound, never a reason to stop listening.
  const valid = samples.filter((s) => Number.isFinite(s.atMs)).map((s) => (Number.isNaN(s.db) ? { ...s, db: -Infinity } : s));
  const lastAt = valid.reduce((max, s) => Math.max(max, s.atMs), 0);
  const first = valid.find((s) => s.started);
  const after = first ? valid.filter((s) => s.started && s.atMs >= first.atMs) : [];
  const maxDb = after.reduce((max, s) => Math.max(max, s.db), -Infinity);
  const startedAtMs = first ? first.atMs : null;
  const listenedMs = first ? lastAt - first.atMs : 0;
  const result = (state: SoundState, reason: string): SoundVerdict => ({ state, maxDb, startedAtMs, listenedMs, reason });

  if (!first) {
    if (lastAt >= deadlineMs) return result("silent", `the audio never started in ${lastAt} ms (deadline ${deadlineMs} ms), ${valid.length} readings`);
    return result("waiting", `the audio has not started yet after ${lastAt} ms`);
  }
  const figures = `loudest ${dB(maxDb)} (threshold ${dB(thresholdDb)}) over ${listenedMs} ms after the audio started at ${startedAtMs} ms`;
  if (maxDb > thresholdDb) return result("sounding", `sounding: ${figures}`);
  if (listenedMs >= windowMs) return result("silent", `${figures} (window ${windowMs} ms)`);
  return result("waiting", `still listening: ${figures}`);
}

// A held-back start (#551): the test holds the Transport's start until it releases it itself, after it has seen
// silence. The readings prove the late start by their order alone, never by a time counted from a moment the machine's
// load moves: at least one reading before the release, every one of them not started and at or under the threshold;
// a start after the release; the readings judged "sounding". The page giving up (its audio stopped before any sound)
// or readings that end before the verdict are a problem too. Returns null or the reason.
export function lateStartProblem(samples: SoundSample[], releasedAtMs: number, opts: SoundOptions = {}): string | null {
  const thresholdDb = opts.thresholdDb ?? THRESHOLD_DB;
  const valid = samples.filter((s) => Number.isFinite(s.atMs)).map((s) => (Number.isNaN(s.db) ? { ...s, db: -Infinity } : s));
  if (!Number.isFinite(releasedAtMs)) return `no release time (${releasedAtMs})`;
  const before = valid.filter((s) => s.atMs < releasedAtMs);
  const after = valid.filter((s) => s.atMs >= releasedAtMs);
  if (!before.length) return `no reading before the release at ${releasedAtMs} ms, so nothing showed the start was held`;
  const early = before.find((s) => s.started);
  if (early) return `the audio had started at ${early.atMs} ms, before the release at ${releasedAtMs} ms`;
  const loud = before.find((s) => s.db > thresholdDb);
  if (loud) return `the page sounded (${dB(loud.db)}) at ${loud.atMs} ms, before the release at ${releasedAtMs} ms`;
  const first = after.findIndex((s) => s.started);
  if (first < 0) return `the audio never started after the release at ${releasedAtMs} ms (${after.length} readings after it)`;
  const firstLoud = after.findIndex((s) => s.started && s.db > thresholdDb);
  const stop = after.findIndex((s, i) => i > first && !s.started);
  if (stop >= 0 && (firstLoud < 0 || stop < firstLoud)) {
    return `the audio stopped at ${after[stop].atMs} ms before it sounded, after it started at ${after[first].atMs} ms: the page gave up`;
  }
  const verdict = soundVerdict(valid, opts);
  if (verdict.state === "waiting") return `the readings ended before the verdict: ${verdict.reason}`;
  if (verdict.state !== "sounding") return `silent after the release at ${releasedAtMs} ms: ${verdict.reason}`;
  return null;
}
