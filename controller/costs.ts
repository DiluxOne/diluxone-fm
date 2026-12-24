// What the radio costs: Claude per call (rounds and the composer apart, either engine), recomputed from tokens with
// controller/pricing.ts when the model has a price for the call's date (the recorded cost otherwise: the API price,
// or Claude Code's API-equivalent), and infra (the month's entered figures, or hours on air × rates on a day on air, nothing on a day off air). Billable is
// what the API key pays; on the subscription (development only) nothing is billed and the API-equivalent is kept
// for comparison. Budgets watch the billable Claude cost.
import { dayStart, DAY_MS, parseRange } from "./dates.ts";
import type { Billing, Engine } from "./engine-settings.ts";
import { costUsd, priceFor } from "./pricing.ts";
import type { Settings } from "./settings.ts";
import type { Storage } from "./storage.ts";
import { argentinaDate } from "./usage.ts";

export type CallRow = {
  at: number;
  day: string;
  kind: "round" | "composer" | "naming"; // naming: the library's track names (#501)
  model: string;
  engine: Engine;
  billing: Billing;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costUsd: number; // as recorded: the API price, or Claude Code's API-equivalent
  ok: boolean;
  usageLimit: boolean;
};

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const MIN_ELAPSED_DAYS = 1 / 24; // an hour into the month, so a projection never divides by almost nothing
// Under this many hours on air in the range, the cost per hour is no figure (null): a few minutes would divide the
// day's costs into a large, meaningless rate.
export const MIN_HOURS_FOR_RATE = 1;

export function callCost(c: Pick<CallRow, "at" | "model" | "inputTokens" | "outputTokens" | "cacheCreationTokens" | "cacheReadTokens" | "costUsd">): number {
  const price = priceFor(c.model, c.at);
  return round4(price ? costUsd(c, price) : c.costUsd);
}

const monthOf = (now: number) => argentinaDate(now).slice(0, 7);
const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const monthStart = (month: string) => dayStart(`${month}-01`);

// From what was spent so far this month (Argentina) to the whole month, at the same daily pace.
export function monthProjection(monthToDateUsd: number, now: number) {
  const month = monthOf(now);
  const daysInMonth = daysIn(month);
  const daysElapsed = Math.max(MIN_ELAPSED_DAYS, (now - monthStart(month)) / DAY_MS);
  return { month, daysInMonth, daysElapsed: round4(daysElapsed), projectedUsd: round4((monthToDateUsd / daysElapsed) * daysInMonth) };
}

export type CostsDay = {
  date: string;
  claude: {
    rounds_usd: number;
    composer_usd: number;
    equivalent_usd: number;
    limit_warnings: number;
    calls: { rounds: number; composer: number };
    tokens: { in: number; out: number; cache_read: number; cache_write: number };
  };
  infra_usd: number;
  infra_source: "entered" | "estimated";
  hours_on_air: number;
  total_usd: number;
};
export type CostsReport = {
  from: string;
  to: string;
  days: CostsDay[];
  month_to_date_usd: number;
  projected_month_usd: number;
  hours_on_air: number;
  min_hours_for_rate: number;
  cost_per_hour_usd: number | null; // the range's total over its hours on air; null under min_hours_for_rate
  budgets: { daily_usd: number; monthly_usd: number; stop_brain_at_budget: boolean };
  billing: Billing;
};

async function costDays(storage: Storage, settings: Settings, startMs: number, endMs: number): Promise<CostsDay[]> {
  const days = new Map<string, CostsDay>();
  const daily = storage.dailyStore();
  for (let t = startMs; t < endMs; t += DAY_MS) {
    const date = argentinaDate(t + 3_600_000);
    const month = date.slice(0, 7);
    const saved = (await daily.load(date)) as Record<string, number> | null;
    const hours = round4(((saved?.brainOnMinutes || 0) + (saved?.brainOffMinutes || 0)) / 60);
    const entered = settings.infra.monthly.find((m) => m.month === month);
    const r = settings.infra.rates;
    // Entered figures are the month's real bill, spread over every day; the estimate counts only a day on air
    // (a day off air, or before the radio was installed, costs nothing without real figures).
    const infra = entered
      ? (entered.vmUsd + entered.egressUsd + entered.diskIpUsd) / daysIn(month)
      : hours > 0
        ? hours * (r.vmPerHour + r.egressGbPerHour * r.egressPerGb) + r.diskIpPerMonth / daysIn(month)
        : 0;
    days.set(date, {
      date,
      claude: { rounds_usd: 0, composer_usd: 0, equivalent_usd: 0, limit_warnings: 0, calls: { rounds: 0, composer: 0 }, tokens: { in: 0, out: 0, cache_read: 0, cache_write: 0 } },
      infra_usd: round4(infra),
      infra_source: entered ? "entered" : "estimated",
      hours_on_air: hours,
      total_usd: 0,
    });
  }
  for (const c of await storage.calls({ startMs, endMs })) {
    const d = days.get(c.day);
    if (!d) continue;
    const cost = callCost(c);
    const billable = c.billing === "api" ? cost : 0;
    // A naming call (#501) is music spend, like the composer's; it composes no track, so it is not counted as one.
    if (c.kind === "composer" || c.kind === "naming") {
      d.claude.composer_usd = round4(d.claude.composer_usd + billable);
      if (c.kind === "composer") d.claude.calls.composer++;
    } else {
      d.claude.rounds_usd = round4(d.claude.rounds_usd + billable);
      d.claude.calls.rounds++;
    }
    d.claude.equivalent_usd = round4(d.claude.equivalent_usd + cost);
    d.claude.limit_warnings += c.usageLimit ? 1 : 0;
    d.claude.tokens.in += c.inputTokens;
    d.claude.tokens.out += c.outputTokens;
    d.claude.tokens.cache_read += c.cacheReadTokens;
    d.claude.tokens.cache_write += c.cacheCreationTokens;
  }
  for (const d of days.values()) d.total_usd = round4(d.claude.rounds_usd + d.claude.composer_usd + d.infra_usd);
  return [...days.values()];
}

export async function computeCosts(storage: Storage, settings: Settings, billing: Billing, q: { from?: string; to?: string; month?: string }, now: number): Promise<CostsReport> {
  const range = parseRange(q, now);
  const days = await costDays(storage, settings, range.startMs, range.endMs);
  const hours = round4(days.reduce((n, d) => n + d.hours_on_air, 0));
  const total = days.reduce((n, d) => n + d.total_usd, 0);

  // This month so far, and at the same pace to its end (entered infra figures are the month's real ones).
  const month = monthOf(now);
  const sofar = await costDays(storage, settings, monthStart(month), dayStart(argentinaDate(now)) + DAY_MS);
  const claudeSoFar = sofar.reduce((n, d) => n + d.claude.rounds_usd + d.claude.composer_usd, 0);
  const infraSoFar = sofar.reduce((n, d) => n + d.infra_usd, 0);
  const entered = settings.infra.monthly.find((m) => m.month === month);
  const projectedInfra = entered ? entered.vmUsd + entered.egressUsd + entered.diskIpUsd : monthProjection(infraSoFar, now).projectedUsd;

  return {
    from: range.from,
    to: range.to,
    days,
    month_to_date_usd: round4(claudeSoFar + infraSoFar),
    projected_month_usd: round4(monthProjection(claudeSoFar, now).projectedUsd + projectedInfra),
    hours_on_air: hours,
    min_hours_for_rate: MIN_HOURS_FOR_RATE,
    cost_per_hour_usd: hours >= MIN_HOURS_FOR_RATE ? round4(total / hours) : null,
    budgets: { daily_usd: settings.budget.dailyUsd, monthly_usd: settings.budget.monthlyUsd, stop_brain_at_budget: settings.budget.stopAtMonthly },
    billing,
  };
}

// After every call: alerts at 80% and 100% of the daily and monthly budgets (once per day or month), and, with the
// stop flag (on by default), Claude off until the next Argentina day once the daily budget is spent and until the
// next month once the monthly one is; when both are, the later wins (the autopilot keeps the radio going).
// Tight: past 80% of either budget, when rounds go back to the default interval (controller/pace.ts).
// A call whose write failed (a networked database, #594) is held in memory and counted from there until a retry
// writes it, so a lost row never lets the hard caps fail open.
// The same call: a held one and a row of the records, field by field (a call has no id before it is written).
function sameCall(a: Omit<CallRow, "day">, b: Omit<CallRow, "day">): boolean {
  return a.at === b.at && a.kind === b.kind && a.model === b.model && a.engine === b.engine && a.billing === b.billing && a.durationMs === b.durationMs
    && a.inputTokens === b.inputTokens && a.outputTokens === b.outputTokens && a.cacheReadTokens === b.cacheReadTokens
    && a.cacheCreationTokens === b.cacheCreationTokens && Math.abs(a.costUsd - b.costUsd) < 1e-9 && a.ok === b.ok && a.usageLimit === b.usageLimit;
}

export class BudgetWatch {
  #storage: Storage;
  #unwritten: Omit<CallRow, "day">[] = [];
  #retrying: Promise<void> | null = null;
  #lock: Promise<void> = Promise.resolve();

  constructor(storage: Storage) {
    this.#storage = storage;
  }

  // A call the records refused: it counts against the budget from memory.
  hold(call: Omit<CallRow, "day">): void {
    this.#unwritten.push(call);
  }

  get unwritten(): number {
    return this.#unwritten.length;
  }

  // Writes the held calls, oldest first; one that still fails stays held and the error is thrown. One retry at a time,
  // so a call is never written twice.
  retry(): Promise<void> {
    if (!this.#unwritten.length) return Promise.resolve();
    this.#retrying ??= this.#exclusive(async () => {
      while (this.#unwritten.length) {
        const call = this.#unwritten[0];
        // An insert that committed while its client saw an error (a timeout) is already in the records: never twice.
        const recorded = await this.#storage.calls({ startMs: call.at, endMs: call.at + 1 });
        if (!recorded.some((r) => sameCall(r, call))) await this.#storage.recordCall(call);
        this.#unwritten.shift();
      }
    }).finally(() => {
      this.#retrying = null;
    });
    return this.#retrying;
  }

  // The retry and the budget's reads never overlap: a read while a retry writes would find the call both in the
  // records and still held, and count it twice.
  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#lock.then(fn);
    this.#lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // The billable spend from startMs to now: the records' calls and the held ones.
  #billable(startMs: number, now: number): Promise<number> {
    return this.#exclusive(async () => {
      const recorded = await this.#storage.calls({ startMs, endMs: now + 1 });
      const held = this.#unwritten.filter((c) => c.at >= startMs && c.at <= now && !recorded.some((r) => sameCall(r, c)));
      return [...recorded, ...held].filter((c) => c.billing === "api").reduce((n, c) => n + callCost(c), 0);
    });
  }

  async check(settings: Settings, now: number): Promise<{ stopUntil: number | null; tight: boolean; events: string[] }> {
    const b = settings.budget;
    const events: string[] = [];
    const today = argentinaDate(now);
    const month = today.slice(0, 7);
    const billable = (startMs: number) => this.#billable(startMs, now);
    const once = async (type: string, period: { from: string; to: string }, details: Record<string, unknown>) => {
      if ((await this.#storage.security.page({ ...period, type, pageSize: 1 }, now)).total) return;
      await this.#storage.security.record({ at: now, type, details });
      events.push(type);
    };

    let tight = false;
    let stopUntil: number | null = null;
    if (b.dailyUsd > 0) {
      const spent = round4(await billable(dayStart(today)));
      tight ||= spent >= b.dailyUsd * 0.8;
      const day = { from: today, to: today };
      if (spent >= b.dailyUsd * 0.8) await once("budget_daily_80", day, { spentUsd: spent, budgetUsd: b.dailyUsd });
      if (spent >= b.dailyUsd) {
        await once("budget_daily_100", day, { spentUsd: spent, budgetUsd: b.dailyUsd });
        if (b.stopAtMonthly) {
          stopUntil = dayStart(today) + DAY_MS;
          await once("budget_daily_stop", day, { spentUsd: spent, budgetUsd: b.dailyUsd, until: stopUntil });
        }
      }
    }
    if (b.monthlyUsd > 0) {
      const spent = round4(await billable(monthStart(month)));
      tight ||= spent >= b.monthlyUsd * 0.8;
      const period = { from: `${month}-01`, to: today };
      if (spent >= b.monthlyUsd * 0.8) await once("budget_monthly_80", period, { spentUsd: spent, budgetUsd: b.monthlyUsd });
      if (spent >= b.monthlyUsd) {
        await once("budget_monthly_100", period, { spentUsd: spent, budgetUsd: b.monthlyUsd });
        if (b.stopAtMonthly) {
          stopUntil = monthStart(month) + daysIn(month) * DAY_MS; // never before the day's stop: the later wins
          await once("budget_stop", period, { spentUsd: spent, budgetUsd: b.monthlyUsd, until: stopUntil });
        }
      }
    }
    return { stopUntil, tight, events };
  }

  // What the API calls cost today and this month (Argentina time), the same sums the budget checks: for the public
  // feed's spend against the caps (controller/public-feed.ts).
  async spent(now: number): Promise<{ todayUsd: number; monthUsd: number }> {
    const today = argentinaDate(now);
    const sum = async (startMs: number) => round4(await this.#billable(startMs, now));
    return { todayUsd: await sum(dayStart(today)), monthUsd: await sum(monthStart(today.slice(0, 7))) };
  }
}
