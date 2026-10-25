// Everything the radio keeps for later, in one SQLite file (FM_DATA_DIR/diluxone.db; /var/lib/diluxone on the
// VM) through Node's built-in node:sqlite: one row per round, the daily summary, security events and the admin
// audit log. Rounds keep numbers and normalized labels only, never chat text or authors; only security events
// keep an author and an excerpt of the offending text (200 characters at most). The control center's settings
// stay in their JSON file (controller/settings.ts): small, read at start, and easy to inspect or restore by hand.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { argentinaTime, DATE, DAY_MS, dayStart, paging, parseRange, type Page, type PageQuery } from "./dates.ts";
import { SecurityLog } from "./security.ts";
import { argentinaDate, requestLabel, type DayStats } from "./usage.ts";

export { parseRange } from "./dates.ts";

// Versioned schema changes, applied in order inside a transaction; PRAGMA user_version is the version.
export const MIGRATIONS: string[] = [
  `CREATE TABLE rounds (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     round INTEGER,
     skipped TEXT,
     mode TEXT NOT NULL,
     messages INTEGER NOT NULL,
     valid INTEGER NOT NULL,
     greetings INTEGER NOT NULL,
     filtered INTEGER NOT NULL,
     filtered_by TEXT NOT NULL,
     groups TEXT NOT NULL,
     decision TEXT,
     errors TEXT NOT NULL,
     brain_ms INTEGER,
     input_tokens INTEGER NOT NULL DEFAULT 0,
     output_tokens INTEGER NOT NULL DEFAULT 0,
     cache_read_tokens INTEGER NOT NULL DEFAULT 0,
     cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
     cost_usd REAL NOT NULL DEFAULT 0
   );
   CREATE INDEX rounds_at ON rounds (at);
   CREATE TABLE daily_stats (day TEXT PRIMARY KEY, data TEXT NOT NULL);
   CREATE TABLE security_events (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     type TEXT NOT NULL,
     severity TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
     author TEXT,
     excerpt TEXT,
     details TEXT NOT NULL DEFAULT '{}'
   );
   CREATE INDEX security_at ON security_events (at);
   CREATE INDEX security_type_at ON security_events (type, at);
   CREATE TABLE admin_audit (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     actor TEXT NOT NULL,
     action TEXT NOT NULL,
     target TEXT,
     ip TEXT,
     details TEXT NOT NULL DEFAULT '{}'
   );
   CREATE INDEX audit_at ON admin_audit (at);`,
];

export type Retention = { roundsDays: number; securityDays: number; auditDays: number };

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (s: unknown) => (typeof s === "string" ? JSON.parse(s) : s);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const stripHandles = (text: string) => text.replace(/@[\p{L}\p{N}_.-]+/gu, " ").replace(/\s+/g, " ").trim();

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

export type RoundRow = {
  id: number;
  at: number;
  time: string;
  day: string;
  round: number | null;
  skipped: string | null;
  mode: string;
  messages: number;
  valid: number;
  greetings: number;
  filtered: number;
  filteredBy: Record<string, number>;
  brainMs: number | null;
  costUsd: number;
  outcome: string;
};
export type RoundDetail = RoundRow & {
  groups: { label: string; votes: number; applied: boolean }[];
  decision: { scene: unknown; music: unknown; screen: string; trackTitle?: string } | null;
  errors: string[];
  tokens: { input: number; output: number; cacheRead: number; cacheCreation: number };
};

const SKIPPED: Record<string, string> = {
  "no-requests": "sin pedidos válidos",
  "hourly-cap": "tope de rondas por hora",
  "brain-off": "Claude apagado",
};

export type AuditEntry = { at?: number; actor: string; action: string; target?: string; ip?: string; details?: Record<string, unknown> };
export type AuditRow = { id: number; at: number; time: string; actor: string; action: string; target: string | null; ip: string | null; details: Record<string, unknown> };

const emptyCounts = () => ({
  rounds: 0, brainCalls: 0, brainErrors: 0, rejected: 0, skippedCap: 0, skippedOff: 0,
  messages: 0, valid: 0, greetings: 0, filtered: 0, filteredBy: {} as Record<string, number>,
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0, brainMs: 0,
  security: { total: 0, bySeverity: {} as Record<string, number>, byType: {} as Record<string, number> },
});
export type DayCounts = ReturnType<typeof emptyCounts>;

export class Storage {
  readonly db: DatabaseSync;
  readonly security: SecurityLog;

  private constructor(db: DatabaseSync) {
    this.db = db;
    this.security = new SecurityLog(db);
  }

  static open(file: string): Storage {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const storage = new Storage(db);
    storage.#migrate();
    return storage;
  }

  version(): number {
    return Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  }

  #migrate(): void {
    for (let v = this.version(); v < MIGRATIONS.length; v++) {
      this.db.exec("BEGIN");
      try {
        this.db.exec(MIGRATIONS[v]);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }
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
    const result = this.db
      .prepare(
        `INSERT INTO rounds (at, day, round, skipped, mode, messages, valid, greetings, filtered, filtered_by, groups, decision, errors,
           brain_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.at, argentinaDate(r.at), r.round ?? null, r.skipped ?? null, r.mode,
        r.accepted.length + r.dropped.length + r.greetings.length, r.accepted.length, r.greetings.length, r.dropped.length,
        json(filteredBy), json(groups), decision ? json(decision) : null, json(r.errors || []),
        r.brainMs ?? null, num(u?.inputTokens), num(u?.outputTokens), num(u?.cacheReadTokens), num(u?.cacheCreationTokens), num(u?.costUsd),
      );
    return Number(result.lastInsertRowid);
  }

  #roundRow(row: any): RoundRow {
    const decision = parse(row.decision);
    const errors: string[] = parse(row.errors);
    const outcome = row.skipped
      ? SKIPPED[row.skipped] || row.skipped
      : errors.length
        ? `descartada: ${errors.join("; ")}`
        : decision?.screen || "—";
    return {
      id: row.id, at: row.at, time: argentinaTime(row.at), day: row.day, round: row.round, skipped: row.skipped, mode: row.mode,
      messages: row.messages, valid: row.valid, greetings: row.greetings, filtered: row.filtered, filteredBy: parse(row.filtered_by),
      brainMs: row.brain_ms, costUsd: row.cost_usd, outcome,
    };
  }

  rounds(q: PageQuery, now = Date.now()): Page<RoundRow> {
    const range = parseRange(q, now);
    const { page, pageSize, offset } = paging(q);
    const total = Number((this.db.prepare("SELECT COUNT(*) AS n FROM rounds WHERE at >= ? AND at < ?").get(range.startMs, range.endMs) as any).n);
    const rows = this.db
      .prepare("SELECT * FROM rounds WHERE at >= ? AND at < ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?")
      .all(range.startMs, range.endMs, pageSize, offset);
    return { from: range.from, to: range.to, page, pageSize, total, items: rows.map((r) => this.#roundRow(r)) };
  }

  round(id: number): RoundDetail | null {
    const row: any = this.db.prepare("SELECT * FROM rounds WHERE id = ?").get(id);
    if (!row) return null;
    return {
      ...this.#roundRow(row),
      groups: parse(row.groups),
      decision: parse(row.decision),
      errors: parse(row.errors),
      tokens: { input: row.input_tokens, output: row.output_tokens, cacheRead: row.cache_read_tokens, cacheCreation: row.cache_creation_tokens },
    };
  }

  // ---- per-day aggregates (from rounds and security events) ------------------------------------------

  stats(q: { from?: string; to?: string; month?: string }, now = Date.now()): { from: string; to: string; days: (DayCounts & { day: string })[]; totals: DayCounts } {
    const range = parseRange(q, now);
    const byDay = new Map<string, DayCounts>();
    for (let t = range.startMs; t < range.endMs; t += DAY_MS) byDay.set(argentinaDate(t + 3_600_000), emptyCounts());
    const totals = emptyCounts();
    const add = (target: DayCounts, row: any) => {
      const called = row.round !== null && !row.skipped;
      const errors: string[] = parse(row.errors);
      target.rounds += called ? 1 : 0;
      target.brainCalls += called ? 1 : 0;
      target.brainErrors += called && errors.length ? 1 : 0;
      target.rejected += called && errors.length && !row.decision ? 1 : 0;
      target.skippedCap += row.skipped === "hourly-cap" ? 1 : 0;
      target.skippedOff += row.skipped === "brain-off" ? 1 : 0;
      target.messages += row.messages;
      target.valid += row.valid;
      target.greetings += row.greetings;
      target.filtered += row.filtered;
      for (const [reason, n] of Object.entries(parse(row.filtered_by) as Record<string, number>)) target.filteredBy[reason] = (target.filteredBy[reason] || 0) + n;
      target.inputTokens += row.input_tokens;
      target.outputTokens += row.output_tokens;
      target.cacheReadTokens += row.cache_read_tokens;
      target.cacheCreationTokens += row.cache_creation_tokens;
      target.costUsd = Math.round((target.costUsd + row.cost_usd) * 1e6) / 1e6;
      target.brainMs += row.brain_ms || 0;
    };
    for (const row of this.db.prepare("SELECT * FROM rounds WHERE at >= ? AND at < ?").all(range.startMs, range.endMs) as any[]) {
      add(byDay.get(row.day)!, row);
      add(totals, row);
    }
    const events = this.db
      .prepare("SELECT day, type, severity, COUNT(*) AS n FROM security_events WHERE at >= ? AND at < ? GROUP BY day, type, severity")
      .all(range.startMs, range.endMs) as { day: string; type: string; severity: string; n: number }[];
    for (const e of events) {
      for (const target of [byDay.get(e.day)!, totals]) {
        target.security.total += e.n;
        target.security.byType[e.type] = (target.security.byType[e.type] || 0) + e.n;
        target.security.bySeverity[e.severity] = (target.security.bySeverity[e.severity] || 0) + e.n;
      }
    }
    return { from: range.from, to: range.to, days: [...byDay].map(([day, c]) => ({ day, ...c })), totals };
  }

  // ---- daily summary (controller/usage.ts) -----------------------------------------------------------

  dailyStore() {
    const db = this.db;
    return {
      load(date: string): DayStats | null {
        const row = db.prepare("SELECT data FROM daily_stats WHERE day = ?").get(date) as { data: string } | undefined;
        return row ? JSON.parse(row.data) : null;
      },
      save(day: DayStats): void {
        db.prepare("INSERT INTO daily_stats (day, data) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET data = excluded.data").run(day.date, JSON.stringify(day));
      },
    };
  }

  // The JSON files the daily summary used before (FM_DATA_DIR/stats/YYYY-MM-DD.json): imported once, never overwritten.
  importStatsDir(dir: string): number {
    if (!fs.existsSync(dir)) return 0;
    let imported = 0;
    const insert = this.db.prepare("INSERT OR IGNORE INTO daily_stats (day, data) VALUES (?, ?)");
    for (const name of fs.readdirSync(dir)) {
      const date = name.replace(/\.json$/, "");
      if (!DATE.test(date) || !name.endsWith(".json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        imported += Number(insert.run(date, JSON.stringify({ ...data, date })).changes);
      } catch {
        // A broken file is skipped; the day starts over in SQLite.
      }
    }
    return imported;
  }

  // ---- admin audit -----------------------------------------------------------------------------------

  audit(e: AuditEntry): AuditRow {
    const at = e.at ?? Date.now();
    const result = this.db
      .prepare("INSERT INTO admin_audit (at, day, actor, action, target, ip, details) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(at, argentinaDate(at), e.actor.slice(0, 200), e.action.slice(0, 80), e.target?.slice(0, 200) ?? null, e.ip?.slice(0, 64) ?? null, json(e.details || {}));
    return { id: Number(result.lastInsertRowid), at, time: argentinaTime(at), actor: e.actor, action: e.action, target: e.target ?? null, ip: e.ip ?? null, details: e.details || {} };
  }

  auditPage(q: PageQuery & { actor?: string; action?: string }, now = Date.now()): Page<AuditRow> {
    const range = parseRange(q, now);
    const { page, pageSize, offset } = paging(q);
    const where = ["at >= ?", "at < ?"];
    const args: (string | number)[] = [range.startMs, range.endMs];
    if (q.actor) {
      where.push("actor = ?");
      args.push(q.actor);
    }
    if (q.action) {
      where.push("action = ?");
      args.push(q.action);
    }
    const clause = where.join(" AND ");
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM admin_audit WHERE ${clause}`).get(...args) as any).n);
    const rows = this.db.prepare(`SELECT * FROM admin_audit WHERE ${clause} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as any[];
    return {
      from: range.from, to: range.to, page, pageSize, total,
      items: rows.map((r) => ({ id: r.id, at: r.at, time: argentinaTime(r.at), actor: r.actor, action: r.action, target: r.target, ip: r.ip, details: parse(r.details) })),
    };
  }

  // ---- retention -------------------------------------------------------------------------------------

  // Deletes what is older than each window (whole Argentina days), and returns how many rows went.
  prune(retention: Retention, now = Date.now()): { rounds: number; security: number; audit: number; daily: number } {
    const cutoff = (days: number) => dayStart(argentinaDate(now)) - days * DAY_MS;
    const del = (sql: string, v: number | string) => Number(this.db.prepare(sql).run(v).changes);
    return {
      rounds: del("DELETE FROM rounds WHERE at < ?", cutoff(retention.roundsDays)),
      security: del("DELETE FROM security_events WHERE at < ?", cutoff(retention.securityDays)),
      audit: del("DELETE FROM admin_audit WHERE at < ?", cutoff(retention.auditDays)),
      daily: del("DELETE FROM daily_stats WHERE day < ?", argentinaDate(cutoff(retention.roundsDays) + 3_600_000)),
    };
  }
}
