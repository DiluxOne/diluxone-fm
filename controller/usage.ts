// The daily summary: what the radio did each Argentina day, in a small file (FM_DATA_DIR/stats/YYYY-MM-DD.json).
// Brain usage (tokens, API-equivalent cost, latency from every claude -p result) and the audience (rounds,
// messages and filters, distinct authors, top requests, minutes per genre and vibe, Claude on/off/autopilot,
// visits, what went on screen). Only counts and normalized request labels are kept: never message text, never
// authors' names. Distinct authors are counted in memory and only the count is written, so across a restart
// someone who writes again may be counted twice.
import fs from "node:fs";
import path from "node:path";
import { voterKey } from "./chat.ts";
import { ANNOUNCEMENT_KINDS, type AnnouncementCounts, type AnnouncementKind } from "./announcements.ts";

export type Usage = {
  inputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  costUsd: number; // the API price (api engine), or Claude Code's API-equivalent figure
  model?: string;
  engine?: "claude-code" | "api";
  normalizations?: number; // api engine: how many fields or lists were trimmed to the schema's limits
};

export const FILTER_REASONS = ["link", "manipulation", "repeat", "empty", "blocked", "harm", "abuse", "sexual", "screen", "overflow"] as const;

export type DayStats = {
  date: string;
  // rounds and the brain
  rounds: number; // rounds that called the brain
  brainCalls: number;
  brainErrors: number;
  skippedOff: number; // rounds with requests while Claude was off
  skippedCap: number;
  brainMs: number;
  // the audience
  messages: number;
  valid: number;
  greetings: number;
  filtered: number;
  filteredBy: Record<(typeof FILTER_REASONS)[number], number>;
  authors: number;
  requests: Record<string, number>; // normalized request label → votes (the top REQUESTS_KEPT)
  // on screen and visits
  greetingsShown: number;
  shownOnScreen: number; // kind messages and dedications picked by the brain
  visitsQueued: number;
  visitsDone: number;
  visitsDropped: number;
  // time
  genreMinutes: Record<string, number>;
  vibeMinutes: Record<string, number>;
  brainOnMinutes: number;
  brainOffMinutes: number;
  autopilotMinutes: number;
  autopilotEntries: number;
  // compositions (one per track; their tokens are in the totals below too)
  compositions: number;
  compositionsByClaude: number;
  compositionErrors: number;
  composerMs: number;
  repertoirePlays: number; // stored sheets replayed from the repertoire (#333): no composition, no cost
  // tokens
  inputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  costUsd: number;
  normalizations: number; // api engine answers trimmed to the schema's limits (see controller/normalize.ts), and dropped replies
  repliesDropped: number; // replies not posted: promotion, or a viewer quoted verbatim (the round stood)
  // The bot's vote announcements in the chat (#518), sent and skipped by kind: counts only, never their text.
  announcementsSent: Record<AnnouncementKind, number>;
  announcementsSkipped: Record<AnnouncementKind, number>;
};

// What the round runner reports, as far as the summary cares.
type Message = { author: string; channel?: string; text: string };
export type UsageReport = {
  at: number;
  replyDropped?: string;
  round?: number;
  skipped?: string;
  accepted: Message[];
  dropped: { message: Message; reason: string }[];
  greetings: Message[];
  overflow?: number; // messages pushed out of the round's full queue: a count, never their text or authors
  greetingsShown?: number;
  shown?: unknown[];
  decision?: { groups?: { request: string; votes: number }[] };
  interactions?: { name: string; author: string }[];
  errors?: string[];
  brainMs?: number;
  usage?: Usage;
  announcements?: AnnouncementCounts; // the pass log's and record's; the day counts each one as it goes (announcement())
};

// What plays and who decides, sampled once a minute by the controller.
export type MinuteSample = { at: number; genre: string; vibe: string; brainOn: boolean; status: string };

const REQUESTS_KEPT = 50;
const LABEL_MAX = 40;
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

// A request as the summary keeps it: lowercase words, without @handles or the names of the round's people.
export function requestLabel(request: string, names: string[]): string | null {
  let text = request.toLowerCase().replace(/@[\p{L}\p{N}_.-]+/gu, " ");
  for (const name of names) {
    const clean = name.toLowerCase().replace(/^@/, "").trim();
    if (clean.length > 1) text = text.split(clean).join(" ");
  }
  const label = text.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX).trim();
  return label || null;
}

// Argentina is UTC−3, no daylight saving.
export const argentinaDate = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

// A composer call's tokens and cost, into the day's totals.
function addUsage(day: DayStats, u: Usage): void {
  day.inputTokens += u.inputTokens;
  day.cacheCreationTokens += u.cacheCreationTokens;
  day.cacheReadTokens += u.cacheReadTokens;
  day.outputTokens += u.outputTokens;
  day.costUsd = Math.round((day.costUsd + u.costUsd) * 1e6) / 1e6;
  day.normalizations = (day.normalizations || 0) + (u.normalizations || 0);
}

export function emptyDay(date: string): DayStats {
  return {
    date, rounds: 0, brainCalls: 0, brainErrors: 0, skippedOff: 0, skippedCap: 0, brainMs: 0,
    messages: 0, valid: 0, greetings: 0, filtered: 0, filteredBy: { link: 0, manipulation: 0, repeat: 0, empty: 0, blocked: 0, harm: 0, abuse: 0, sexual: 0, screen: 0, overflow: 0 },
    authors: 0, requests: {},
    greetingsShown: 0, shownOnScreen: 0, visitsQueued: 0, visitsDone: 0, visitsDropped: 0,
    genreMinutes: {}, vibeMinutes: {}, brainOnMinutes: 0, brainOffMinutes: 0, autopilotMinutes: 0, autopilotEntries: 0,
    compositions: 0, compositionsByClaude: 0, compositionErrors: 0, composerMs: 0, repertoirePlays: 0,
    inputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, outputTokens: 0, costUsd: 0, normalizations: 0, repliesDropped: 0,
    announcementsSent: { opening: 0, reminder: 0, result: 0 }, announcementsSkipped: { opening: 0, reminder: 0, result: 0 },
  };
}

// Where the days are kept: the records' database in the radio (Storage.dailyStore(), controller/storage.ts), or one
// JSON file per day in a folder (tests and older data folders). The database's store is async: the log keeps the
// days in memory, reads the recent ones once (preload) and writes each change in order, never waiting on it.
export type DayStore = { load(date: string): DayStats | null | Promise<DayStats | null>; save(day: DayStats): void | Promise<void> };
export const PRELOAD_DAYS = 35;

export class UsageLog {
  #dir: string | undefined;
  #store: DayStore | undefined;
  #now: () => number;
  #days = new Map<string, DayStats>();
  #seen = new Map<string, Set<string>>(); // distinct authors per day, in memory only
  #writes: Promise<void> = Promise.resolve(); // the store's saves, one after the other

  constructor(options: { dir?: string; store?: DayStore; now?: () => number } = {}) {
    this.#dir = options.dir;
    this.#store = options.store;
    this.#now = options.now || Date.now;
  }

  record(report: UsageReport): DayStats {
    const day = this.day(argentinaDate(report.at));
    const overflow = Math.max(0, Math.round(num(report.overflow)));
    day.messages += report.accepted.length + report.dropped.length + report.greetings.length + overflow;
    day.valid += report.accepted.length;
    day.greetings += report.greetings.length;
    day.filtered += report.dropped.length + overflow;
    for (const d of report.dropped) if (d.reason in day.filteredBy) day.filteredBy[d.reason as keyof DayStats["filteredBy"]]++;
    day.filteredBy.overflow = (day.filteredBy.overflow || 0) + overflow;
    this.#countAuthors(day, [...report.accepted, ...report.dropped.map((d) => d.message), ...report.greetings]);
    day.greetingsShown += report.greetingsShown ?? 0;
    day.shownOnScreen += report.shown?.length ?? 0;
    if (report.skipped === "brain-off") day.skippedOff++;
    if (report.skipped === "hourly-cap" || report.capped) day.skippedCap++; // a capped pass runs, without Claude
    if (report.round !== undefined && !report.skipped) {
      day.rounds++;
      // A pass with nothing unread makes no call (controller/block.ts).
      if (report.brainMs !== undefined) {
        day.brainCalls++;
        if (report.errors?.length) day.brainErrors++;
        day.brainMs += num(report.brainMs);
      }
    }
    const names = [...(report.interactions || []).map((i) => i.name), ...report.accepted.map((m) => m.author)];
    for (const g of report.decision?.groups || []) {
      const label = requestLabel(g.request, names);
      if (label) day.requests[label] = (day.requests[label] || 0) + Math.max(0, Math.round(num(g.votes)));
    }
    day.requests = Object.fromEntries(Object.entries(day.requests).sort((a, b) => b[1] - a[1]).slice(0, REQUESTS_KEPT));
    if (report.usage) {
      day.inputTokens += report.usage.inputTokens;
      day.cacheCreationTokens += report.usage.cacheCreationTokens;
      day.cacheReadTokens += report.usage.cacheReadTokens;
      day.outputTokens += report.usage.outputTokens;
      day.costUsd = Math.round((day.costUsd + report.usage.costUsd) * 1e6) / 1e6;
      day.normalizations = (day.normalizations || 0) + (report.usage.normalizations || 0);
    }
    if (report.replyDropped) {
      day.repliesDropped = (day.repliesDropped || 0) + 1;
      day.normalizations = (day.normalizations || 0) + 1;
    }
    this.#save(day);
    return { ...day };
  }

  // A vote announcement (#518), sent or skipped, on the Argentina day it happened: the pass that reports it may come
  // after midnight. Counts only, never its text.
  announcement(at: number, kind: AnnouncementKind, sent: boolean): void {
    if (!(ANNOUNCEMENT_KINDS as readonly string[]).includes(kind)) return;
    const day = this.day(argentinaDate(at));
    (sent ? day.announcementsSent : day.announcementsSkipped)[kind]++;
    this.#save(day);
  }

  // A track sheet: who wrote it, how long Claude took and what it cost (added to the day's tokens).
  composition(c: { at: number; source: "claude" | "procedural"; durationMs: number; usage?: Usage; failed: boolean }): void {
    const day = this.day(argentinaDate(c.at));
    day.compositions++;
    if (c.source === "claude") day.compositionsByClaude++;
    if (c.failed) day.compositionErrors++;
    day.composerMs += num(c.durationMs);
    if (c.usage) addUsage(day, c.usage);
    this.#save(day);
  }

  // A stored sheet replayed from the repertoire: a play, not a composition. A Claude call that failed before it
  // (its error, time and tokens) still counts as today.
  repertoire(c: { at: number; durationMs: number; usage?: Usage; failed: boolean }): void {
    const day = this.day(argentinaDate(c.at));
    day.repertoirePlays = (day.repertoirePlays || 0) + 1;
    if (c.failed) day.compositionErrors++;
    day.composerMs += num(c.durationMs);
    if (c.usage) addUsage(day, c.usage);
    this.#save(day);
  }

  // One minute of air: what played and who was deciding.
  minute(sample: MinuteSample): void {
    const day = this.day(argentinaDate(sample.at));
    day.genreMinutes[sample.genre] = (day.genreMinutes[sample.genre] || 0) + 1;
    day.vibeMinutes[sample.vibe] = (day.vibeMinutes[sample.vibe] || 0) + 1;
    if (sample.brainOn) day.brainOnMinutes++;
    else day.brainOffMinutes++;
    if (sample.status === "autopilot") day.autopilotMinutes++;
    this.#save(day);
  }

  // Visits that joined the line (from the chat or by hand), played on the beach, or were dropped (line full).
  visit(what: "queued" | "done" | "dropped", count: number, at: number): void {
    if (!count) return;
    const day = this.day(argentinaDate(at));
    if (what === "queued") day.visitsQueued += count;
    else if (what === "done") day.visitsDone += count;
    else day.visitsDropped += count;
    this.#save(day);
  }

  autopilotEntered(at: number): void {
    const day = this.day(argentinaDate(at));
    day.autopilotEntries++;
    this.#save(day);
  }

  topRequests(date: string, n = 10): { label: string; votes: number }[] {
    return Object.entries(this.day(date).requests)
      .map(([label, votes]) => ({ label, votes }))
      .sort((a, b) => b.votes - a.votes || a.label.localeCompare(b.label))
      .slice(0, n);
  }

  // The last `days` days (today included) from an async store, read once at start so day() finds them in memory.
  async preload(days = PRELOAD_DAYS): Promise<void> {
    if (!this.#store) return;
    for (let i = 0; i < days; i++) {
      const date = argentinaDate(this.#now() - i * 86_400_000);
      if (this.#days.has(date)) continue;
      const saved = await this.#store.load(date);
      if (!this.#days.has(date)) this.#days.set(date, this.#merge(date, saved));
    }
  }

  // The last `days` days read again from the store (#598): the admin's process keeps no counts of its own, it shows
  // what the station wrote. Never on the station, whose live counts these would replace.
  async refresh(days = PRELOAD_DAYS): Promise<void> {
    if (!this.#store) return;
    for (let i = 0; i < days; i++) {
      const date = argentinaDate(this.#now() - i * 86_400_000);
      this.#days.set(date, this.#merge(date, await this.#store.load(date)));
    }
  }

  // What the store's saves have left to do (the tests wait on it).
  flush(): Promise<void> {
    return this.#writes;
  }

  #merge(date: string, saved: DayStats | null): DayStats {
    const day = emptyDay(date);
    return saved
      ? {
          ...day, ...saved, filteredBy: { ...day.filteredBy, ...saved.filteredBy },
          announcementsSent: { ...day.announcementsSent, ...saved.announcementsSent }, announcementsSkipped: { ...day.announcementsSkipped, ...saved.announcementsSkipped }, date,
        }
      : day;
  }

  // The live record for a date (read from its file the first time; older files lack the newer fields). With an async
  // store, a day that was not preloaded starts empty.
  day(date: string): DayStats {
    let day = this.#days.get(date);
    if (!day) {
      day = this.#merge(date, this.#load(date));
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

  #countAuthors(day: DayStats, messages: Message[]): void {
    let seen = this.#seen.get(day.date);
    if (!seen) this.#seen.set(day.date, (seen = new Set()));
    for (const m of messages) {
      const who = voterKey(m); // in memory only: the summary keeps the count
      if (seen.has(who)) continue;
      seen.add(who);
      day.authors++;
    }
  }

  #load(date: string): DayStats | null {
    if (this.#store) {
      const saved = this.#store.load(date);
      return saved instanceof Promise ? null : saved;
    }
    const file = this.#file(date);
    if (!file || !fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null; // a broken file starts the day over rather than stopping the radio
    }
  }

  #file(date: string): string | null {
    return this.#dir ? path.join(this.#dir, `${date}.json`) : null;
  }

  #save(day: DayStats): void {
    if (this.#store) {
      const store = this.#store;
      const copy = structuredClone(day);
      this.#writes = this.#writes
        .then(() => store.save(copy))
        .catch((err) => console.error(JSON.stringify({ records_failed: "daily", error: (err as Error)?.name || "Error" })));
      return;
    }
    const file = this.#file(day.date);
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(day, null, 2)}\n`);
    fs.renameSync(`${file}.tmp`, file);
  }
}
