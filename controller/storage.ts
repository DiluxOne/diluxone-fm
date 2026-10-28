// Everything the radio keeps for later, in one SQLite file (FM_DATA_DIR/diluxone.db; /var/lib/diluxone on the
// VM): one row per round, the daily summary, security events, the admin audit log and every track that played
// (with its sheet and rating, for the Listening room and the composer). Rounds and tracks keep numbers and
// normalized labels only, never chat text or authors; only security events keep an author and an excerpt of the
// offending text (200 characters at most). The control center's settings stay in their JSON file
// (controller/settings.ts): small, read at start, and easy to inspect or restore by hand.
// This file holds the rules; the SQL is in controller/store/*.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { argentinaTime, DATE, DAY_MS, dayStart, paging, parseRange, type Page, type PageQuery } from "./dates.ts";
import { SecurityLog, toCsv } from "./security.ts";
import { backupTo, maintain, openDatabase, sizeOnDisk, version as dbVersion, type Db } from "./store/db.ts";
import { computeCosts, type CallRow, type CostsReport } from "./costs.ts";
import type { Billing } from "./engine-settings.ts";
import type { Settings } from "./settings.ts";
import { AuditRepo, BACKLOG_STATUSES, BacklogRepo, CallsRepo, DailyRepo, ReviewsRepo, RoundsRepo, SecurityRepo, TracksRepo, UncoveredRepo, type BacklogRow, type ReviewRow, type UncoveredRow } from "./store/repos.ts";
import { argentinaDate, emptyDay, requestLabel, type DayStats } from "./usage.ts";

const sheets = createRequire(import.meta.url)("../scene/sheet.js");
const catalog = createRequire(import.meta.url)("../scene/catalog.js");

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

// A track that played, as the controller reports it (controller/controller.ts newTrack). Only enum values, numbers,
// the brain-written title and the sheet: nothing from the chat but the vote counts per value.
export type TrackInput = {
  at: number;
  number: number;
  title: string;
  genre: string;
  vibe: string;
  bpm: number;
  profile?: string | null; // the artist-style profile id (presets/artists), internal, never on air
  source: "claude" | "procedural";
  engine?: string | null;
  model?: string | null;
  brief?: Record<string, unknown>; // the composer's input without `previous` and `references`
  round?: number | null; // the round that asked for it; null for the timer or the autopilot
  votes?: Record<string, Record<string, number>>; // { genre: { cumbia: 4 }, vibe: { chill: 2 } }
  costUsd?: number;
  sheet: Record<string, any>;
};
// A track as the Listening room reads it. `style` is the sheet's musical summary.
export type TrackRow = {
  id: number; at: number; time: string; day: string; number: number; title: string; genre: string; vibe: string; bpm: number;
  profile: string | null; source: "claude" | "procedural"; engine: string | null; model: string | null; brief: Record<string, unknown>;
  round: number | null; votes: Record<string, Record<string, number>>; costUsd: number;
  style: { key: string; mode: string; progression: string; grooves: number[]; instruments: Record<string, string> };
  rating: number | null; ratedAt: number | null;
};
// The composer's references and traits to avoid (controller/composer.ts, scene/sheet.js generate).
export type Trait = { key: string; mode: string; progression: string; grooves: number[]; instruments: Record<string, string> };
export type Ratings = { references: (Trait & { title: string; motif: string; bpm: number })[]; avoid: Trait[] };
const RATED_KEPT = 3;
const ENGINES = ["claude-code", "api"];
const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const VOTE_VALUES: Record<string, string[]> = { genre: catalog.GENRES, vibe: catalog.VIBES, bpm: ["up", "down"] };
const BRIEF_NUMBERS = ["bpm", "target_bars"];
const CONTROLS = ["creativity", "repetition", "complexity", "surprises"];
const TITLE_MAX = 80;

// The vote as counts per known value only.
function cleanVotes(v: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [field, values] of Object.entries(VOTE_VALUES)) {
    const counts = (v as any)?.[field];
    if (!counts || typeof counts !== "object") continue;
    const kept = Object.fromEntries(Object.entries(counts).filter(([k, n]) => values.includes(k) && Number.isFinite(n) && (n as number) > 0).map(([k, n]) => [k, Math.round(n as number)]));
    if (Object.keys(kept).length) out[field] = kept;
  }
  return out;
}

// The brief: the genre and vibe, numbers, the creative controls and the title hint without handles.
function cleanBrief(b: any): Record<string, unknown> {
  if (!b || typeof b !== "object") return {};
  const out: Record<string, unknown> = {};
  if (catalog.GENRES.includes(b.genre)) out.genre = b.genre;
  if (catalog.VIBES.includes(b.vibe)) out.vibe = b.vibe;
  for (const k of BRIEF_NUMBERS) if (Number.isFinite(b[k])) out[k] = b[k];
  if (b.controls && typeof b.controls === "object") out.controls = Object.fromEntries(CONTROLS.filter((k) => Number.isFinite(b.controls[k])).map((k) => [k, b.controls[k]]));
  if (typeof b.title_hint === "string" && stripHandles(b.title_hint)) out.title_hint = stripHandles(b.title_hint).slice(0, TITLE_MAX);
  return out;
}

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
      messages: r.accepted.length + r.dropped.length + r.greetings.length,
      valid: r.accepted.length,
      greetings: r.greetings.length,
      filtered: r.dropped.length,
      filteredBy: json(filteredBy),
      groups: json(groups),
      decision: decision ? json(decision) : null,
      errors: json(r.errors || []),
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

  // ---- tracks: the Listening room (Administración > Sala de escucha) --------------------------------------

  recordTrack(t: TrackInput): number {
    if (!catalog.GENRES.includes(t.genre) || !catalog.VIBES.includes(t.vibe)) throw new RangeError("genre and vibe: one of the catalog's");
    const title = stripHandles(String(t.title || "")).slice(0, TITLE_MAX) || "—";
    return this.#tracks.insert({
      at: t.at,
      day: argentinaDate(t.at),
      number: Math.max(0, Math.round(num(t.number))),
      title,
      genre: t.genre,
      vibe: t.vibe,
      bpm: Math.round(num(t.bpm)),
      profile: typeof t.profile === "string" && PROFILE_ID.test(t.profile) ? t.profile : null,
      source: t.source === "claude" ? "claude" : "procedural",
      engine: t.engine && ENGINES.includes(t.engine) ? t.engine : null,
      model: typeof t.model === "string" && t.model ? t.model.slice(0, 80) : null,
      brief: json(cleanBrief(t.brief)),
      round: Number.isInteger(t.round) ? (t.round as number) : null,
      votes: json(cleanVotes(t.votes)),
      costUsd: num(t.costUsd),
      sheet: json({ ...t.sheet, title: stripHandles(String(t.sheet?.title || "")) || title }),
    });
  }

  #trackRow(r: any): TrackRow {
    const { title: _t, motif: _m, ...style } = sheets.summary(JSON.parse(r.sheet));
    return {
      id: r.id, at: r.at, time: argentinaTime(r.at), day: r.day, number: r.number, title: r.title, genre: r.genre, vibe: r.vibe, bpm: r.bpm,
      profile: r.profile, source: r.source, engine: r.engine, model: r.model, brief: parse(r.brief), round: r.round, votes: parse(r.votes),
      costUsd: r.cost_usd, style, rating: r.rating, ratedAt: r.rated_at,
    };
  }

  // Every track that played, newest first.
  tracks(q: { page?: number | string; pageSize?: number | string }): { page: number; pageSize: number; total: number; items: TrackRow[] } {
    const { page, pageSize, offset } = paging(q);
    return { page, pageSize, total: this.#tracks.count(), items: this.#tracks.page({ limit: pageSize, offset }).map((r) => this.#trackRow(r)) };
  }

  track(id: number): TrackRow | null {
    const row = this.#tracks.get(id);
    return row ? this.#trackRow(row) : null;
  }

  // An admin's rating, 1 to 5, or null to clear it. Returns the rating before and after, or null when there is no
  // such track; anything else is a RangeError.
  rateTrack(id: unknown, rating: unknown, now = Date.now()): { before: number | null; after: number | null } | null {
    if (!Number.isInteger(id) || (id as number) < 1) throw new RangeError("id: a track id");
    if (rating !== null && !(Number.isInteger(rating) && (rating as number) >= 1 && (rating as number) <= 5)) throw new RangeError("rating: an integer from 1 to 5, or null");
    const row = this.#tracks.get(id as number);
    if (!row) return null;
    this.#tracks.rate(id as number, rating as number | null, now);
    return { before: row.rating, after: rating as number | null };
  }

  // What the composer learns for one genre and vibe: up to 3 sheets rated 4 or 5 (the best first) as references,
  // and the traits of up to 3 rated 1 or 2 (the worst first) to avoid.
  trackRatings(genre: string, vibe: string): Ratings {
    const { best, worst } = this.#tracks.rated(genre, vibe, { best: 4, worst: 2, limit: RATED_KEPT });
    return {
      references: best.map((r) => ({ ...sheets.summary(JSON.parse(r.sheet)), bpm: r.bpm })),
      avoid: worst.map((r) => {
        const { key, mode, progression, grooves, instruments } = sheets.summary(JSON.parse(r.sheet));
        return { key, mode, progression, grooves, instruments };
      }),
    };
  }

  // The sheet as it played, for the Listening room's player.
  trackSheet(id: number): Record<string, unknown> | null {
    const row = this.#tracks.get(id);
    return row ? JSON.parse(row.sheet) : null;
  }

  // ---- retention, size and backups -------------------------------------------------------------------

  // Deletes what is older than each window (whole Argentina days), strips the chat-derived request labels from
  // rounds and daily summaries older than CHAT_DERIVED_DAYS (their counts and costs stay), gives the space back,
  // and returns how many rows went (and how many lost their labels).
  prune(retention: Retention, now = Date.now()): { rounds: number; security: number; audit: number; daily: number; uncovered: number; reviews: number; labels: number } {
    const cutoff = (days: number) => dayStart(argentinaDate(now)) - days * DAY_MS;
    const removed = {
      rounds: this.#rounds.deleteBefore(cutoff(retention.roundsDays)) + this.#calls.deleteBefore(cutoff(retention.roundsDays)) + this.#tracks.deleteBefore(cutoff(retention.roundsDays)),
      security: this.security.deleteBefore(cutoff(retention.securityDays)),
      audit: this.#audit.deleteBefore(cutoff(retention.auditDays)),
      daily: this.#daily.deleteBefore(argentinaDate(cutoff(retention.roundsDays) + 3_600_000)),
      uncovered: this.#uncovered.deleteBefore(argentinaDate(cutoff(CHAT_DERIVED_DAYS) + 3_600_000)),
      reviews: this.#reviews.deleteBefore(cutoff(Math.min(retention.reviewDays ?? CHAT_DERIVED_DAYS, CHAT_DERIVED_DAYS))),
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

  // An online copy to dir/diluxone-YYYY-MM-DD-HHMMSS.db (Argentina time), keeping the newest `keep`. `upload`
  // is the hook for the off-site copy (Azure Blob, iteration 2).
  async backup(o: { dir: string; keep: number; at?: number; upload?: (file: string) => Promise<void> }): Promise<Backup> {
    const at = o.at ?? Date.now();
    const stamp = argentinaTime(at).replace(" ", "-").replace(/:/g, "");
    const file = path.join(o.dir, `diluxone-${stamp}.db`);
    await backupTo(this.db, file);
    const backups = fs.readdirSync(o.dir).filter((f) => /^diluxone-\d{4}-\d{2}-\d{2}-\d{6}\.db$/.test(f)).sort();
    for (const old of backups.slice(0, Math.max(0, backups.length - o.keep))) fs.rmSync(path.join(o.dir, old));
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
