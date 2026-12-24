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

export type SecurityInsert = { at: number; day: string; type: string; severity: string; author: string | null; channel: string | null; excerpt: string | null; details: string };
export type SecurityFilter = Window & { types: string[]; severities: string[]; text: string | null };

export class SecurityRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(e: SecurityInsert): number {
    return Number(
      this.#db
        .prepare("INSERT INTO security_events (at, day, type, severity, author, channel, excerpt, details) VALUES (@at, @day, @type, @severity, @author, @channel, @excerpt, @details)")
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
  latestOf(type: string): any {
    return this.#db.prepare("SELECT * FROM security_events WHERE type = ? ORDER BY at DESC, id DESC LIMIT 1").get(type) ?? null;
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
  at: number; day: string; kind: "round" | "composer" | "naming"; model: string; engine: "claude-code" | "api"; billing: "api" | "subscription"; durationMs: number;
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

export type UncoveredInsert = { day: string; at: number; kind: string; key: string; name: string; mappedTo: string | null; count: number; example: string | null };
export type UncoveredRow = { kind: string; key: string; name: string; mappedTo: string | null; count: number; examples: string[]; firstAt: number; lastAt: number };
export const EXAMPLES_KEPT = 2;

export class UncoveredRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  add(u: UncoveredInsert): void {
    const row = this.#db.prepare("SELECT id, examples FROM uncovered_requests WHERE day = ? AND kind = ? AND name_key = ?").get(u.day, u.kind, u.key) as { id: number; examples: string } | undefined;
    if (!row) {
      this.#db
        .prepare("INSERT INTO uncovered_requests (day, kind, name_key, name, mapped_to, count, examples, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(u.day, u.kind, u.key, u.name, u.mappedTo, u.count, JSON.stringify(u.example ? [u.example] : []), u.at, u.at);
      return;
    }
    const examples: string[] = JSON.parse(row.examples);
    if (u.example && examples.length < EXAMPLES_KEPT && !examples.includes(u.example)) examples.push(u.example);
    this.#db
      .prepare("UPDATE uncovered_requests SET count = count + ?, mapped_to = COALESCE(?, mapped_to), examples = ?, last_at = MAX(last_at, ?) WHERE id = ?")
      .run(u.count, u.mappedTo, JSON.stringify(examples), u.at, row.id);
  }
  // Summed over the window's days, the most asked first.
  ranking(w: Window, limit: number): UncoveredRow[] {
    const rows = this.#db
      .prepare(
        `SELECT kind, name_key AS key, MAX(name) AS name, SUM(count) AS count, MIN(first_at) AS firstAt, MAX(last_at) AS lastAt,
                (SELECT u2.mapped_to FROM uncovered_requests u2 WHERE u2.kind = u.kind AND u2.name_key = u.name_key AND u2.mapped_to IS NOT NULL ORDER BY u2.last_at DESC LIMIT 1) AS mappedTo,
                json_group_array(examples) AS examples
           FROM uncovered_requests u WHERE last_at >= ? AND first_at < ? GROUP BY kind, name_key ORDER BY count DESC, lastAt DESC LIMIT ?`,
      )
      .all(w.startMs, w.endMs, limit) as any[];
    return rows.map((r) => ({ ...r, examples: [...new Set((JSON.parse(r.examples) as string[]).flatMap((e) => JSON.parse(e)))].slice(0, EXAMPLES_KEPT) }));
  }
  total(kind: string, key: string): number {
    return (this.#db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM uncovered_requests WHERE kind = ? AND name_key = ?").get(kind, key) as { n: number }).n;
  }
  deleteBefore(day: string): number {
    return this.#db.prepare("DELETE FROM uncovered_requests WHERE day < ?").run(day).changes;
  }
}

export const BACKLOG_STATUSES = ["pendiente", "investigando", "agregado"] as const;
export type BacklogRow = { id: number; kind: string; name: string; total: number; status: (typeof BACKLOG_STATUSES)[number]; addedAt: number; updatedAt: number };

export class BacklogRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  // Adds it, or brings its total up to date (the status stays).
  upsert(kind: string, key: string, name: string, total: number, at: number): number {
    this.#db
      .prepare(
        `INSERT INTO catalog_backlog (kind, name_key, name, total, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (kind, name_key) DO UPDATE SET total = MAX(total, excluded.total), updated_at = excluded.updated_at`,
      )
      .run(kind, key, name, total, at, at);
    return (this.#db.prepare("SELECT id FROM catalog_backlog WHERE kind = ? AND name_key = ?").get(kind, key) as { id: number }).id;
  }
  list(): BacklogRow[] {
    return this.#db.prepare("SELECT id, kind, name, total, status, added_at AS addedAt, updated_at AS updatedAt FROM catalog_backlog ORDER BY status = 'agregado', total DESC, id").all() as BacklogRow[];
  }
  setStatus(id: number, status: string, at: number): boolean {
    return this.#db.prepare("UPDATE catalog_backlog SET status = ?, updated_at = ? WHERE id = ?").run(status, at, id).changes > 0;
  }
}

export type TrackInsert = {
  playedAt: number; day: string; number: number; title: string; genre: string; vibe: string; bpm: number; profile: string | null;
  source: "claude" | "procedural" | "library"; engine: string | null; model: string | null; brief: string; round: number | null; block: number | null;
  votes: string; costUsd: number; sheet: string; libraryId?: string | null;
};

export class TracksRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(t: TrackInsert): number {
    return Number(
      this.#db
        .prepare(
          `INSERT INTO tracks (played_at, day, number, title, genre, vibe, bpm, profile, source, engine, model, brief, round, block, votes, cost_usd, sheet, library_id)
           VALUES (@playedAt, @day, @number, @title, @genre, @vibe, @bpm, @profile, @source, @engine, @model, @brief, @round, @block, @votes, @costUsd, @sheet, @libraryId)`,
        )
        .run({ ...t, libraryId: t.libraryId ?? null }).lastInsertRowid,
    );
  }
  count(): number {
    return (this.#db.prepare("SELECT COUNT(*) AS n FROM tracks").get() as { n: number }).n;
  }
  // The library's plays since `since` (#485): the manifest id, when and in which block.
  libraryPlays(since: number): { id: string; at: number; block: number | null }[] {
    return this.#db.prepare("SELECT library_id AS id, played_at AS at, block FROM tracks WHERE library_id IS NOT NULL AND played_at >= ? ORDER BY played_at").all(since) as { id: string; at: number; block: number | null }[];
  }
  libraryIdOf(id: number): string | null {
    const row = this.#db.prepare("SELECT library_id FROM tracks WHERE id = ?").get(id) as { library_id: string | null } | undefined;
    return row?.library_id ?? null;
  }
  // Newest first, with how many times each was replayed and its last play (the first one, or its last replay).
  list(s: Slice): any[] {
    return this.#db
      .prepare(
        `SELECT t.*, (SELECT COUNT(*) FROM track_plays p WHERE p.track_id = t.id) AS plays,
           MAX(t.played_at, COALESCE((SELECT MAX(p.played_at) FROM track_plays p WHERE p.track_id = t.id), 0)) AS last_played_at
         FROM tracks t ORDER BY t.played_at DESC, t.id DESC LIMIT ? OFFSET ?`,
      )
      .all(s.limit, s.offset);
  }
  // A replay of a stored track (the repertoire); false when there is no such track.
  recordPlay(p: { trackId: number; playedAt: number; day: string; number: number; block: number | null }): boolean {
    if (!this.#db.prepare("SELECT 1 FROM tracks WHERE id = ?").get(p.trackId)) return false;
    this.#db.prepare("INSERT INTO track_plays (track_id, played_at, day, number, block) VALUES (@trackId, @playedAt, @day, @number, @block)").run(p);
    return true;
  }
  // The repertoire: the sheets of a genre and vibe (and style, as `rated`) of exactly that profile (null: none), rated
  // at least `min` and not played (first play or replay) since `since`; best first, then the least recently played.
  repertoire(genre: string, vibe: string, o: { profile: string | null; min: number; since: number; limit: number; only?: { style: string; first: string } }): { id: number; sheet: string }[] {
    const style = o.only ? " AND COALESCE(json_extract(sheet, '$.style'), ?) = ?" : "";
    return this.#db
      .prepare(
        `SELECT id, sheet FROM (
           SELECT t.id, t.sheet, t.rating, MAX(t.played_at, COALESCE((SELECT MAX(p.played_at) FROM track_plays p WHERE p.track_id = t.id), 0)) AS last
           FROM tracks t WHERE t.genre = ? AND t.vibe = ?${style} AND t.profile IS ? AND t.rating >= ?
         ) WHERE last < ? ORDER BY rating DESC, last ASC, id ASC LIMIT ?`,
      )
      .all(genre, vibe, ...(o.only ? [o.only.first, o.only.style] : []), o.profile, o.min, o.since, o.limit) as { id: number; sheet: string }[];
  }
  sheet(id: number): string | null {
    const row = this.#db.prepare("SELECT sheet FROM tracks WHERE id = ?").get(id) as { sheet: string } | undefined;
    return row ? row.sheet : null;
  }
  // The new rating (null clears it); the old one, or undefined when there is no such track.
  rate(id: number, rating: number | null, at: number): { old: number | null } | undefined {
    return this.#db.transaction(() => {
      const row = this.#db.prepare("SELECT rating FROM tracks WHERE id = ?").get(id) as { rating: number | null } | undefined;
      if (!row) return undefined;
      this.#db.prepare("UPDATE tracks SET rating = ?, rated_at = ? WHERE id = ?").run(rating, rating === null ? null : at, id);
      return { old: row.rating };
    })();
  }
  // The sheets of a genre and vibe rated at least `min` (best first) or at most `max` (worst first), newest on a tie.
  // `only`: just the sheets of that style, a sheet without one playing the genre's `first`.
  rated(genre: string, vibe: string, o: { min?: number; max?: number; limit: number; only?: { style: string; first: string } }): { sheet: string; bpm: number }[] {
    const best = o.min !== undefined;
    const style = o.only ? " AND COALESCE(json_extract(sheet, '$.style'), ?) = ?" : "";
    return this.#db
      .prepare(`SELECT sheet, bpm FROM tracks WHERE genre = ? AND vibe = ?${style} AND rating ${best ? ">=" : "<="} ? ORDER BY rating ${best ? "DESC" : "ASC"}, played_at DESC, id DESC LIMIT ?`)
      .all(genre, vibe, ...(o.only ? [o.only.first, o.only.style] : []), best ? o.min : o.max, o.limit) as { sheet: string; bpm: number }[];
  }
  // Old tracks go with their replays; old replays of a kept track go too.
  deleteBefore(ms: number): number {
    this.#db.prepare("DELETE FROM track_plays WHERE played_at < ?").run(ms);
    return this.#db.prepare("DELETE FROM tracks WHERE played_at < ?").run(ms).changes;
  }
}

export type ReviewRow ={ id: number; at: number; text: string; understood: Record<string, unknown>; expected: Record<string, unknown>; note: string | null };

export class ReviewsRepo {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  insert(r: { at: number; day: string; text: string; understood: string; expected: string; note: string | null }): number {
    return Number(this.#db.prepare("INSERT INTO understanding_reviews (at, day, text, understood, expected, note) VALUES (@at, @day, @text, @understood, @expected, @note)").run(r).lastInsertRowid);
  }
  list(limit: number): ReviewRow[] {
    return (this.#db.prepare("SELECT * FROM understanding_reviews ORDER BY at DESC, id DESC LIMIT ?").all(limit) as any[]).map((r) => ({
      id: r.id, at: r.at, text: r.text, understood: JSON.parse(r.understood), expected: JSON.parse(r.expected), note: r.note,
    }));
  }
  delete(id: number): boolean {
    return this.#db.prepare("DELETE FROM understanding_reviews WHERE id = ?").run(id).changes > 0;
  }
  deleteBefore(ms: number): number {
    return this.#db.prepare("DELETE FROM understanding_reviews WHERE at < ?").run(ms).changes;
  }
}
