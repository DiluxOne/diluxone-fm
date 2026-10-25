// Dates and pages for the records: Argentina days (UTC−3, no daylight saving), ranges from the backoffice's
// filters, and page numbers.
import { argentinaDate } from "./usage.ts";

export type Range = { from: string; to: string; startMs: number; endMs: number };
export type Page<T> = { from: string; to: string; page: number; pageSize: number; total: number; items: T[] };
export type PageQuery = { from?: string; to?: string; month?: string; page?: number | string; pageSize?: number | string };

export const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const MAX_RANGE_DAYS = 732;
const PAGE_SIZE = 50;
const PAGE_SIZE_MAX = 500;
export const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

// Argentina is UTC−3, no daylight saving: a day starts at 03:00 UTC.
export const dayStart = (date: string) => Date.parse(`${date}T00:00:00-03:00`);
export const argentinaTime = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

// from/to are Argentina dates (YYYY-MM-DD, both included) or month=YYYY-MM; without them, the last 30 days.
export function parseRange(q: { from?: string; to?: string; month?: string }, now: number): Range {
  let from = q.from;
  let to = q.to;
  if (q.month !== undefined) {
    const m = MONTH.exec(q.month);
    if (!m) throw new RangeError("month: YYYY-MM");
    const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
    from = `${q.month}-01`;
    to = `${q.month}-${String(last).padStart(2, "0")}`;
  }
  const valid = (d: string) => DATE.test(d) && argentinaDate(dayStart(d) + 3_600_000) === d;
  to ??= argentinaDate(now);
  if (!valid(to)) throw new RangeError("to: an Argentina date, YYYY-MM-DD");
  from ??= argentinaDate(dayStart(to) - (DEFAULT_DAYS - 1) * DAY_MS + 3_600_000);
  if (!valid(from)) throw new RangeError("from: an Argentina date, YYYY-MM-DD");
  if (from > to) throw new RangeError("from: must not be after to");
  const startMs = dayStart(from);
  const endMs = dayStart(to) + DAY_MS;
  if ((endMs - startMs) / DAY_MS > MAX_RANGE_DAYS) throw new RangeError(`range: at most ${MAX_RANGE_DAYS} days`);
  return { from, to, startMs, endMs };
}

export function paging(q: PageQuery) {
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Math.floor(Number(q.pageSize) || PAGE_SIZE)));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

