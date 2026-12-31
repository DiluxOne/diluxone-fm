// When the records' seed (e2e/helpers/records.mts) puts its rows.
import { dayStart } from "../../controller/dates.ts";
import { argentinaDate } from "../../controller/usage.ts";

const MINUTE = 60_000;

// `count` moments of today in Argentina, the newest first: a minute apart, or closer in the first minutes after
// midnight, when a minute apart would leave some of them on yesterday and a spec that counts by day would read them there.
export function todayTimes(count: number, now: number): number[] {
  const step = Math.min(MINUTE, Math.floor((now - dayStart(argentinaDate(now))) / Math.max(1, count)));
  return Array.from({ length: count }, (_, i) => now - i * step);
}
