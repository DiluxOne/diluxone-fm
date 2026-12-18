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
