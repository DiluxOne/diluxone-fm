// A clock the test moves by hand (#566): the controller's pass and block timers run on it, and it starts at a fixed
// hour, never the real one, so the autopilot's schedule plays the same music whenever the test runs.

// 2026-10-24 15:10 in Argentina (UTC-3): a cumbia hour of the 12:00 to 18:30 slot, which no test votes for.
export const TEST_START = Date.UTC(2026, 9, 24, 18, 10);

export function fakeClock(start: number) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setTimeout(r, 30));
    },
  };
}
