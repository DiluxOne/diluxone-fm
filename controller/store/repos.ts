// Repositories: every SQL statement the records use, behind small methods with plain rows in and out. Each one is
// built for one station (FM_STATION_ID): every insert writes it and every read, update and delete filters by it.
// Only $n parameters carry values; table and column names are fixed here.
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

// A list of SQL conditions and their parameters, numbered as they are added.
class Where {
  parts: string[] = [];
  args: unknown[] = [];
  add(sql: string, ...values: unknown[]): this {
    // Each `?` in sql is the next parameter.
    let i = 0;
    this.parts.push(
      sql.replace(/\?/g, () => {
        this.args.push(values[i++]);
        return `$${this.args.length}`;
      }),
    );
    return this;
  }
  get clause() {
    return this.parts.join(" AND ");
  }
  next() {
    return `$${this.args.length + 1}`;
  }
}
const like = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

abstract class Repo {
  protected db: Db;
  protected station: string;
  constructor(db: Db, station: string) {
    this.db = db;
    this.station = station;
  }
  protected async count(table: string, w: Where): Promise<number> {
    return (await this.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${w.clause}`, w.args))!.n;
  }
  protected async insertReturning(sql: string, params: unknown[]): Promise<number> {
    return Number((await this.db.one<{ id: number }>(`${sql} RETURNING id`, params))!.id);
  }
}

export class RoundsRepo extends Repo {
  insert(r: RoundInsert): Promise<number> {
    return this.insertReturning(
      `INSERT INTO rounds (station_id, at, day, round, skipped, mode, messages, valid, greetings, filtered, filtered_by, groups, decision, errors,
         brain_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15, $16, $17, $18, $19, $20)`,
      [this.station, r.at, r.day, r.round, r.skipped, r.mode, r.messages, r.valid, r.greetings, r.filtered, r.filteredBy, r.groups, r.decision, r.errors,
        r.brainMs, r.inputTokens, r.outputTokens, r.cacheReadTokens, r.cacheCreationTokens, r.costUsd],
    );
  }
  #where(f: RoundFilter) {
    const w = new Where().add("station_id = ?", this.station).add("at >= ?", f.startMs).add("at < ?", f.endMs);
    if (f.outcome === "ok") w.add("skipped IS NULL AND errors = '[]'::jsonb");
    if (f.outcome === "skipped") w.add("skipped IS NOT NULL");
    if (f.outcome === "error") w.add("errors <> '[]'::jsonb");
    if (f.text) {
      const l = like(f.text);
      w.add("(decision::text ILIKE ? ESCAPE '\\' OR groups::text ILIKE ? ESCAPE '\\' OR errors::text ILIKE ? ESCAPE '\\')", l, l, l);
    }
    return w;
  }
  countWhere(f: RoundFilter): Promise<number> {
    return this.count("rounds", this.#where(f));
  }
  list(f: RoundFilter, s: Slice): Promise<any[]> {
    const w = this.#where(f);
    return this.db.many(`SELECT * FROM rounds WHERE ${w.clause} ORDER BY at DESC, id DESC LIMIT ${w.next()} OFFSET $${w.args.length + 2}`, [...w.args, s.limit, s.offset]);
  }
  get(id: number): Promise<any> {
    return this.db.one("SELECT * FROM rounds WHERE station_id = $1 AND id = $2", [this.station, id]);
  }
  async deleteBefore(ms: number): Promise<number> {
    return (await this.db.query("DELETE FROM rounds WHERE station_id = $1 AND at < $2", [this.station, ms])).rowCount;
  }
  // Request labels come from the chat: after their window the round keeps only its numbers.
  async clearLabelsBefore(ms: number): Promise<number> {
    return (await this.db.query("UPDATE rounds SET groups = '[]'::jsonb WHERE station_id = $1 AND at < $2 AND groups <> '[]'::jsonb", [this.station, ms])).rowCount;
  }
}

export type SecurityInsert = { at: number; day: string; type: string; severity: string; author: string | null; channel: string | null; excerpt: string | null; details: string };
export type SecurityFilter = Window & { types: string[]; severities: string[]; text: string | null };

export class SecurityRepo extends Repo {
  insert(e: SecurityInsert): Promise<number> {
    return this.insertReturning(
      "INSERT INTO security_events (station_id, at, day, type, severity, author, channel, excerpt, details) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)",
      [this.station, e.at, e.day, e.type, e.severity, e.author, e.channel, e.excerpt, e.details],
    );
  }
  #where(f: SecurityFilter) {
    const w = new Where().add("station_id = ?", this.station).add("at >= ?", f.startMs).add("at < ?", f.endMs);
    if (f.types.length) w.add("type = ANY(?::text[])", f.types);
    if (f.severities.length) w.add("severity = ANY(?::text[])", f.severities);
    if (f.text) {
      const l = like(f.text);
      w.add("(author ILIKE ? ESCAPE '\\' OR excerpt ILIKE ? ESCAPE '\\' OR details::text ILIKE ? ESCAPE '\\')", l, l, l);
    }
    return w;
  }
  countWhere(f: SecurityFilter): Promise<number> {
    return this.count("security_events", this.#where(f));
  }
  list(f: SecurityFilter, s: Slice, order: "newest" | "oldest"): Promise<any[]> {
    const w = this.#where(f);
    const by = order === "newest" ? "at DESC, id DESC" : "at ASC, id ASC";
    return this.db.many(`SELECT * FROM security_events WHERE ${w.clause} ORDER BY ${by} LIMIT ${w.next()} OFFSET $${w.args.length + 2}`, [...w.args, s.limit, s.offset]);
  }
  countsByDay(w: Window): Promise<{ day: string; type: string; severity: string; n: number }[]> {
    return this.db.many(
      "SELECT day, type, severity, COUNT(*) AS n FROM security_events WHERE station_id = $1 AND at >= $2 AND at < $3 GROUP BY day, type, severity",
      [this.station, w.startMs, w.endMs],
    );
  }
  async existsOn(day: string, type: string): Promise<boolean> {
    return Boolean(await this.db.one("SELECT 1 FROM security_events WHERE station_id = $1 AND day = $2 AND type = $3 LIMIT 1", [this.station, day, type]));
  }
  async deleteBefore(ms: number): Promise<number> {
    return (await this.db.query("DELETE FROM security_events WHERE station_id = $1 AND at < $2", [this.station, ms])).rowCount;
  }
}

export type AuditInsert = { at: number; day: string; actor: string; action: string; target: string | null; ip: string | null; details: string };
export type AuditFilter = Window & { actor: string | null; action: string | null };

// The audit is written with the running station; an entry of no station (null) is every station's to read.
export class AuditRepo extends Repo {
  insert(e: AuditInsert): Promise<number> {
    return this.insertReturning(
      "INSERT INTO admin_audit (station_id, at, day, actor, action, target, ip, details) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)",
      [this.station, e.at, e.day, e.actor, e.action, e.target, e.ip, e.details],
    );
  }
  #where(f: AuditFilter) {
    const w = new Where().add("(station_id = ? OR station_id IS NULL)", this.station).add("at >= ?", f.startMs).add("at < ?", f.endMs);
    if (f.actor) w.add("actor = ?", f.actor);
    if (f.action) w.add("action = ?", f.action);
    return w;
  }
  countWhere(f: AuditFilter): Promise<number> {
    return this.count("admin_audit", this.#where(f));
  }
  list(f: AuditFilter, s: Slice): Promise<any[]> {
    const w = this.#where(f);
    return this.db.many(`SELECT * FROM admin_audit WHERE ${w.clause} ORDER BY at DESC, id DESC LIMIT ${w.next()} OFFSET $${w.args.length + 2}`, [...w.args, s.limit, s.offset]);
  }
  async deleteBefore(ms: number): Promise<number> {
    // An entry of no station is every station's: the running one's retention applies to it too.
    return (await this.db.query("DELETE FROM admin_audit WHERE (station_id = $1 OR station_id IS NULL) AND at < $2", [this.station, ms])).rowCount;
  }
}

export type CallInsert = {
  at: number; day: string; kind: "round" | "composer" | "naming"; model: string; engine: "claude-code" | "api"; billing: "api" | "subscription"; durationMs: number;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number; ok: number; usageLimit: number;
};

export class CallsRepo extends Repo {
  insert(c: CallInsert): Promise<number> {
    return this.insertReturning(
      `INSERT INTO claude_calls (station_id, at, day, kind, model, engine, billing, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, ok, usage_limit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [this.station, c.at, c.day, c.kind, c.model, c.engine, c.billing, c.durationMs, c.inputTokens, c.outputTokens, c.cacheReadTokens, c.cacheCreationTokens, c.costUsd, c.ok, c.usageLimit],
    );
  }
  between(w: Window): Promise<any[]> {
    return this.db.many("SELECT * FROM claude_calls WHERE station_id = $1 AND at >= $2 AND at < $3 ORDER BY at, id", [this.station, w.startMs, w.endMs]);
  }
  async deleteBefore(ms: number): Promise<number> {
    return (await this.db.query("DELETE FROM claude_calls WHERE station_id = $1 AND at < $2", [this.station, ms])).rowCount;
  }
}

export class DailyRepo extends Repo {
  async load(day: string): Promise<unknown | null> {
    const row = await this.db.one<{ data: unknown }>("SELECT data FROM daily_stats WHERE station_id = $1 AND day = $2", [this.station, day]);
    return row ? row.data : null;
  }
  // The saved days of a range [from, to], by date.
  async range(from: string, to: string): Promise<Map<string, unknown>> {
    const rows = await this.db.many<{ day: string; data: unknown }>("SELECT day, data FROM daily_stats WHERE station_id = $1 AND day >= $2 AND day <= $3", [this.station, from, to]);
    return new Map(rows.map((r) => [r.day, r.data]));
  }
  async save(day: string, data: string): Promise<void> {
    await this.db.query("INSERT INTO daily_stats (station_id, day, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (station_id, day) DO UPDATE SET data = excluded.data", [this.station, day, data]);
  }
  async insertIfMissing(day: string, data: string): Promise<boolean> {
    return (await this.db.query("INSERT INTO daily_stats (station_id, day, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT DO NOTHING", [this.station, day, data])).rowCount > 0;
  }
  async deleteBefore(day: string): Promise<number> {
    return (await this.db.query("DELETE FROM daily_stats WHERE station_id = $1 AND day < $2", [this.station, day])).rowCount;
  }
  // The day's top requests come from the chat: after their window the summary keeps only its numbers.
  async clearRequestsBefore(day: string): Promise<number> {
    return (
      await this.db.query(
        "UPDATE daily_stats SET data = jsonb_set(data, '{requests}', '{}'::jsonb) WHERE station_id = $1 AND day < $2 AND data ? 'requests' AND data->'requests' <> 'null'::jsonb AND data->'requests' <> '{}'::jsonb",
        [this.station, day],
      )
    ).rowCount;
  }
}

export type UncoveredInsert = { day: string; at: number; kind: string; key: string; name: string; mappedTo: string | null; count: number; example: string | null };
export type UncoveredRow = { kind: string; key: string; name: string; mappedTo: string | null; count: number; examples: string[]; firstAt: number; lastAt: number };
export const EXAMPLES_KEPT = 2;

export class UncoveredRepo extends Repo {
  add(u: UncoveredInsert): Promise<void> {
    return this.db.tx(async (t) => {
      const row = await t.one<{ id: number; examples: string[] }>(
        "SELECT id, examples FROM uncovered_requests WHERE station_id = $1 AND day = $2 AND kind = $3 AND name_key = $4 FOR UPDATE",
        [this.station, u.day, u.kind, u.key],
      );
      if (!row) {
        await t.query(
          "INSERT INTO uncovered_requests (station_id, day, kind, name_key, name, mapped_to, count, examples, first_at, last_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)",
          [this.station, u.day, u.kind, u.key, u.name, u.mappedTo, u.count, JSON.stringify(u.example ? [u.example] : []), u.at, u.at],
        );
        return;
      }
      const examples: string[] = Array.isArray(row.examples) ? row.examples : [];
      if (u.example && examples.length < EXAMPLES_KEPT && !examples.includes(u.example)) examples.push(u.example);
      await t.query(
        "UPDATE uncovered_requests SET count = count + $1, mapped_to = COALESCE($2, mapped_to), examples = $3::jsonb, last_at = GREATEST(last_at, $4) WHERE id = $5",
        [u.count, u.mappedTo, JSON.stringify(examples), u.at, row.id],
      );
    });
  }
  // Summed over the window's days, the most asked first.
  async ranking(w: Window, limit: number): Promise<UncoveredRow[]> {
    const rows = await this.db.many(
      `SELECT kind, name_key AS key, MAX(name) AS name, SUM(count) AS count, MIN(first_at) AS "firstAt", MAX(last_at) AS "lastAt",
              (SELECT u2.mapped_to FROM uncovered_requests u2 WHERE u2.station_id = u.station_id AND u2.kind = u.kind AND u2.name_key = u.name_key AND u2.mapped_to IS NOT NULL ORDER BY u2.last_at DESC LIMIT 1) AS "mappedTo",
              jsonb_agg(examples ORDER BY id) AS examples
         FROM uncovered_requests u WHERE station_id = $1 AND last_at >= $2 AND first_at < $3 GROUP BY station_id, kind, name_key ORDER BY count DESC, "lastAt" DESC LIMIT $4`,
      [this.station, w.startMs, w.endMs, limit],
    );
    return rows.map((r) => ({ ...r, examples: [...new Set((r.examples as string[][]).flat())].slice(0, EXAMPLES_KEPT) }) as UncoveredRow);
  }
  async total(kind: string, key: string): Promise<number> {
    return (await this.db.one<{ n: number }>("SELECT COALESCE(SUM(count), 0) AS n FROM uncovered_requests WHERE station_id = $1 AND kind = $2 AND name_key = $3", [this.station, kind, key]))!.n;
  }
  async deleteBefore(day: string): Promise<number> {
    return (await this.db.query("DELETE FROM uncovered_requests WHERE station_id = $1 AND day < $2", [this.station, day])).rowCount;
  }
}

export const BACKLOG_STATUSES = ["pendiente", "investigando", "agregado"] as const;
export type BacklogRow = { id: number; kind: string; name: string; total: number; status: (typeof BACKLOG_STATUSES)[number]; addedAt: number; updatedAt: number };

export class BacklogRepo extends Repo {
  // Adds it, or brings its total up to date (the status stays).
  upsert(kind: string, key: string, name: string, total: number, at: number): Promise<number> {
    return this.insertReturning(
      `INSERT INTO catalog_backlog (station_id, kind, name_key, name, total, added_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (station_id, kind, name_key) DO UPDATE SET total = GREATEST(catalog_backlog.total, excluded.total), updated_at = excluded.updated_at`,
      [this.station, kind, key, name, total, at],
    );
  }
  list(): Promise<BacklogRow[]> {
    return this.db.many(
      `SELECT id, kind, name, total, status, added_at AS "addedAt", updated_at AS "updatedAt" FROM catalog_backlog WHERE station_id = $1 ORDER BY status = 'agregado', total DESC, id`,
      [this.station],
    );
  }
  async setStatus(id: number, status: string, at: number): Promise<boolean> {
    return (await this.db.query("UPDATE catalog_backlog SET status = $1, updated_at = $2 WHERE station_id = $3 AND id = $4", [status, at, this.station, id])).rowCount > 0;
  }
}

export type TrackInsert = {
  playedAt: number; day: string; number: number; title: string; genre: string; vibe: string; bpm: number; profile: string | null;
  source: "claude" | "procedural" | "library"; engine: string | null; model: string | null; brief: string; round: number | null; block: number | null;
  votes: string; costUsd: number; sheet: string; libraryId?: string | null;
};

// A track's last play: its first one, or its last replay.
const LAST_PLAYED = "GREATEST(t.played_at, COALESCE((SELECT MAX(p.played_at) FROM track_plays p WHERE p.track_id = t.id), 0))";
// A sheet's style, a sheet without one playing the genre's first.
const STYLE_IS = (first: string, style: string) => ` AND COALESCE(t.sheet->>'style', ${first}) = ${style}`;

export class TracksRepo extends Repo {
  insert(t: TrackInsert): Promise<number> {
    return this.insertReturning(
      `INSERT INTO tracks (station_id, played_at, day, number, title, genre, vibe, bpm, profile, source, engine, model, brief, round, block, votes, cost_usd, sheet, library_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16::jsonb, $17, $18::jsonb, $19)`,
      [this.station, t.playedAt, t.day, t.number, t.title, t.genre, t.vibe, t.bpm, t.profile, t.source, t.engine, t.model, t.brief, t.round, t.block, t.votes, t.costUsd, t.sheet, t.libraryId ?? null],
    );
  }
  async countAll(): Promise<number> {
    return (await this.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM tracks WHERE station_id = $1", [this.station]))!.n;
  }
  // The library's plays since `since` (#485): the manifest id, when and in which block.
  libraryPlays(since: number): Promise<{ id: string; at: number; block: number | null }[]> {
    return this.db.many("SELECT library_id AS id, played_at AS at, block FROM tracks WHERE station_id = $1 AND library_id IS NOT NULL AND played_at >= $2 ORDER BY played_at, id", [this.station, since]);
  }
  async libraryIdOf(id: number): Promise<string | null> {
    const row = await this.db.one<{ library_id: string | null }>("SELECT library_id FROM tracks WHERE station_id = $1 AND id = $2", [this.station, id]);
    return row?.library_id ?? null;
  }
  // Newest first, with how many times each was replayed and its last play (the first one, or its last replay).
  list(s: Slice): Promise<any[]> {
    return this.db.many(
      `SELECT t.*, (SELECT COUNT(*) FROM track_plays p WHERE p.track_id = t.id) AS plays, ${LAST_PLAYED} AS last_played_at
         FROM tracks t WHERE t.station_id = $1 ORDER BY t.played_at DESC, t.id DESC LIMIT $2 OFFSET $3`,
      [this.station, s.limit, s.offset],
    );
  }
  // A replay of a stored track (the repertoire); false when there is no such track.
  async recordPlay(p: { trackId: number; playedAt: number; day: string; number: number; block: number | null }): Promise<boolean> {
    const r = await this.db.query(
      "INSERT INTO track_plays (station_id, track_id, played_at, day, number, block) SELECT $1, id, $3, $4, $5, $6 FROM tracks WHERE station_id = $1 AND id = $2",
      [this.station, p.trackId, p.playedAt, p.day, p.number, p.block],
    );
    return r.rowCount > 0;
  }
  // The repertoire: the sheets of a genre and vibe (and style, as `rated`) of exactly that profile (null: none), rated
  // at least `min` and not played (first play or replay) since `since`; best first, then the least recently played.
  repertoire(genre: string, vibe: string, o: { profile: string | null; min: number; since: number; limit: number; only?: { style: string; first: string } }): Promise<{ id: number; sheet: unknown }[]> {
    const style = o.only ? STYLE_IS("$8", "$9") : "";
    return this.db.many(
      `SELECT id, sheet FROM (
         SELECT t.id, t.sheet, t.rating, ${LAST_PLAYED} AS last
         FROM tracks t WHERE t.station_id = $1 AND t.genre = $2 AND t.vibe = $3${style} AND t.profile IS NOT DISTINCT FROM $4 AND t.rating >= $5
       ) r WHERE last < $6 ORDER BY rating DESC, last ASC, id ASC LIMIT $7`,
      [this.station, genre, vibe, o.profile, o.min, o.since, o.limit, ...(o.only ? [o.only.first, o.only.style] : [])],
    );
  }
  async sheet(id: number): Promise<unknown | null> {
    const row = await this.db.one<{ sheet: unknown }>("SELECT sheet FROM tracks WHERE station_id = $1 AND id = $2", [this.station, id]);
    return row ? row.sheet : null;
  }
  // The new rating (null clears it); the old one, or undefined when there is no such track.
  rate(id: number, rating: number | null, at: number): Promise<{ old: number | null } | undefined> {
    return this.db.tx(async (t) => {
      const row = await t.one<{ rating: number | null }>("SELECT rating FROM tracks WHERE station_id = $1 AND id = $2 FOR UPDATE", [this.station, id]);
      if (!row) return undefined;
      await t.query("UPDATE tracks SET rating = $1, rated_at = $2 WHERE station_id = $3 AND id = $4", [rating, rating === null ? null : at, this.station, id]);
      return { old: row.rating };
    });
  }
  // The sheets of a genre and vibe rated at least `min` (best first) or at most `max` (worst first), newest on a tie.
  // `only`: just the sheets of that style, a sheet without one playing the genre's `first`.
  rated(genre: string, vibe: string, o: { min?: number; max?: number; limit: number; only?: { style: string; first: string } }): Promise<{ sheet: unknown; bpm: number }[]> {
    const best = o.min !== undefined;
    const style = o.only ? STYLE_IS("$6", "$7") : "";
    return this.db.many(
      `SELECT t.sheet, t.bpm FROM tracks t WHERE t.station_id = $1 AND t.genre = $2 AND t.vibe = $3${style} AND t.rating ${best ? ">=" : "<="} $4
       ORDER BY t.rating ${best ? "DESC" : "ASC"}, t.played_at DESC, t.id DESC LIMIT $5`,
      [this.station, genre, vibe, best ? o.min : o.max, o.limit, ...(o.only ? [o.only.first, o.only.style] : [])],
    );
  }
  // Old tracks go with their replays; old replays of a kept track go too.
  async deleteBefore(ms: number): Promise<number> {
    await this.db.query("DELETE FROM track_plays WHERE station_id = $1 AND played_at < $2", [this.station, ms]);
    return (await this.db.query("DELETE FROM tracks WHERE station_id = $1 AND played_at < $2", [this.station, ms])).rowCount;
  }
}

export type ReviewRow = { id: number; at: number; text: string; understood: Record<string, unknown>; expected: Record<string, unknown>; note: string | null };

export class ReviewsRepo extends Repo {
  insert(r: { at: number; day: string; text: string; understood: string; expected: string; note: string | null }): Promise<number> {
    return this.insertReturning(
      "INSERT INTO understanding_reviews (station_id, at, day, text, understood, expected, note) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)",
      [this.station, r.at, r.day, r.text, r.understood, r.expected, r.note],
    );
  }
  async list(limit: number): Promise<ReviewRow[]> {
    const rows = await this.db.many("SELECT * FROM understanding_reviews WHERE station_id = $1 ORDER BY at DESC, id DESC LIMIT $2", [this.station, limit]);
    return rows.map((r) => ({ id: r.id, at: r.at, text: r.text, understood: r.understood, expected: r.expected, note: r.note }));
  }
  async delete(id: number): Promise<boolean> {
    return (await this.db.query("DELETE FROM understanding_reviews WHERE station_id = $1 AND id = $2", [this.station, id])).rowCount > 0;
  }
  async deleteBefore(ms: number): Promise<number> {
    return (await this.db.query("DELETE FROM understanding_reviews WHERE station_id = $1 AND at < $2", [this.station, ms])).rowCount;
  }
}

export type DemoRow = { genre: string; style: string; rating: number; rated_at: number };

export class DemosRepo extends Repo {
  list(samples: string): Promise<DemoRow[]> {
    return this.db.many("SELECT genre, style, rating, rated_at FROM demo_ratings WHERE station_id = $1 AND samples = $2 ORDER BY genre, style", [this.station, samples]);
  }
  // The new rating (null clears it); the old one.
  rate(genre: string, style: string, samples: string, rating: number | null, at: number): Promise<number | null> {
    return this.db.tx(async (t) => {
      const key = [this.station, genre, style, samples];
      const row = await t.one<{ rating: number }>("SELECT rating FROM demo_ratings WHERE station_id = $1 AND genre = $2 AND style = $3 AND samples = $4", key);
      if (rating === null) await t.query("DELETE FROM demo_ratings WHERE station_id = $1 AND genre = $2 AND style = $3 AND samples = $4", key);
      else
        await t.query(
          "INSERT INTO demo_ratings (station_id, genre, style, samples, rating, rated_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (station_id, genre, style, samples) DO UPDATE SET rating = excluded.rating, rated_at = excluded.rated_at",
          [...key, rating, at],
        );
      return row ? row.rating : null;
    });
  }
}
