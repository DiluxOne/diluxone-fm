// How much the brain spends: tokens, API-equivalent cost and latency from every claude -p result, added up
// per Argentina day in a small file (FM_DATA_DIR/stats/YYYY-MM-DD.json). Only counts are kept, never the chat.
import fs from "node:fs";
import path from "node:path";

export type Usage = { inputTokens: number; cacheCreationTokens: number; cacheReadTokens: number; outputTokens: number; costUsd: number };

export type DayStats = {
  date: string;
  rounds: number; // rounds that ran (brain called or not)
  brainCalls: number;
  brainErrors: number;
  skippedOff: number; // rounds with requests while Claude was off
  skippedCap: number;
  messages: number;
  greetings: number;
  filtered: number;
  shownOnScreen: number;
  inputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  costUsd: number;
  brainMs: number;
};

// What the round runner reports, as far as the meter cares.
export type UsageReport = {
  at: number;
  round?: number;
  skipped?: string;
  accepted: unknown[];
  dropped: unknown[];
  greetings: unknown[];
  shown?: unknown[];
  errors?: string[];
  brainMs?: number;
  usage?: Usage;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function usageFrom(out: any): Usage | null {
  const u = out?.usage;
  if (!u || typeof u !== "object") return null;
  return {
    inputTokens: num(u.input_tokens),
    cacheCreationTokens: num(u.cache_creation_input_tokens),
    cacheReadTokens: num(u.cache_read_input_tokens),
    outputTokens: num(u.output_tokens),
    costUsd: num(out.total_cost_usd),
  };
}

// Argentina is UTC−3, no daylight saving.
export const argentinaDate = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

function emptyDay(date: string): DayStats {
  return {
    date, rounds: 0, brainCalls: 0, brainErrors: 0, skippedOff: 0, skippedCap: 0, messages: 0, greetings: 0, filtered: 0,
    shownOnScreen: 0, inputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, outputTokens: 0, costUsd: 0, brainMs: 0,
  };
}

export class UsageLog {
  #dir: string | undefined;
  #now: () => number;
  #days = new Map<string, DayStats>();

  constructor(options: { dir?: string; now?: () => number } = {}) {
    this.#dir = options.dir;
    this.#now = options.now || Date.now;
  }

  record(report: UsageReport): DayStats {
    const day = this.day(argentinaDate(report.at));
    day.messages += report.accepted.length + report.dropped.length + report.greetings.length;
    day.greetings += report.greetings.length;
    day.filtered += report.dropped.length;
    day.shownOnScreen += report.shown?.length ?? 0;
    if (report.skipped === "brain-off") day.skippedOff++;
    if (report.skipped === "hourly-cap") day.skippedCap++;
    if (report.round !== undefined && !report.skipped) {
      day.rounds++;
      day.brainCalls++;
      if (report.errors?.length) day.brainErrors++;
      day.brainMs += num(report.brainMs);
    }
    if (report.usage) {
      day.inputTokens += report.usage.inputTokens;
      day.cacheCreationTokens += report.usage.cacheCreationTokens;
      day.cacheReadTokens += report.usage.cacheReadTokens;
      day.outputTokens += report.usage.outputTokens;
      day.costUsd = Math.round((day.costUsd + report.usage.costUsd) * 1e6) / 1e6;
    }
    this.#save(day);
    return { ...day };
  }

  // The live record for a date (read from its file the first time).
  day(date: string): DayStats {
    let day = this.#days.get(date);
    if (!day) {
      day = emptyDay(date);
      const file = this.#file(date);
      if (file && fs.existsSync(file)) {
        try {
          day = { ...day, ...JSON.parse(fs.readFileSync(file, "utf8")), date };
        } catch {
          // A broken file starts the day over rather than stopping the radio.
        }
      }
      this.#days.set(date, day);
    }
    return day;
  }

  today(): DayStats {
    return { ...this.day(argentinaDate(this.#now())) };
  }

  lastDays(n: number): DayStats[] {
    const out: DayStats[] = [];
    for (let i = 0; i < n; i++) out.push({ ...this.day(argentinaDate(this.#now() - i * 86_400_000)) });
    return out;
  }

  #file(date: string): string | null {
    return this.#dir ? path.join(this.#dir, `${date}.json`) : null;
  }

  #save(day: DayStats): void {
    const file = this.#file(day.date);
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(day, null, 2)}\n`);
    fs.renameSync(`${file}.tmp`, file);
  }
}
