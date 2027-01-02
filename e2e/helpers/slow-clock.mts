// Whether the page's audio clock keeps up with real time, from the clockRatio its music_state reports carry (a
// 10-second window, scene/music-timing.js behindMeter), pure so tests/e2e-slow-clock.test.mts can check it. The music
// spec's limits are wall-clock (e2e/music.spec.ts, #462): on a machine whose clock stays under CLOCK_RATIO_MIN they
// would measure the machine, so the spec skips itself with the reason in the report.
export const CLOCK_RATIO_MIN = 0.9;
// How long the spec waits for the clock to keep up before it gives up: 12 reports, longer than one busy spec's burst.
export const CLOCK_WAIT_MS = 60_000;

export type ClockReport = { clockRatio?: number };

const ratios = (reports: ClockReport[]) => reports.map((r) => r.clockRatio).filter((r): r is number => typeof r === "number");

// The latest reading is at or over the minimum.
export function keepsUp(reports: ClockReport[]): boolean {
  const last = ratios(reports).at(-1);
  return last !== undefined && last >= CLOCK_RATIO_MIN;
}

// Why the spec skips: every reading stayed under the minimum. Null when one did not, or when there is none (a context
// that never ran is the radio's failure, for the tests to show).
export function slowClockReason(reports: ClockReport[]): string | null {
  const read = ratios(reports);
  if (!read.length || read.some((r) => r >= CLOCK_RATIO_MIN)) return null;
  return `the machine is too slow to measure the music: the page's audio clock ran at ${Math.max(...read)} of real time at most, under ${CLOCK_RATIO_MIN}, over ${read.length} readings`;
}
