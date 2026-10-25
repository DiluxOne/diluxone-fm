// Repositories: every SQL statement the records use, behind small methods with plain rows in and out.
import type { Db } from "./db.ts";

export type Window = { startMs: number; endMs: number };
export type Slice = { limit: number; offset: number };

export type RoundInsert = {
  at: number; day: string; round: number | null; skipped: string | null; mode: string;
  messages: number; valid: number; greetings: number; filtered: number;
  filteredBy: string; groups: string; decision: string | null; errors: string; brainMs: number | null;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number;
};

export type RoundFilter = Window & { outcome?: "ok" | "skipped" | "error" | null; text?: string | null };

export class RoundsRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(r: RoundInsert): number {
    const result = this.#db
      .prepare(
        `INSERT INTO rounds (at, day, round, skipped, mode, messages, valid, greetings, filtered, filtered_by, groups, decision, errors,
           brain_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd)
         VALUES (@at, @day, @round, @skipped, @mode, @messages, @valid, @greetings, @filtered, @filteredBy, @groups, @decision, @errors,
           @brainMs, @inputTokens, @outputTokens, @cacheReadTokens, @cacheCreationTokens, @costUsd)`,
      )
      .run(r);
    return Number(result.lastInsertRowid);
  }
  #where(f: RoundFilter) {
    const where = ["at >= ?", "at < ?"];
    const args: (string | number)[] = [f.startMs, f.endMs];
    if (f.outcome === "ok") where.push("skipped IS NULL AND errors = '[]'");
    if (f.outcome === "skipped") where.push("skipped IS NOT NULL");
    if (f.outcome === "error") where.push("errors <> '[]'");
    if (f.text) {
      const like = `%${f.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(decision LIKE ? ESCAPE '\\' OR groups LIKE ? ESCAPE '\\' OR errors LIKE ? ESCAPE '\\')");
      args.push(like, like, like);
    }
    return { clause: where.join(" AND "), args };
  }
  count(f: RoundFilter): number {
    const { clause, args } = this.#where(f);
    return (this.#db.prepare(`SELECT COUNT(*) AS n FROM rounds WHERE ${clause}`).get(...args) as { n: number }).n;
  }
  list(f: RoundFilter, s: Slice): any[] {
    const { clause, args } = this.#where(f);
    return this.#db.prepare(`SELECT * FROM rounds WHERE ${clause} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, s.limit, s.offset);
  }
  get(id: number): any {
    return this.#db.prepare("SELECT * FROM rounds WHERE id = ?").get(id);
  }
  deleteBefore(ms: number): number {
    return this.#db.prepare("DELETE FROM rounds WHERE at < ?").run(ms).changes;
  }
  // Request labels come from the chat: after their window the round keeps only its numbers.
  clearLabelsBefore(ms: number): number {
    return this.#db.prepare("UPDATE rounds SET groups = '[]' WHERE at < ? AND groups <> '[]'").run(ms).changes;
  }
}

export type SecurityInsert = { at: number; day: string; type: string; severity: string; author: string | null; excerpt: string | null; details: string };
export type SecurityFilter = Window & { types: string[]; severities: string[]; text: string | null };

export class SecurityRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(e: SecurityInsert): number {
    return Number(
      this.#db
        .prepare("INSERT INTO security_events (at, day, type, severity, author, excerpt, details) VALUES (@at, @day, @type, @severity, @author, @excerpt, @details)")
        .run(e).lastInsertRowid,
    );
  }
  #where(f: SecurityFilter) {
    const where = ["at >= ?", "at < ?"];
    const args: (string | number)[] = [f.startMs, f.endMs];
    if (f.types.length) {
      where.push(`type IN (${f.types.map(() => "?").join(", ")})`);
      args.push(...f.types);
    }
    if (f.severities.length) {
      where.push(`severity IN (${f.severities.map(() => "?").join(", ")})`);
      args.push(...f.severities);
    }
    if (f.text) {
      const like = `%${f.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(author LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\' OR details LIKE ? ESCAPE '\\')");
      args.push(like, like, like);
    }
    return { clause: where.join(" AND "), args };
  }
  count(f: SecurityFilter): number {
    const { clause, args } = this.#where(f);
    return (this.#db.prepare(`SELECT COUNT(*) AS n FROM security_events WHERE ${clause}`).get(...args) as { n: number }).n;
  }
  list(f: SecurityFilter, s: Slice, order: "newest" | "oldest"): any[] {
    const { clause, args } = this.#where(f);
    const by = order === "newest" ? "at DESC, id DESC" : "at ASC, id ASC";
    return this.#db.prepare(`SELECT * FROM security_events WHERE ${clause} ORDER BY ${by} LIMIT ? OFFSET ?`).all(...args, s.limit, s.offset);
  }
  countsByDay(w: Window): { day: string; type: string; severity: string; n: number }[] {
    return this.#db
      .prepare("SELECT day, type, severity, COUNT(*) AS n FROM security_events WHERE at >= ? AND at < ? GROUP BY day, type, severity")
      .all(w.startMs, w.endMs) as any[];
  }
  existsOn(day: string, type: string): boolean {
    return Boolean(this.#db.prepare("SELECT 1 FROM security_events WHERE day = ? AND type = ? LIMIT 1").get(day, type));
  }
  deleteBefore(ms: number): number {
    return this.#db.prepare("DELETE FROM security_events WHERE at < ?").run(ms).changes;
  }
}

export type AuditInsert = { at: number; day: string; actor: string; action: string; target: string | null; ip: string | null; details: string };
export type AuditFilter = Window & { actor: string | null; action: string | null };

export class AuditRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(e: AuditInsert): number {
    return Number(
      this.#db.prepare("INSERT INTO admin_audit (at, day, actor, action, target, ip, details) VALUES (@at, @day, @actor, @action, @target, @ip, @details)").run(e).lastInsertRowid,
    );
  }
  #where(f: AuditFilter) {
    const where = ["at >= ?", "at < ?"];
    const args: (string | number)[] = [f.startMs, f.endMs];
    if (f.actor) {
      where.push("actor = ?");
      args.push(f.actor);
    }
    if (f.action) {
      where.push("action = ?");
      args.push(f.action);
    }
    return { clause: where.join(" AND "), args };
  }
  count(f: AuditFilter): number {
    const { clause, args } = this.#where(f);
    return (this.#db.prepare(`SELECT COUNT(*) AS n FROM admin_audit WHERE ${clause}`).get(...args) as { n: number }).n;
  }
  list(f: AuditFilter, s: Slice): any[] {
    const { clause, args } = this.#where(f);
    return this.#db.prepare(`SELECT * FROM admin_audit WHERE ${clause} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, s.limit, s.offset);
  }
  deleteBefore(ms: number): number {
    return this.#db.prepare("DELETE FROM admin_audit WHERE at < ?").run(ms).changes;
  }
}

export type CallInsert = {
  at: number; day: string; kind: "round" | "composer"; model: string; engine: "claude-code" | "api"; billing: "api" | "subscription"; durationMs: number;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number; ok: number; usageLimit: number;
};

export class CallsRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(c: CallInsert): number {
    return Number(
      this.#db
        .prepare(
          `INSERT INTO claude_calls (at, day, kind, model, engine, billing, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, ok, usage_limit)
           VALUES (@at, @day, @kind, @model, @engine, @billing, @durationMs, @inputTokens, @outputTokens, @cacheReadTokens, @cacheCreationTokens, @costUsd, @ok, @usageLimit)`,
        )
        .run(c).lastInsertRowid,
    );
  }
  between(w: Window): any[] {
    return this.#db.prepare("SELECT * FROM claude_calls WHERE at >= ? AND at < ? ORDER BY at").all(w.startMs, w.endMs);
  }
  deleteBefore(ms: number): number {
    return this.#db.prepare("DELETE FROM claude_calls WHERE at < ?").run(ms).changes;
  }
}

export class DailyRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  load(day: string): string | null {
    const row = this.#db.prepare("SELECT data FROM daily_stats WHERE day = ?").get(day) as { data: string } | undefined;
    return row ? row.data : null;
  }
  save(day: string, data: string): void {
    this.#db.prepare("INSERT INTO daily_stats (day, data) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET data = excluded.data").run(day, data);
  }
  insertIfMissing(day: string, data: string): boolean {
    return this.#db.prepare("INSERT OR IGNORE INTO daily_stats (day, data) VALUES (?, ?)").run(day, data).changes > 0;
  }
  deleteBefore(day: string): number {
    return this.#db.prepare("DELETE FROM daily_stats WHERE day < ?").run(day).changes;
  }
  // The day's top requests come from the chat: after their window the summary keeps only its numbers.
  clearRequestsBefore(day: string): number {
    return this.#db
      .prepare("UPDATE daily_stats SET data = json_set(data, '$.requests', json('{}')) WHERE day < ? AND json_extract(data, '$.requests') IS NOT NULL AND json_extract(data, '$.requests') <> '{}'")
      .run(day).changes;
  }
}
