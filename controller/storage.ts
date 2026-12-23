// Everything the radio keeps for later, in PostgreSQL (#594: FM_DATABASE_URL's database, controller/store/connect.ts),
// every row under the running station (FM_STATION_ID): one row per round, the daily summary, security events and the admin audit log. Rounds keep numbers and
// normalized labels only, never chat text or authors; only security events keep an author and an excerpt of the
// offending text (200 characters at most). The control center's settings stay in their JSON file
// (controller/settings.ts): small, read at start, and easy to inspect or restore by hand.
// This file holds the rules; the SQL is in controller/store/*.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { argentinaTime, DATE, DAY_MS, dayStart, paging, parseRange, type Page, type PageQuery } from "./dates.ts";
import { SecurityLog, toCsv } from "./security.ts";
import zlib from "node:zlib";
import { DEFAULT_STATION, ensureStation, migrate, sizeOnDisk, stationId, version as dbVersion, type Db } from "./store/db.ts";
import { openDatabase } from "./store/connect.ts";
import { STATION_TABLES } from "./store/migrations.ts";
import { dumpStation } from "./store/dump.ts";
import { callCost, computeCosts, type CallRow, type CostsReport } from "./costs.ts";
import type { Billing } from "./engine-settings.ts";
import type { Settings } from "./settings.ts";
import { AuditRepo, BACKLOG_STATUSES, BacklogRepo, CallsRepo, DailyRepo, DemosRepo, ReviewsRepo, RoundsRepo, SecurityRepo, TracksRepo, UncoveredRepo, type BacklogRow, type ReviewRow, type UncoveredRow } from "./store/repos.ts";
import catalog from "../scene/catalog.js";
import genres from "../scene/genres.js";
import sheets from "../scene/sheet.js";
import { argentinaDate, emptyDay, requestLabel, type DayStats } from "./usage.ts";

export { MIGRATIONS } from "./store/migrations.ts";
export { parseRange } from "./dates.ts";

export type Retention = { roundsDays: number; securityDays: number; auditDays: number; reviewDays?: number };
// YouTube API Services: anything derived from the chat is kept at most 30 days, whatever the rounds window.
export const CHAT_DERIVED_DAYS = 30;

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (s: unknown) => (typeof s === "string" ? JSON.parse(s) : s);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const stripHandles = (text: string) => text.replace(/@[\p{L}\p{N}_.-]+/gu, " ").replace(/\s+/g, " ").trim();
const MB = 1024 * 1024;
const SECURITY_MAX_DAYS = 30; // security events hold handles: 30 days at most, backups included
const UNCOVERED_KINDS = ["artist", "song", "genre", "other"];
const REVIEW_TEXT_MAX = 200;
const REVIEWS_SHOWN = 500;
// What a reviewed message should have been understood as: the golden dataset's `expect`, only known values.
export type Expectation = { intents?: string[]; music?: Record<string, string>; scene?: Record<string, string>; visit?: { kind: string; name?: string }; drop?: string };
const EXPECT_VALUES: Record<string, string[]> = {
  intents: ["music", "scene", "visit", "greeting", "question", "chatter", "drop"],
  "music.genre": ["lofi", "bossa", "cumbia", "reggae", "electronic", "jazz"],
  "music.vibe": ["chill", "upbeat", "night"],
  "music.bpm": ["up", "down"],
  "scene.waves": ["up", "down"],
  "scene.estelita": ["sitting", "watching_sea", "trotting", "chasing_foam", "sleeping"],
  "scene.time_of_day": ["auto", "day", "dusk", "night"],
  "visit.kind": ["greet", "play", "treat", "pet", "play_friend"],
  drop: ["harm", "sexual", "manipulation", "link", "abuse"],
};
function cleanExpectation(e: any): Expectation {
  const out: Expectation = {};
  const pick = (group: "music" | "scene") => {
    const o = Object.fromEntries(Object.entries(e?.[group] || {}).filter(([k, v]) => EXPECT_VALUES[`${group}.${k}`]?.includes(String(v))).map(([k, v]) => [k, String(v)]));
    if (Object.keys(o).length) out[group] = o;
  };
  pick("music");
  pick("scene");
  if (EXPECT_VALUES["visit.kind"].includes(e?.visit?.kind)) out.visit = { kind: e.visit.kind, ...(e.visit.name && { name: String(e.visit.name).slice(0, 20) }) };
  if (EXPECT_VALUES.drop.includes(e?.drop)) out.drop = e.drop;
  const intents = (Array.isArray(e?.intents) ? e.intents : []).filter((i: string) => EXPECT_VALUES.intents.includes(i));
  out.intents = intents.length ? intents : [...(out.music ? ["music"] : []), ...(out.scene ? ["scene"] : []), ...(out.visit ? ["visit"] : []), ...(out.drop ? ["drop"] : [])];
  if (!out.intents.length) out.intents = ["chatter"];
  return out;
}
const UNCOVERED_SHOWN = 200;
// "Los Wachiturros!!" and "los wachiturros" are the same request.
const uncoveredKey = (name: string) => stripHandles(name).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60);

// What the round runner reports, as far as storage cares.
type Message = { author: string; text: string };
export type RoundRecord = {
  at: number;
  round?: number;
  skipped?: string;
  mode: string;
  accepted: Message[];
  dropped: { message: Message; reason: string }[];
  greetings: Message[];
  overflow?: number; // messages pushed out of the round's full queue: a count only
  decision?: {
    groups?: { request: string; votes: number; applied: boolean }[];
    scene?: unknown;
    music?: unknown;
    screen?: string;
    track_title?: string;
  };
  errors?: string[];
  brainMs?: number;
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number };
};

// A round as the backoffice reads it (Registros). chatReply and input are always null: the bot's reply and what
// Claude received carry chat text and handles, and rounds never keep YouTube user data (only security events
// do, for 30 days at most).
export type RoundRecord = {
  id: number;
  at: number;
  time: string;
  day: string;
  round: number | null;
  skipped: string | null;
  mode: string;
  outcome: "ok" | "skipped" | "error";
  summary: string;
  messages: number;
  valid: number;
  filtered: number;
  greetings: number;
  filteredBy: Record<string, number>;
  brainMs: number | null;
  outputTokens: number;
  costUsd: number;
  tokens: { input: number; output: number; cacheRead: number; cacheCreation: number };
  screen: string | null;
  chatReply: null;
  input: null;
  decision: { scene: unknown; music: unknown; screen: string; trackTitle?: string } | null;
  groups: { label: string; votes: number; applied: boolean }[];
  errors: string[];
};
export const OUTCOMES = ["ok", "skipped", "error"] as const;

const SKIPPED: Record<string, string> = {
  "no-requests": "sin pedidos válidos",
  "hourly-cap": "tope de rondas por hora",
  "brain-off": "Claude apagado",
  running: "la ronda anterior seguía en curso",
};

// A track that played, as the controller reports it (controller/controller.ts publish). `votes`: the vote that
// chose its music, counts per value only; `brief`: the composer's input (controller/composer.ts trackBrief).
export type TrackInput = {
  at: number;
  number: number;
  sheet: { title: string; genre: string; vibe: string } & Record<string, unknown>;
  bpm: number;
  source: "claude" | "procedural";
  profile?: string | null;
  engine?: string | null;
  model?: string | null;
  brief?: Record<string, unknown> | null;
  round?: number | null;
  block?: number | null;
  votes?: Record<string, Record<string, number>> | null;
  costUsd?: number;
};
// A track as the Listening room reads it. `style`: the sheet's musical summary (scene/sheet.js summary: key, mode,
// progression, grooves, instruments), next to its title; the sheet itself comes apart, for the player.
export type TrackStyle = { key: string; mode: string; progression: string; grooves: number[]; instruments: Record<string, string> };
export type TrackRow = {
  id: number; at: number; time: string; number: number; title: string; genre: string; vibe: string; bpm: number; style: TrackStyle | null;
  profile: string | null; source: "claude" | "procedural" | "library"; engine: string | null; model: string | null; brief: Record<string, unknown>;
  round: number | null; block: number | null; votes: Record<string, Record<string, number>>; costUsd: number; rating: number | null; ratedAt: number | null;
  plays: number; lastPlayedAt: number; // its replays from the repertoire, and its last play (the first, or the last replay)
  libraryId?: string; // a track of the library (#485): its manifest id
};
export type TrackPage = { page: number; pageSize: number; total: number; items: TrackRow[] };
export const RATINGS = [1, 2, 3, 4, 5] as const;
// The Sala de escucha's demos: every cumbia style (the bare genre is its first), cuarteto, chacarera and zamba.
export const DEMOS: [string, string | null][] = [...(genres.STYLES.cumbia as string[]).map((s): [string, string | null] => ["cumbia", s]), ["cuarteto", null], ["chacarera", null], ["zamba", null]];
// The version of the samples a demo plays with: the start of the sha256 of scene/samples/INVENTORY.json.
let samplesHash: string | null = null;
export function samplesVersion(): string {
  samplesHash ??= crypto.createHash("sha256").update(fs.readFileSync(path.join(import.meta.dirname, "..", "scene", "samples", "INVENTORY.json"))).digest("hex").slice(0, 12);
  return samplesHash;
}
export type RatedSheets = { best: { sheet: any; bpm: number }[]; worst: { sheet: any; bpm: number }[] };
const TITLE_MAX = 80;
const PROFILE = /^[a-z0-9][a-z0-9-]{0,59}$/;
// The vote's values a track keeps: only the catalog's, so no chat text can come in as a key. A genre's styles
// other than its first count as "genre/style" ("cumbia/villera"; a bare "cumbia" is clásica).
const GENRE_VALUES = [...catalog.GENRES, ...Object.entries(catalog.STYLES as Record<string, string[]>).flatMap(([genre, styles]) => styles.slice(1).map((s) => `${genre}/${s}`))];
const VOTE_VALUES: Record<string, readonly string[]> = { genre: GENRE_VALUES, vibe: catalog.VIBES, bpm: ["up", "down"] };
const CONTROLS = ["creativity", "repetition", "complexity", "surprises"];
function cleanVotes(v: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [field, values] of Object.entries(VOTE_VALUES)) {
    const counts = (v as any)?.[field];
    if (!counts || typeof counts !== "object") continue;
    const kept = Object.fromEntries(values.filter((value) => num(counts[value]) > 0).map((value) => [value, Math.round(num(counts[value]))]));
    if (Object.keys(kept).length) out[field] = kept;
  }
  return out;
}
// The brief keeps only what the composer was asked: genre, vibe, bpm, length, the controls and the title hint.
function cleanBrief(b: any): Record<string, unknown> {
  if (!b || typeof b !== "object") return {};
  const out: Record<string, unknown> = {};
  if (catalog.GENRES.includes(b.genre)) out.genre = b.genre;
  if (catalog.VIBES.includes(b.vibe)) out.vibe = b.vibe;
  for (const k of ["bpm", "target_bars"]) if (typeof b[k] === "number" && Number.isFinite(b[k])) out[k] = b[k];
  if (b.controls && typeof b.controls === "object") out.controls = Object.fromEntries(CONTROLS.filter((k) => typeof b.controls[k] === "number").map((k) => [k, b.controls[k]]));
  if (typeof b.title_hint === "string" && stripHandles(b.title_hint)) out.title_hint = stripHandles(b.title_hint).slice(0, TITLE_MAX);
  return out;
}
function styleOf(sheet: unknown): TrackStyle | null {
  try {
    const { key, mode, progression, grooves, instruments } = sheets.summary(parse(sheet));
    return { key, mode, progression, grooves, instruments };
  } catch {
    return null;
  }
}
const intOrNull = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

export type AuditEntry = { at?: number; actor: string; action: string; target?: string; ip?: string; details?: Record<string, unknown> };
export type AuditRow = { id: number; at: number; time: string; actor: string; action: string; target: string | null; ip: string | null; details: Record<string, unknown> };
export type Backup = { file: string; at: number; bytes: number };

export type StatsDay = DayStats & { security: { total: number; bySeverity: Record<string, number>; byType: Record<string, number> } };

// Adds days up: numbers are summed and maps of numbers are merged key by key (works for any new field).
export function sumDays(days: Record<string, any>[]): Record<string, any> {
  const out: Record<string, any> = {};
  const add = (target: Record<string, any>, source: Record<string, any>) => {
    for (const [key, value] of Object.entries(source)) {
      if (key === "date") continue;
      if (typeof value === "number") target[key] = (target[key] || 0) + value;
      else if (value && typeof value === "object" && !Array.isArray(value)) add((target[key] ??= {}), value);
    }
  };
  for (const d of days) add(out, d);
  if (typeof out.costUsd === "number") out.costUsd = Math.round(out.costUsd * 1e6) / 1e6;
  return out;
}


export type StorageOptions = { backupsDir?: string | null };

export class Storage {
  readonly db: Db;
  readonly station: string;
  // Where the daily backups go (FM_DATA_DIR/backups, controller/paths.ts); null: none (the tests, the tools).
  readonly backupsDir: string | null;
  readonly security: SecurityLog;
  #rounds: RoundsRepo;
  #audit: AuditRepo;
  #daily: DailyRepo;
  #calls: CallsRepo;
  #uncovered: UncoveredRepo;
  #backlog: BacklogRepo;
  #reviews: ReviewsRepo;
  #tracks: TracksRepo;
  #demos: DemosRepo;
  #lastBackup: Backup | null = null;

  private constructor(db: Db, station: string, o: StorageOptions) {
    this.db = db;
    this.station = station;
    this.backupsDir = o.backupsDir ?? null;
    this.security = new SecurityLog(new SecurityRepo(db, station));
    this.#rounds = new RoundsRepo(db, station);
    this.#audit = new AuditRepo(db, station);
    this.#daily = new DailyRepo(db, station);
    this.#calls = new CallsRepo(db, station);
    this.#uncovered = new UncoveredRepo(db, station);
    this.#backlog = new BacklogRepo(db, station);
    this.#reviews = new ReviewsRepo(db, station);
    this.#tracks = new TracksRepo(db, station);
    this.#demos = new DemosRepo(db, station);
  }

  // A database already open: migrated, and the station added when it is new.
  static async fromDb(db: Db, station = DEFAULT_STATION, o: StorageOptions = {}): Promise<Storage> {
    await migrate(db);
    await ensureStation(db, station);
    return new Storage(db, station, o);
  }

  // The radio's database, from the environment (FM_DATABASE_URL or FM_DATABASE_AUTH=entra, FM_STATION_ID).
  static async connect(env: Record<string, string | undefined>, o: StorageOptions = {}): Promise<Storage> {
    const station = stationId(env);
    const db = await openDatabase(env);
    try {
      return await Storage.fromDb(db, station, o);
    } catch (err) {
      await db.close().catch(() => {});
      throw err;
    }
  }

  version(): Promise<number> {
    return dbVersion(this.db);
  }

  close(): Promise<void> {
    return this.db.close();
  }

  // ---- rounds ----------------------------------------------------------------------------------------

  recordRound(r: RoundRecord): Promise<number> {
    const filteredBy: Record<string, number> = {};
    for (const d of r.dropped) filteredBy[d.reason] = (filteredBy[d.reason] || 0) + 1;
    const overflow = Math.max(0, Math.round(num(r.overflow)));
    if (overflow) filteredBy.overflow = overflow;
    const names = r.accepted.map((m) => m.author);
    const groups = (r.decision?.groups || [])
      .map((g) => ({ label: requestLabel(g.request, names), votes: Math.max(0, Math.round(num(g.votes))), applied: Boolean(g.applied) }))
      .filter((g) => g.label);
    const decision =
      r.decision && r.decision.scene
        ? {
            scene: r.decision.scene,
            music: r.decision.music,
            screen: stripHandles(r.decision.screen || ""),
            ...(r.decision.track_title && { trackTitle: stripHandles(r.decision.track_title) }),
          }
        : null;
    const u = r.usage;
    return this.#rounds.insert({
      at: r.at,
      day: argentinaDate(r.at),
      round: r.round ?? null,
      skipped: r.skipped ?? null,
      mode: r.mode,
      messages: r.accepted.length + r.dropped.length + r.greetings.length + overflow,
      valid: r.accepted.length,
      greetings: r.greetings.length,
      filtered: r.dropped.length + overflow,
      filteredBy: json(filteredBy),
      groups: json(groups),
      decision: decision ? json(decision) : null,
      errors: json((r.errors || []).map(stripHandles)),
      brainMs: r.brainMs ?? null,
      inputTokens: num(u?.inputTokens),
      outputTokens: num(u?.outputTokens),
      cacheReadTokens: num(u?.cacheReadTokens),
      cacheCreationTokens: num(u?.cacheCreationTokens),
      costUsd: num(u?.costUsd),
    });
  }

  #roundRow(row: any): RoundRecord {
    const decision = parse(row.decision);
    const errors: string[] = parse(row.errors);
    const outcome = row.skipped ? "skipped" : errors.length ? "error" : "ok";
    const summary = row.skipped ? SKIPPED[row.skipped] || row.skipped : errors.length ? `descartada: ${errors.join("; ")}` : decision?.screen || "—";
    return {
      id: row.id, at: row.at, time: argentinaTime(row.at), day: row.day, round: row.round, skipped: row.skipped, mode: row.mode,
      outcome, summary,
      messages: row.messages, valid: row.valid, filtered: row.filtered, greetings: row.greetings, filteredBy: parse(row.filtered_by),
      brainMs: row.brain_ms, outputTokens: row.output_tokens, costUsd: row.cost_usd,
      tokens: { input: row.input_tokens, output: row.output_tokens, cacheRead: row.cache_read_tokens, cacheCreation: row.cache_creation_tokens },
      screen: decision?.screen ?? null, chatReply: null, input: null, decision, groups: parse(row.groups), errors,
    };
  }

  async rounds(q: PageQuery & { outcome?: string; q?: string }, now = Date.now()): Promise<Page<RoundRecord>> {
    const range = parseRange(q, now);
    if (q.outcome && !(OUTCOMES as readonly string[]).includes(q.outcome)) throw new RangeError(`outcome: one of ${OUTCOMES.join(", ")}`);
    const { page, pageSize, offset } = paging(q);
    const filter = { ...range, outcome: (q.outcome as RoundRecord["outcome"]) || null, text: q.q ? q.q.slice(0, 100) : null };
    return {
      from: range.from, to: range.to, page, pageSize,
      total: await this.#rounds.countWhere(filter),
      items: (await this.#rounds.list(filter, { limit: pageSize, offset })).map((r) => this.#roundRow(r)),
    };
  }

  async round(id: number): Promise<RoundRecord | null> {
    if (!Number.isSafeInteger(id)) return null;
    const row = await this.#rounds.get(id);
    return row ? this.#roundRow(row) : null;
  }

  // ---- per-day stats (the daily summary, plus security counts) --------------------------------------

  // Every day of the range (empty days with zeros), the totals, and the top requests of the whole range.
  async stats(q: { from?: string; to?: string; month?: string }, now = Date.now()): Promise<{ from: string; to: string; days: StatsDay[]; totals: Omit<StatsDay, "date">; top: { label: string; votes: number }[] }> {
    const range = parseRange(q, now);
    const security = new Map<string, StatsDay["security"]>();
    for (const e of await this.security.countsByDay(range)) {
      const s = security.get(e.day) || { total: 0, bySeverity: {}, byType: {} };
      s.total += e.n;
      s.byType[e.type] = (s.byType[e.type] || 0) + e.n;
      s.bySeverity[e.severity] = (s.bySeverity[e.severity] || 0) + e.n;
      security.set(e.day, s);
    }
    const saved = await this.dailyRange(range.from, range.to);
    const days: StatsDay[] = [];
    for (let t = range.startMs; t < range.endMs; t += DAY_MS) {
      const date = argentinaDate(t + 3_600_000);
      days.push({ ...emptyDay(date), ...(saved.get(date) || {}), date, security: security.get(date) || { total: 0, bySeverity: {}, byType: {} } });
    }
    const totals = sumDays(days);
    const top = Object.entries((totals.requests || {}) as Record<string, number>)
      .map(([label, votes]) => ({ label, votes }))
      .sort((a, b) => b.votes - a.votes || a.label.localeCompare(b.label))
      .slice(0, 10);
    return { from: range.from, to: range.to, days, totals, top };
  }

  // ---- daily summary (controller/usage.ts) -----------------------------------------------------------

  // The saved days of [from, to] (Argentina dates), by date.
  async dailyRange(from: string, to: string): Promise<Map<string, DayStats>> {
    return (await this.#daily.range(from, to)) as Map<string, DayStats>;
  }

  // The daily summary's store (controller/usage.ts UsageLog): loads are async, saves go out in order, one after the
  // other, and a failed save is logged with the day only (the radio never waits on its records).
  dailyStore() {
    const daily = this.#daily;
    let queue: Promise<unknown> = Promise.resolve();
    return {
      async load(date: string): Promise<DayStats | null> {
        return (await daily.load(date)) as DayStats | null;
      },
      save(day: DayStats): Promise<void> {
        const data = JSON.stringify(day);
        const next = queue.then(() => daily.save(day.date, data));
        queue = next.catch((err) => console.error(JSON.stringify({ dailySaveFailed: day.date, error: String((err as Error)?.message || err).slice(0, 200) })));
        return next;
      },
      flush(): Promise<void> {
        return queue.then(() => {});
      },
    };
  }

  // The JSON files the daily summary used before (FM_DATA_DIR/stats/YYYY-MM-DD.json): imported once, never overwritten.
  async importStatsDir(dir: string): Promise<number> {
    if (!fs.existsSync(dir)) return 0;
    let imported = 0;
    for (const name of fs.readdirSync(dir)) {
      const date = name.replace(/\.json$/, "");
      if (!DATE.test(date) || !name.endsWith(".json")) continue;
      let data: unknown;
      try {
        data = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      } catch {
        continue; // A broken file is skipped; the day starts over in the database.
      }
      if (await this.#daily.insertIfMissing(date, JSON.stringify({ ...(data as object), date }))) imported++;
    }
    return imported;
  }

  // ---- Claude calls and costs ----------------------------------------------------------------------

  recordCall(c: Omit<CallRow, "day">): Promise<number> {
    return this.#calls.insert({ ...c, day: argentinaDate(c.at), ok: c.ok ? 1 : 0, usageLimit: c.usageLimit ? 1 : 0 });
  }

  async calls(window: { startMs: number; endMs: number }): Promise<CallRow[]> {
    return (await this.#calls.between(window)).map((r) => ({
      at: r.at, day: r.day, kind: r.kind, model: r.model, engine: r.engine, billing: r.billing, durationMs: r.duration_ms,
      inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheCreationTokens: r.cache_creation_tokens,
      costUsd: r.cost_usd, ok: Boolean(r.ok), usageLimit: Boolean(r.usage_limit),
    }));
  }

  // Inicio's average per track: today's successful composer calls (Argentina day), how many and what they cost,
  // priced with callCost like the Costs view. A failed call composed no track (the generator wrote that sheet).
  async composerToday(now = Date.now()): Promise<{ tracks: number; costUsd: number }> {
    const startMs = dayStart(argentinaDate(now));
    const calls = (await this.calls({ startMs, endMs: startMs + DAY_MS })).filter((c) => c.kind === "composer" && c.ok);
    return { tracks: calls.length, costUsd: calls.reduce((sum, c) => sum + callCost(c), 0) };
  }

  costs(q: { from?: string; to?: string; month?: string }, settings: Settings, billing: Billing, now = Date.now()): Promise<CostsReport> {
    return computeCosts(this, settings, billing, q, now);
  }

  // ---- admin audit -----------------------------------------------------------------------------------

  async audit(e: AuditEntry): Promise<AuditRow> {
    const at = e.at ?? Date.now();
    const row = {
      at,
      day: argentinaDate(at),
      actor: e.actor.slice(0, 200),
      action: e.action.slice(0, 80),
      target: e.target?.slice(0, 200) ?? null,
      ip: e.ip?.slice(0, 64) ?? null,
      details: json(e.details || {}),
    };
    const id = await this.#audit.insert(row);
    return { id, at, time: argentinaTime(at), actor: row.actor, action: row.action, target: row.target, ip: row.ip, details: e.details || {} };
  }

  async auditPage(q: PageQuery & { actor?: string; action?: string }, now = Date.now()): Promise<Page<AuditRow>> {
    const range = parseRange(q, now);
    const { page, pageSize, offset } = paging(q);
    const filter = { ...range, actor: q.actor || null, action: q.action || null };
    return {
      from: range.from, to: range.to, page, pageSize,
      total: await this.#audit.countWhere(filter),
      items: (await this.#audit.list(filter, { limit: pageSize, offset })).map((r) => ({
        id: r.id, at: r.at, time: argentinaTime(r.at), actor: r.actor, action: r.action, target: r.target, ip: r.ip, details: parse(r.details),
      })),
    };
  }

  // ---- requests we don't cover (artists, songs, styles), and the catalog backlog --------------------------

  // From a round's report: one count per name and day, with up to 2 example texts without handles.
  async recordUncovered(r: { at: number; uncovered?: { kind: string; name: string; mapped_to: string | null; votes: number; example?: string }[] }): Promise<void> {
    const day = argentinaDate(r.at);
    for (const u of r.uncovered || []) {
      const key = uncoveredKey(u.name);
      if (!key || !UNCOVERED_KINDS.includes(u.kind)) continue;
      const example = u.example ? stripHandles(u.example).slice(0, 120) || null : null;
      await this.#uncovered.add({ day, at: r.at, kind: u.kind, key, name: stripHandles(u.name).slice(0, 60), mappedTo: u.mapped_to, count: Math.max(1, Math.round(num(u.votes))), example });
    }
  }

  async uncovered(q: PageQuery, now = Date.now()): Promise<{ from: string; to: string; items: UncoveredRow[] }> {
    const range = parseRange(q, now);
    return { from: range.from, to: range.to, items: await this.#uncovered.ranking(range, UNCOVERED_SHOWN) };
  }

  async uncoveredCsv(q: PageQuery, now = Date.now()): Promise<string> {
    const { items } = await this.uncovered(q, now);
    return toCsv([["tipo", "nombre", "pedidos", "se_toco", "primera_vez", "ultima_vez", "ejemplos"], ...items.map((u) => [u.kind, u.name, u.count, u.mappedTo || "", argentinaTime(u.firstAt), argentinaTime(u.lastAt), u.examples.join(" | ")])]);
  }

  // Into the backlog: the name, its kind and every count still on record. Nothing about who asked.
  async promoteUncovered(kind: string, name: string, now = Date.now()): Promise<BacklogRow> {
    const key = uncoveredKey(name);
    if (!key || !UNCOVERED_KINDS.includes(kind)) throw new RangeError("kind and name are required");
    const id = await this.#backlog.upsert(kind, key, stripHandles(name).slice(0, 60), await this.#uncovered.total(kind, key), now);
    return (await this.#backlog.list()).find((b) => b.id === id)!;
  }

  backlog(): Promise<BacklogRow[]> {
    return this.#backlog.list();
  }

  async setBacklogStatus(id: number, status: string, now = Date.now()): Promise<boolean> {
    if (!(BACKLOG_STATUSES as readonly string[]).includes(status)) throw new RangeError(`status: one of ${BACKLOG_STATUSES.join(", ")}`);
    if (!Number.isSafeInteger(id)) return false;
    return this.#backlog.setStatus(id, status, now);
  }

  // ---- "Lo entendió mal": cases for the golden dataset -------------------------------------------------

  // A message an admin marked as misunderstood: its text (handles stripped), what the radio understood and what
  // it should have been. Only while settings.review is on; never the author.
  async addReview(r: { at: number; text: string; understood: unknown; expected: Expectation; note?: string }): Promise<ReviewRow> {
    const text = stripHandles(String(r.text || "")).slice(0, REVIEW_TEXT_MAX);
    if (!text) throw new RangeError("text: the message is required");
    const expected = cleanExpectation(r.expected);
    const id = await this.#reviews.insert({ at: r.at, day: argentinaDate(r.at), text, understood: json(r.understood ?? {}), expected: json(expected), note: r.note ? String(r.note).slice(0, 200) : null });
    return (await this.#reviews.list(REVIEWS_SHOWN)).find((x) => x.id === id)!;
  }

  reviews(): Promise<ReviewRow[]> {
    return this.#reviews.list(REVIEWS_SHOWN);
  }

  async deleteReview(id: number): Promise<boolean> {
    return Number.isSafeInteger(id) ? this.#reviews.delete(id) : false;
  }

  // The cases as golden-dataset lines (tests/understanding/cases.jsonl): { id, text, expect, tags }.
  async reviewsJsonl(): Promise<string> {
    return (await this.#reviews.list(REVIEWS_SHOWN))
      .reverse()
      .map((r) => JSON.stringify({ id: `r${r.id}`, text: r.text, expect: r.expected, tags: ["review"], ...(r.note && { note: r.note }) }))
      .join("\n");
  }

  // ---- the Listening room: every track that played, and its rating -------------------------------------

  // Only enum values, numbers and brain-written texts without handles: never chat text or authors.
  async recordTrack(t: TrackInput): Promise<number> {
    const genre = String(t.sheet.genre);
    const vibe = String(t.sheet.vibe);
    if (!catalog.GENRES.includes(genre) || !catalog.VIBES.includes(vibe)) throw new RangeError("track: unknown genre or vibe");
    return this.#tracks.insert({
      playedAt: t.at,
      day: argentinaDate(t.at),
      number: Math.max(0, Math.round(num(t.number))),
      title: stripHandles(String(t.sheet.title || "")).slice(0, TITLE_MAX) || "—",
      genre,
      vibe,
      bpm: Math.round(num(t.bpm)),
      profile: t.profile && PROFILE.test(t.profile) ? t.profile : null,
      source: t.source === "claude" ? "claude" : "procedural",
      engine: t.engine ? String(t.engine).slice(0, 40) : null,
      model: t.model ? String(t.model).slice(0, 80) : null,
      brief: json(cleanBrief(t.brief)),
      round: intOrNull(t.round),
      block: intOrNull(t.block),
      votes: json(cleanVotes(t.votes)),
      costUsd: num(t.costUsd),
      sheet: json({ ...t.sheet, title: stripHandles(String(t.sheet.title || "")).slice(0, TITLE_MAX) }),
    });
  }

  // A track of the library on air (#485): its manifest id, its genre and vibe, and the catalog's own title ("Cumbia
  // tranqui"), never a file name or a prompt. No sheet; the vote as counts, as for a composed track.
  async recordLibraryTrack(t: { at: number; number: number; libraryId: string; genre: string; vibe: string; bpm: number; title: string; block?: number | null; round?: number | null; votes?: unknown }): Promise<number> {
    if (!catalog.GENRES.includes(t.genre) || !catalog.VIBES.includes(t.vibe)) throw new RangeError("track: unknown genre or vibe");
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.libraryId) || t.libraryId.length > 80) throw new RangeError("track: not a library id");
    return this.#tracks.insert({
      playedAt: t.at,
      day: argentinaDate(t.at),
      number: Math.max(0, Math.round(num(t.number))),
      title: String(t.title).slice(0, TITLE_MAX) || "—",
      genre: t.genre,
      vibe: t.vibe,
      bpm: Math.round(num(t.bpm)),
      profile: null,
      source: "library",
      engine: null,
      model: null,
      brief: "{}",
      round: intOrNull(t.round),
      block: intOrNull(t.block),
      votes: json(cleanVotes(t.votes)),
      costUsd: 0,
      sheet: "{}",
      libraryId: t.libraryId,
    });
  }

  // The library's plays since `since`, for the selection's no-repeat rule (controller/library.ts pickLibraryTrack).
  libraryPlays(since: number): Promise<{ id: string; at: number; block: number | null }[]> {
    return this.#tracks.libraryPlays(since);
  }
  async libraryIdOf(id: number): Promise<string | null> {
    return Number.isSafeInteger(id) ? this.#tracks.libraryIdOf(id) : null;
  }

  async tracks(q: { page?: number | string; pageSize?: number | string }): Promise<TrackPage> {
    const { page, pageSize, offset } = paging(q);
    return {
      page, pageSize,
      total: await this.#tracks.countAll(),
      items: (await this.#tracks.list({ limit: pageSize, offset })).map((r) => ({
        id: r.id, at: r.played_at, time: argentinaTime(r.played_at), number: r.number, title: r.title, genre: r.genre, vibe: r.vibe, bpm: r.bpm,
        style: styleOf(r.sheet), profile: r.profile, source: r.source, engine: r.engine, model: r.model, brief: parse(r.brief),
        round: r.round, block: r.block, votes: parse(r.votes), costUsd: r.cost_usd, rating: r.rating, ratedAt: r.rated_at,
        plays: r.plays, lastPlayedAt: r.last_played_at, ...(r.library_id && { libraryId: r.library_id }),
      })),
    };
  }

  async trackSheet(id: number): Promise<Record<string, unknown> | null> {
    if (!Number.isSafeInteger(id)) return null;
    if (await this.#tracks.libraryIdOf(id)) return null; // a library track has no sheet: its player is the recording
    const sheet = await this.#tracks.sheet(id);
    return sheet ? parse(sheet) : null;
  }

  // 1 to 5, or null to clear it. The old rating, for the audit; null when there is no such track.
  async rateTrack(id: number, rating: unknown, now = Date.now()): Promise<{ id: number; old: number | null; rating: number | null } | null> {
    if (rating !== null && !(RATINGS as readonly unknown[]).includes(rating)) throw new RangeError("rating: an integer from 1 to 5, or null");
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const r = await this.#tracks.rate(id, rating as number | null, now);
    return r ? { id, old: r.old, rating: rating as number | null } : null;
  }

  // The Sala de escucha's demos (#372): each cumbia style, cuarteto, chacarera and zamba (simulator/listening.js),
  // rated 1 to 5 for the samples they played with (`samplesVersion`). The composer never reads them.
  async demoRatings(): Promise<{ samples: string; items: { genre: string; style: string | null; rating: number; ratedAt: number }[] }> {
    const samples = samplesVersion();
    const rows = await this.#demos.list(samples);
    return { samples, items: rows.map((r) => ({ genre: r.genre, style: r.style || null, rating: r.rating, ratedAt: r.rated_at })) };
  }

  // 1 to 5, or null to clear it, for a demo of the list; the old rating, for the audit.
  async rateDemo(genre: unknown, style: unknown, rating: unknown, now = Date.now()): Promise<{ genre: string; style: string | null; old: number | null; rating: number | null; samples: string }> {
    if (rating !== null && !(RATINGS as readonly unknown[]).includes(rating)) throw new RangeError("rating: an integer from 1 to 5, or null");
    const g = String(genre);
    const s = style === null || style === undefined || style === "" ? null : String(style);
    if (!DEMOS.some(([dg, ds]) => dg === g && ds === s)) throw new RangeError("no such demo");
    const samples = samplesVersion();
    const old = await this.#demos.rate(g, s ?? "", samples, rating as number | null, now);
    return { genre: g, style: s, old, rating: rating as number | null, samples };
  }

  // The best-rated (4 or 5) and the worst-rated (1 or 2) sheets of a genre and vibe with their bpm, `limit` of
  // each, for the composer (controller/composer.ts ratedInput). A genre with styles learns only from the style
  // that plays (the sheet's own `style`; none is the genre's first): a villera track teaches nothing to clásica.
  async ratedSheets(genre: string, vibe: string, style?: string, limit = 3): Promise<RatedSheets> {
    const read = (rows: { sheet: unknown; bpm: number }[]) => rows.map((r) => ({ sheet: parse(r.sheet), bpm: r.bpm }));
    const playing: string | null = genres.playing(genre, style);
    const first: string | null = genres.playing(genre, undefined);
    const only = playing && first ? { style: playing, first } : undefined;
    const [best, worst] = [await this.#tracks.rated(genre, vibe, { min: 4, limit, only }), await this.#tracks.rated(genre, vibe, { max: 2, limit, only })];
    return { best: read(best), worst: read(worst) };
  }

  // The repertoire (#333, controller/composer.ts): the stored sheets that may replay for a block, with the style
  // rule of ratedSheets (a villera track never replays for clásica) and exactly the block's profile (null: none).
  // A broken stored sheet is skipped here; the composer validates the rest before any plays.
  async repertoire(q: { genre: string; style?: string; vibe: string; profile: string | null; minRating: number; since: number; limit: number }): Promise<{ id: number; sheet: any }[]> {
    const playing: string | null = genres.playing(q.genre, q.style);
    const first: string | null = genres.playing(q.genre, undefined);
    const only = playing && first ? { style: playing, first } : undefined;
    const rows = await this.#tracks.repertoire(q.genre, q.vibe, { profile: q.profile, min: q.minRating, since: q.since, limit: Math.max(0, Math.round(q.limit)), only });
    return rows.flatMap((r) => {
      try {
        const sheet = parse(r.sheet);
        return sheet && typeof sheet === "object" ? [{ id: r.id, sheet }] : [];
      } catch {
        return [];
      }
    });
  }

  // A replay from the repertoire, kept as a play of the original track; false when there is no such track.
  async recordReplay(trackId: number, p: { at: number; number: number; block?: number | null }): Promise<boolean> {
    if (!Number.isSafeInteger(trackId) || trackId < 1) return false;
    return this.#tracks.recordPlay({ trackId, playedAt: p.at, day: argentinaDate(p.at), number: Math.max(0, Math.round(num(p.number))), block: intOrNull(p.block) });
  }

  // ---- retention, size and backups -------------------------------------------------------------------

  // Deletes what is older than each window (whole Argentina days), strips the chat-derived request labels from
  // rounds and daily summaries older than CHAT_DERIVED_DAYS (their counts and costs stay), and returns how many rows
  // went (and how many lost their labels). Only the running station's rows; autovacuum gives the space back.
  async prune(retention: Retention, now = Date.now()): Promise<{ rounds: number; security: number; audit: number; daily: number; uncovered: number; reviews: number; tracks: number; labels: number }> {
    const cutoff = (days: number) => dayStart(argentinaDate(now)) - days * DAY_MS;
    return {
      rounds: (await this.#rounds.deleteBefore(cutoff(retention.roundsDays))) + (await this.#calls.deleteBefore(cutoff(retention.roundsDays))),
      security: await this.security.deleteBefore(cutoff(retention.securityDays)),
      audit: await this.#audit.deleteBefore(cutoff(retention.auditDays)),
      daily: await this.#daily.deleteBefore(argentinaDate(cutoff(retention.roundsDays) + 3_600_000)),
      uncovered: await this.#uncovered.deleteBefore(argentinaDate(cutoff(CHAT_DERIVED_DAYS) + 3_600_000)),
      reviews: await this.#reviews.deleteBefore(cutoff(Math.min(retention.reviewDays ?? CHAT_DERIVED_DAYS, CHAT_DERIVED_DAYS))),
      tracks: await this.#tracks.deleteBefore(cutoff(retention.roundsDays)), // no YouTube data: kept like the call records
      labels:
        (await this.#rounds.clearLabelsBefore(cutoff(CHAT_DERIVED_DAYS))) +
        (await this.#daily.clearRequestsBefore(argentinaDate(cutoff(CHAT_DERIVED_DAYS) + 3_600_000))),
    };
  }

  // The database's size; over warnMb, one db_size security event per Argentina day.
  async checkSize(warnMb: number, now = Date.now()): Promise<{ bytes: number; warnMb: number; over: boolean }> {
    const bytes = await this.size();
    const over = bytes > warnMb * MB;
    if (over && !(await this.security.happenedOn(argentinaDate(now), "db_size"))) {
      await this.security.record({ at: now, type: "db_size", details: { bytes, warnMb } });
    }
    return { bytes, warnMb, over };
  }

  // A copy of the station's records to dir/diluxone-YYYY-MM-DD-HHMMSS.jsonl.gz (Argentina time): one JSON line per row,
  // {"table", "row"}, the same rows as an export (controller/store/dump.ts). It keeps the newest `keep`, none from
  // `keep` or more days ago. Security events hold handles (30 days at most, YouTube API data rules): the copy keeps
  // only the last 30 − keep days of them, so none is older than 30 days while the copy exists. `upload` is the hook
  // for the off-site copy (Azure Blob, iteration 2).
  async backup(o: { dir: string; keep: number; at?: number; upload?: (file: string) => Promise<void> }): Promise<Backup> {
    const at = o.at ?? Date.now();
    const stamp = argentinaTime(at).replace(" ", "-").replace(/:/g, "");
    const file = path.join(o.dir, `diluxone-${stamp}.jsonl.gz`);
    // Written under a temporary name first: a failure never leaves a half copy among the backups.
    const tmp = `${file}.tmp`;
    const before = at - Math.max(0, SECURITY_MAX_DAYS - o.keep) * DAY_MS;
    try {
      fs.mkdirSync(o.dir, { recursive: true });
      const lines: string[] = [];
      const dump = await dumpStation(this.db, this.station);
      for (const table of STATION_TABLES) {
        for (const row of dump[table]) {
          if (table === "security_events" && Number(row.at) < before) continue;
          lines.push(JSON.stringify({ table, row }));
        }
      }
      fs.writeFileSync(tmp, zlib.gzipSync(lines.join("\n") + (lines.length ? "\n" : "")), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (err) {
      fs.rmSync(tmp, { force: true, recursive: true });
      throw err;
    }
    const backups = fs.readdirSync(o.dir).filter((f) => BACKUP_FILE.test(f)).sort();
    const expired = `diluxone-${argentinaDate(at - o.keep * DAY_MS)}-999999`; // by Argentina day: the daily job's hour varies
    for (const old of backups.slice(0, Math.max(0, backups.length - o.keep))) fs.rmSync(path.join(o.dir, old));
    for (const old of backups.slice(Math.max(0, backups.length - o.keep))) if (old < expired) fs.rmSync(path.join(o.dir, old));
    this.#lastBackup = { file, at, bytes: fs.statSync(file).size };
    await o.upload?.(file);
    return this.#lastBackup;
  }

  lastBackup(): Backup | null {
    return this.#lastBackup;
  }

  // The daily one: only when there is no backup of today (Argentina) in dir yet, so restarts don't pile them up.
  async dailyBackup(o: { dir: string; keep: number; now?: number; upload?: (file: string) => Promise<void> }): Promise<Backup | null> {
    const now = o.now ?? Date.now();
    const today = argentinaDate(now);
    if (fs.existsSync(o.dir) && fs.readdirSync(o.dir).some((f) => f.startsWith(`diluxone-${today}-`) && BACKUP_FILE.test(f))) return null;
    return this.backup({ dir: o.dir, keep: o.keep, at: now, upload: o.upload });
  }

  size(): Promise<number> {
    return sizeOnDisk(this.db);
  }
}

// A backup's name, and how to read one back (a restore, or a test): its rows per table.
export const BACKUP_FILE = /^diluxone-\d{4}-\d{2}-\d{2}-\d{6}\.jsonl\.gz$/;
export function readBackup(file: string): Record<string, Record<string, unknown>[]> {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const line of zlib.gunzipSync(fs.readFileSync(file)).toString("utf8").split("\n")) {
    if (!line) continue;
    const { table, row } = JSON.parse(line);
    (out[table] ??= []).push(row);
  }
  return out;
}
