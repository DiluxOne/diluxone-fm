// The frame-rate rule of the beach-burst end-to-end test (#410), pure so tests/e2e-frame-budget.test.mts can check it.
// It judges the scene's requestAnimationFrame deltas (ms between frames) by the time the main thread was blocked,
// not by the average frame rate: a loaded shared runner draws fewer frames but keeps drawing, while a handler that
// blocks the main thread leaves long gaps. A gap is a delta of GAP_MS or more; the time it lost is what it took beyond
// one FRAME_MS frame. The burst fails with more than MAX_GAPS gaps or more than MAX_LOST_MS lost to them.
export const FRAME_MS = 33;
export const GAP_MS = 250;
export const MAX_GAPS = 3;
export const MAX_LOST_MS = 1_500;

export type FrameVerdict = { ok: boolean; frames: number; gaps: number; lostMs: number; longestMs: number; reason: string };

export function frameVerdict(deltas: number[]): FrameVerdict {
  const valid = deltas.filter((d) => Number.isFinite(d) && d >= 0);
  const long = valid.filter((d) => d >= GAP_MS);
  const lostMs = Math.round(long.reduce((sum, d) => sum + (d - FRAME_MS), 0));
  const longestMs = Math.round(valid.reduce((max, d) => Math.max(max, d), 0));
  const totalMs = valid.reduce((sum, d) => sum + d, 0);
  const fps = totalMs > 0 ? Math.round((valid.length * 1000 * 10) / totalMs) / 10 : 0;
  const ok = valid.length > 0 && long.length <= MAX_GAPS && lostMs <= MAX_LOST_MS;
  const figures = `${valid.length} frames (${fps} fps), ${long.length} gaps of ${GAP_MS} ms or more (at most ${MAX_GAPS}), ${lostMs} ms lost to them (at most ${MAX_LOST_MS}), longest ${longestMs} ms`;
  return { ok, frames: valid.length, gaps: long.length, lostMs, longestMs, reason: `${ok ? "the scene kept up" : "the main thread was blocked"}: ${figures}` };
}
