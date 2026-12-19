// Everything the radio keeps for later, in one SQLite file (FM_DATA_DIR/diluxone.db, on the data volume
// that controller/paths.ts names): one row per round, the daily summary, security events and the admin audit log. Rounds keep numbers and
// normalized labels only, never chat text or authors; only security events keep an author and an excerpt of the
// offending text (200 characters at most). The control center's settings stay in their JSON file
// (controller/settings.ts): small, read at start, and easy to inspect or restore by hand.
// This file holds the rules; the SQL is in controller/store/*.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { argentinaTime, DATE, DAY_MS, dayStart, paging, parseRange, type Page, type PageQuery } from "./dates.ts";
import { SecurityLog, toCsv } from "./security.ts";
import { backupTo, maintain, openDatabase, pruneBackupCopy, sizeOnDisk, version as dbVersion, type Db } from "./store/db.ts";
import { callCost, computeCosts, type CallRow, type CostsReport } from "./costs.ts";
import type { Billing } from "./engine-settings.ts";
import type { Settings } from "./settings.ts";
import { announcementCounts, type AnnouncementCounts } from "./announcements.ts";
import { AuditRepo, BACKLOG_STATUSES, BacklogRepo, CallsRepo, DailyRepo, ReviewsRepo, RoundsRepo, SecurityRepo, TracksRepo, UncoveredRepo, type BacklogRow, type ReviewRow, type UncoveredRow } from "./store/repos.ts";
import catalog from "../scene/catalog.js";
import genres from "../scene/genres.js";
import sheets from "../scene/sheet.js";
import { argentinaDate, emptyDay, requestLabel, type DayStats } from "./usage.ts";

export { MIGRATIONS } from "./store/db.ts";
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
  announcements?: AnnouncementCounts; // the vote announcements since the previous pass (#518): counts only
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
  announcements: AnnouncementCounts | null; // null for a pass with none, and for older records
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
function styleOf(sheet: string): TrackStyle | null {
  try {
    const { key, mode, progression, grooves, instruments } = sheets.summary(JSON.parse(sheet));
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


export class Storage {
  readonly db: Db;
  readonly file: string;
  readonly security: SecurityLog;
  #rounds: RoundsRepo;
  #audit: AuditRepo;
  #daily: DailyRepo;
  #calls: CallsRepo;
  #uncovered: UncoveredRepo;
  #backlog: BacklogRepo;
  #reviews: ReviewsRepo;
  #tracks: TracksRepo;
  #lastBackup: Backup | null = null;

  private constructor(file: string, db: Db) {
    this.file = file;
    this.db = db;
    this.security = new SecurityLog(new SecurityRepo(db));
    this.#rounds = new RoundsRepo(db);
    this.#audit = new AuditRepo(db);
    this.#daily = new DailyRepo(db);
    this.#calls = new CallsRepo(db);
    this.#uncovered = new UncoveredRepo(db);
    this.#backlog = new BacklogRepo(db);
    this.#reviews = new ReviewsRepo(db);
    this.#tracks = new TracksRepo(db);
  }

  static open(file: string): Storage {
    return new Storage(file, openDatabase(file));
  }

  version(): number {
    return dbVersion(this.db);
  }

  close(): void {
    this.db.close();
  }

  // ---- rounds ----------------------------------------------------------------------------------------

  recordRound(r: RoundRecord): number {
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
      announcements: r.announcements ? json(announcementCounts(r.announcements)) : null,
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
      announcements: row.announcements ? parse(row.announcements) : null,
    };
  }

  rounds(q: PageQuery & { outcome?: string; q?: string }, now = Date.now()): Page<RoundRecord> {
    const range = parseRange(q, now);
    if (q.outcome && !(OUTCOMES as readonly string[]).includes(q.outcome)) throw new RangeError(`outcome: one of ${OUTCOMES.join(", ")}`);
    const { page, pageSize, offset } = paging(q);
    const filter = { ...range, outcome: (q.outcome as RoundRecord["outcome"]) || null, text: q.q ? q.q.slice(0, 100) : null };
    return {
      from: range.from, to: range.to, page, pageSize,
      total: this.#rounds.count(filter),
      items: this.#rounds.list(filter, { limit: pageSize, offset }).map((r) => this.#roundRow(r)),
    };
  }

  round(id: number): RoundRecord | null {
    const row = this.#rounds.get(id);
    return row ? this.#roundRow(row) : null;
  }

  // ---- per-day stats (the daily summary, plus security counts) --------------------------------------

  // Every day of the range (empty days with zeros), the totals, and the top requests of the whole range.
  stats(q: { from?: string; to?: string; month?: string }, now = Date.now()): { from: string; to: string; days: StatsDay[]; totals: Omit<StatsDay, "date">; top: { label: string; votes: number }[] } {
    const range = parseRange(q, now);
    const security = new Map<string, StatsDay["security"]>();
    for (const e of this.security.countsByDay(range)) {
      const s = security.get(e.day) || { total: 0, bySeverity: {}, byType: {} };
      s.total += e.n;
      s.byType[e.type] = (s.byType[e.type] || 0) + e.n;
      s.bySeverity[e.severity] = (s.bySeverity[e.severity] || 0) + e.n;
      security.set(e.day, s);
    }
    const store = this.dailyStore();
    const days: StatsDay[] = [];
    for (let t = range.startMs; t < range.endMs; t += DAY_MS) {
      const date = argentinaDate(t + 3_600_000);
      const saved = store.load(date);
      days.push({ ...emptyDay(date), ...(saved || {}), date, security: security.get(date) || { total: 0, bySeverity: {}, byType: {} } });
    }
    const totals = sumDays(days);
    const top = Object.entries((totals.requests || {}) as Record<string, number>)
      .map(([label, votes]) => ({ label, votes }))
      .sort((a, b) => b.votes - a.votes || a.label.localeCompare(b.label))
      .slice(0, 10);
    return { from: range.from, to: range.to, days, totals, top };
  }

  // ---- daily summary (controller/usage.ts) -----------------------------------------------------------

  dailyStore() {
    const daily = this.#daily;
    return {
      load(date: string): DayStats | null {
        const data = daily.load(date);
        return data ? JSON.parse(data) : null;
      },
      save(day: DayStats): void {
        daily.save(day.date, JSON.stringify(day));
      },
    };
  }

  // The JSON files the daily summary used before (FM_DATA_DIR/stats/YYYY-MM-DD.json): imported once, never overwritten.
  importStatsDir(dir: string): number {
    if (!fs.existsSync(dir)) return 0;
    let imported = 0;
    for (const name of fs.readdirSync(dir)) {
      const date = name.replace(/\.json$/, "");
      if (!DATE.test(date) || !name.endsWith(".json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (this.#daily.insertIfMissing(date, JSON.stringify({ ...data, date }))) imported++;
      } catch {
        // A broken file is skipped; the day starts over in SQLite.
      }
    }
    return imported;
  }

  // ---- Claude calls and costs ----------------------------------------------------------------------

  recordCall(c: Omit<CallRow, "day">): number {
    return this.#calls.insert({ ...c, day: argentinaDate(c.at), ok: c.ok ? 1 : 0, usageLimit: c.usageLimit ? 1 : 0 });
  }

  calls(window: { startMs: number; endMs: number }): CallRow[] {
    return this.#calls.between(window).map((r) => ({
      at: r.at, day: r.day, kind: r.kind, model: r.model, engine: r.engine, billing: r.billing, durationMs: r.duration_ms,
      inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheCreationTokens: r.cache_creation_tokens,
      costUsd: r.cost_usd, ok: Boolean(r.ok), usageLimit: Boolean(r.usage_limit),
    }));
  }

  // Inicio's average per track: today's successful composer calls (Argentina day), how many and what they cost,
  // priced with callCost like the Costs view. A failed call composed no track (the generator wrote that sheet).
  composerToday(now = Date.now()): { tracks: number; costUsd: number } {
    const startMs = dayStart(argentinaDate(now));
    const calls = this.calls({ startMs, endMs: startMs + DAY_MS }).filter((c) => c.kind === "composer" && c.ok);
    return { tracks: calls.length, costUsd: calls.reduce((sum, c) => sum + callCost(c), 0) };
  }

  costs(q: { from?: string; to?: string; month?: string }, settings: Settings, billing: Billing, now = Date.now()): CostsReport {
    return computeCosts(this, settings, billing, q, now);
  }

  // ---- admin audit -----------------------------------------------------------------------------------

  audit(e: AuditEntry): AuditRow {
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
    const id = this.#audit.insert(row);
    return { id, at, time: argentinaTime(at), actor: row.actor, action: row.action, target: row.target, ip: row.ip, details: e.details || {} };
  }

  auditPage(q: PageQuery & { actor?: string; action?: string }, now = Date.now()): Page<AuditRow> {
    const range = parseRange(q, now);
    const { page, pageSize, offset } = paging(q);
    const filter = { ...range, actor: q.actor || null, action: q.action || null };
    return {
      from: range.from, to: range.to, page, pageSize,
      total: this.#audit.count(filter),
      items: this.#audit.list(filter, { limit: pageSize, offset }).map((r) => ({
        id: r.id, at: r.at, time: argentinaTime(r.at), actor: r.actor, action: r.action, target: r.target, ip: r.ip, details: parse(r.details),
      })),
    };
  }

  // ---- requests we don't cover (artists, songs, styles), and the catalog backlog --------------------------

  // From a round's report: one count per name and day, with up to 2 example texts without handles.
  recordUncovered(r: { at: number; uncovered?: { kind: string; name: string; mapped_to: string | null; votes: number; example?: string }[] }): void {
    const day = argentinaDate(r.at);
    for (const u of r.uncovered || []) {
      const key = uncoveredKey(u.name);
      if (!key || !UNCOVERED_KINDS.includes(u.kind)) continue;
      const example = u.example ? stripHandles(u.example).slice(0, 120) || null : null;
      this.#uncovered.add({ day, at: r.at, kind: u.kind, key, name: stripHandles(u.name).slice(0, 60), mappedTo: u.mapped_to, count: Math.max(1, Math.round(num(u.votes))), example });
    }
  }

  uncovered(q: PageQuery, now = Date.now()): { from: string; to: string; items: UncoveredRow[] } {
    const range = parseRange(q, now);
    return { from: range.from, to: range.to, items: this.#uncovered.ranking(range, UNCOVERED_SHOWN) };
  }

  uncoveredCsv(q: PageQuery, now = Date.now()): string {
    const { items } = this.uncovered(q, now);
    return toCsv([["tipo", "nombre", "pedidos", "se_toco", "primera_vez", "ultima_vez", "ejemplos"], ...items.map((u) => [u.kind, u.name, u.count, u.mappedTo || "", argentinaTime(u.firstAt), argentinaTime(u.lastAt), u.examples.join(" | ")])]);
  }

  // Into the backlog: the name, its kind and every count still on record. Nothing about who asked.
  promoteUncovered(kind: string, name: string, now = Date.now()): BacklogRow {
    const key = uncoveredKey(name);
    if (!key || !UNCOVERED_KINDS.includes(kind)) throw new RangeError("kind and name are required");
    const id = this.#backlog.upsert(kind, key, stripHandles(name).slice(0, 60), this.#uncovered.total(kind, key), now);
    return this.#backlog.list().find((b) => b.id === id)!;
  }

  backlog(): BacklogRow[] {
    return this.#backlog.list();
  }

  setBacklogStatus(id: number, status: string, now = Date.now()): boolean {
    if (!(BACKLOG_STATUSES as readonly string[]).includes(status)) throw new RangeError(`status: one of ${BACKLOG_STATUSES.join(", ")}`);
    return this.#backlog.setStatus(id, status, now);
  }

  // ---- "Lo entendió mal": cases for the golden dataset -------------------------------------------------

  // A message an admin marked as misunderstood: its text (handles stripped), what the radio understood and what
  // it should have been. Only while settings.review is on; never the author.
  addReview(r: { at: number; text: string; understood: unknown; expected: Expectation; note?: string }): ReviewRow {
    const text = stripHandles(String(r.text || "")).slice(0, REVIEW_TEXT_MAX);
    if (!text) throw new RangeError("text: the message is required");
    const expected = cleanExpectation(r.expected);
    const id = this.#reviews.insert({ at: r.at, day: argentinaDate(r.at), text, understood: json(r.understood ?? {}), expected: json(expected), note: r.note ? String(r.note).slice(0, 200) : null });
    return this.#reviews.list(REVIEWS_SHOWN).find((x) => x.id === id)!;
  }

  reviews(): ReviewRow[] {
    return this.#reviews.list(REVIEWS_SHOWN);
  }

  deleteReview(id: number): boolean {
    return this.#reviews.delete(id);
  }

  // The cases as golden-dataset lines (tests/understanding/cases.jsonl): { id, text, expect, tags }.
  reviewsJsonl(): string {
    return this.#reviews
      .list(REVIEWS_SHOWN)
      .reverse()
      .map((r) => JSON.stringify({ id: `r${r.id}`, text: r.text, expect: r.expected, tags: ["review"], ...(r.note && { note: r.note }) }))
      .join("\n");
  }

  // ---- the Listening room: every track that played, and its rating -------------------------------------

  // Only enum values, numbers and brain-written texts without handles: never chat text or authors.
  recordTrack(t: TrackInput): number {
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
  recordLibraryTrack(t: { at: number; number: number; libraryId: string; genre: string; vibe: string; bpm: number; title: string; block?: number | null; round?: number | null; votes?: unknown }): number {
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
  libraryPlays(since: number): { id: string; at: number; block: number | null }[] {
    return this.#tracks.libraryPlays(since);
  }
  libraryIdOf(id: number): string | null {
    return Number.isInteger(id) ? this.#tracks.libraryIdOf(id) : null;
  }

  tracks(q: { page?: number | string; pageSize?: number | string }): TrackPage {
    const { page, pageSize, offset } = paging(q);
    return {
      page, pageSize,
      total: this.#tracks.count(),
      items: this.#tracks.list({ limit: pageSize, offset }).map((r) => ({
        id: r.id, at: r.played_at, time: argentinaTime(r.played_at), number: r.number, title: r.title, genre: r.genre, vibe: r.vibe, bpm: r.bpm,
        style: styleOf(r.sheet), profile: r.profile, source: r.source, engine: r.engine, model: r.model, brief: parse(r.brief),
        round: r.round, block: r.block, votes: parse(r.votes), costUsd: r.cost_usd, rating: r.rating, ratedAt: r.rated_at,
        plays: r.plays, lastPlayedAt: r.last_played_at, ...(r.library_id && { libraryId: r.library_id }),
      })),
    };
  }

  trackSheet(id: number): Record<string, unknown> | null {
    if (this.#tracks.libraryIdOf(id)) return null; // a library track has no sheet: its player is the recording
    const sheet = this.#tracks.sheet(id);
    return sheet ? JSON.parse(sheet) : null;
  }

  // 1 to 5, or null to clear it. The old rating, for the audit; null when there is no such track.
  rateTrack(id: number, rating: unknown, now = Date.now()): { id: number; old: number | null; rating: number | null } | null {
    if (rating !== null && !(RATINGS as readonly unknown[]).includes(rating)) throw new RangeError("rating: an integer from 1 to 5, or null");
    if (!Number.isInteger(id) || id < 1) return null;
    const r = this.#tracks.rate(id, rating as number | null, now);
    return r ? { id, old: r.old, rating: rating as number | null } : null;
  }

  // The Sala de escucha's demos (#372): each cumbia style, cuarteto, chacarera and zamba (simulator/listening.js),
  // rated 1 to 5 for the samples they played with (`samplesVersion`). The composer never reads them.
  demoRatings(): { samples: string; items: { genre: string; style: string | null; rating: number; ratedAt: number }[] } {
    const samples = samplesVersion();
    const rows = this.db.prepare("SELECT genre, style, rating, rated_at FROM demo_ratings WHERE samples = ? ORDER BY genre, style").all(samples) as { genre: string; style: string; rating: number; rated_at: number }[];
    return { samples, items: rows.map((r) => ({ genre: r.genre, style: r.style || null, rating: r.rating, ratedAt: r.rated_at })) };
  }

  // 1 to 5, or null to clear it, for a demo of the list; the old rating, for the audit.
  rateDemo(genre: unknown, style: unknown, rating: unknown, now = Date.now()): { genre: string; style: string | null; old: number | null; rating: number | null; samples: string } {
    if (rating !== null && !(RATINGS as readonly unknown[]).includes(rating)) throw new RangeError("rating: an integer from 1 to 5, or null");
    const g = String(genre);
    const s = style === null || style === undefined || style === "" ? null : String(style);
    if (!DEMOS.some(([dg, ds]) => dg === g && ds === s)) throw new RangeError("no such demo");
    const samples = samplesVersion();
    const key = s ?? "";
    const row = this.db.prepare("SELECT rating FROM demo_ratings WHERE genre = ? AND style = ? AND samples = ?").get(g, key, samples) as { rating: number } | undefined;
    if (rating === null) this.db.prepare("DELETE FROM demo_ratings WHERE genre = ? AND style = ? AND samples = ?").run(g, key, samples);
    else this.db.prepare("INSERT INTO demo_ratings (genre, style, samples, rating, rated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (genre, style, samples) DO UPDATE SET rating = excluded.rating, rated_at = excluded.rated_at").run(g, key, samples, rating, now);
    return { genre: g, style: s, old: row ? row.rating : null, rating: rating as number | null, samples };
  }

  // The best-rated (4 or 5) and the worst-rated (1 or 2) sheets of a genre and vibe with their bpm, `limit` of
  // each, for the composer (controller/composer.ts ratedInput). A genre with styles learns only from the style
  // that plays (the sheet's own `style`; none is the genre's first): a villera track teaches nothing to clásica.
  ratedSheets(genre: string, vibe: string, style?: string, limit = 3): RatedSheets {
    const read = (rows: { sheet: string; bpm: number }[]) => rows.map((r) => ({ sheet: JSON.parse(r.sheet), bpm: r.bpm }));
    const playing: string | null = genres.playing(genre, style);
    const first: string | null = genres.playing(genre, undefined);
    const only = playing && first ? { style: playing, first } : undefined;
    return { best: read(this.#tracks.rated(genre, vibe, { min: 4, limit, only })), worst: read(this.#tracks.rated(genre, vibe, { max: 2, limit, only })) };
  }

  // The repertoire (#333, controller/composer.ts): the stored sheets that may replay for a block, with the style
  // rule of ratedSheets (a villera track never replays for clásica) and exactly the block's profile (null: none).
  // A broken stored sheet is skipped here; the composer validates the rest before any plays.
  repertoire(q: { genre: string; style?: string; vibe: string; profile: string | null; minRating: number; since: number; limit: number }): { id: number; sheet: any }[] {
    const playing: string | null = genres.playing(q.genre, q.style);
    const first: string | null = genres.playing(q.genre, undefined);
    const only = playing && first ? { style: playing, first } : undefined;
    const rows = this.#tracks.repertoire(q.genre, q.vibe, { profile: q.profile, min: q.minRating, since: q.since, limit: Math.max(0, Math.round(q.limit)), only });
    return rows.flatMap((r) => {
      try {
        return [{ id: r.id, sheet: JSON.parse(r.sheet) }];
      } catch {
        return [];
      }
    });
  }

  // A replay from the repertoire, kept as a play of the original track; false when there is no such track.
  recordReplay(trackId: number, p: { at: number; number: number; block?: number | null }): boolean {
    if (!Number.isInteger(trackId) || trackId < 1) return false;
    return this.#tracks.recordPlay({ trackId, playedAt: p.at, day: argentinaDate(p.at), number: Math.max(0, Math.round(num(p.number))), block: intOrNull(p.block) });
  }

  // ---- retention, size and backups -------------------------------------------------------------------

  // Deletes what is older than each window (whole Argentina days), strips the chat-derived request labels from
  // rounds and daily summaries older than CHAT_DERIVED_DAYS (their counts and costs stay), gives the space back,
  // and returns how many rows went (and how many lost their labels).
  prune(retention: Retention, now = Date.now()): { rounds: number; security: number; audit: number; daily: number; uncovered: number; reviews: number; tracks: number; labels: number } {
    const cutoff = (days: number) => dayStart(argentinaDate(now)) - days * DAY_MS;
    const removed = {
      rounds: this.#rounds.deleteBefore(cutoff(retention.roundsDays)) + this.#calls.deleteBefore(cutoff(retention.roundsDays)),
      security: this.security.deleteBefore(cutoff(retention.securityDays)),
      audit: this.#audit.deleteBefore(cutoff(retention.auditDays)),
      daily: this.#daily.deleteBefore(argentinaDate(cutoff(retention.roundsDays) + 3_600_000)),
      uncovered: this.#uncovered.deleteBefore(argentinaDate(cutoff(CHAT_DERIVED_DAYS) + 3_600_000)),
      reviews: this.#reviews.deleteBefore(cutoff(Math.min(retention.reviewDays ?? CHAT_DERIVED_DAYS, CHAT_DERIVED_DAYS))),
      tracks: this.#tracks.deleteBefore(cutoff(retention.roundsDays)), // no YouTube data: kept like the call records
      labels:
        this.#rounds.clearLabelsBefore(cutoff(CHAT_DERIVED_DAYS)) +
        this.#daily.clearRequestsBefore(argentinaDate(cutoff(CHAT_DERIVED_DAYS) + 3_600_000)),
    };
    maintain(this.db);
    return removed;
  }

  // The file and its WAL on disk; over warnMb, one db_size security event per Argentina day.
  checkSize(warnMb: number, now = Date.now()): { bytes: number; warnMb: number; over: boolean } {
    const bytes = sizeOnDisk(this.file);
    const over = bytes > warnMb * MB;
    if (over && !this.security.happenedOn(argentinaDate(now), "db_size")) {
      this.security.record({ at: now, type: "db_size", details: { bytes, warnMb } });
    }
    return { bytes, warnMb, over };
  }

  // An online copy to dir/diluxone-YYYY-MM-DD-HHMMSS.db (Argentina time), keeping the newest `keep`, none from
  // `keep` or more days ago. Security events hold handles (30 days at most, YouTube API data rules): the copy
  // keeps only the last 30 − keep days of them, so none is older than 30 days while the copy exists. `upload`
  // is the hook for the off-site copy (Azure Blob, iteration 2); it gets the pruned copy.
  async backup(o: { dir: string; keep: number; at?: number; upload?: (file: string) => Promise<void> }): Promise<Backup> {
    const at = o.at ?? Date.now();
    const stamp = argentinaTime(at).replace(" ", "-").replace(/:/g, "");
    const file = path.join(o.dir, `diluxone-${stamp}.db`);
    // Pruned under a temporary name first: a failure never leaves an unpruned copy among the backups.
    const tmp = `${file}.tmp`;
    try {
      await backupTo(this.db, tmp);
      pruneBackupCopy(tmp, at - Math.max(0, SECURITY_MAX_DAYS - o.keep) * DAY_MS);
      fs.renameSync(tmp, file);
    } catch (err) {
      fs.rmSync(tmp, { force: true, recursive: true });
      throw err;
    }
    const backups = fs.readdirSync(o.dir).filter((f) => /^diluxone-\d{4}-\d{2}-\d{2}-\d{6}\.db$/.test(f)).sort();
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
    if (fs.existsSync(o.dir) && fs.readdirSync(o.dir).some((f) => f.startsWith(`diluxone-${today}-`))) return null;
    return this.backup({ dir: o.dir, keep: o.keep, at: now, upload: o.upload });
  }

  size(): number {
    return sizeOnDisk(this.file);
  }
}
