// Repositories: every SQL statement the records use, behind small methods with plain rows in and out. Each one is
// built for one station (#594): every insert writes its id, and every select, update and delete is filtered by it.
// Values always go as $n parameters; only fixed table and column names are written into the SQL.
import { likeText, type Db } from "./db.ts";

export type Window = { startMs: number; endMs: number };
export type Slice = { limit: number; offset: number };

export type RoundInsert = {
  at: number; day: string; round: number | null; skipped: string | null; mode: string;
  messages: number; valid: number; greetings: number; filtered: number;
  filteredBy: string; groups: string; decision: string | null; errors: string; brainMs: number | null;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number;
  announcements: string | null;
};

export type RoundFilter = Window & { outcome?: "ok" | "skipped" | "error" | null; text?: string | null };

// "$1, $2, …" for n values starting after `from`.
const marks = (from: number, n: number) => Array.from({ length: n }, (_, i) => `$${from + i + 1}`).join(", ");

// Builds a WHERE clause whose first parameter is the station, then the window.
class Where {
  parts: string[];
  args: unknown[];
  constructor(station: string, w?: Window) {
    this.parts = ["station_id = $1"];
    this.args = [station];
    if (w) {
      this.add("at >= ?", w.startMs);
      this.add("at < ?", w.endMs);
    }
  }
  // Each "?" becomes the next $n.
  add(sql: string, ...values: unknown[]): this {
    let i = 0;
    const base = this.args.length;
    this.parts.push(sql.replace(/\?/g, () => `$${base + ++i}`));
    this.args.push(...values);
    return this;
  }
  get clause() {
    return this.parts.join(" AND ");
  }
  // The $n of the parameters that come after the clause's.
  after(k = 1) {
    return `$${this.args.length + k}`;
  }
}

abstract class Repo {
  protected db: Db;
  protected station: string;
  constructor(db: Db, station: string) {
    this.db = db;
    this.station = station;
  }
  protected async addRow(table: string, row: Record<string, unknown>): Promise<number> {
    const cols = ["station_id", ...Object.keys(row)];
    const r = await this.db.one<{ id: number }>(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${marks(0, cols.length)}) RETURNING id`, [this.station, ...Object.values(row)]);
    return r!.id;
  }
  protected async changes(sql: string, params: unknown[]): Promise<number> {
    return (await this.db.query(sql, params)).rowCount;
  }
}

export class RoundsRepo extends Repo {
  insert(r: RoundInsert): Promise<number> {
    return this.addRow("rounds", {
      at: r.at, day: r.day, round: r.round, skipped: r.skipped, mode: r.mode, messages: r.messages, valid: r.valid, greetings: r.greetings,
      filtered: r.filtered, filtered_by: r.filteredBy, groups: r.groups, decision: r.decision, errors: r.errors, brain_ms: r.brainMs,
      input_tokens: r.inputTokens, output_tokens: r.outputTokens, cache_read_tokens: r.cacheReadTokens, cache_creation_tokens: r.cacheCreationTokens, cost_usd: r.costUsd,
      announcements: r.announcements,
    });
  }
  #where(f: RoundFilter) {
    const w = new Where(this.station, f);
    if (f.outcome === "ok") w.add("skipped IS NULL AND errors = '[]'::jsonb");
    if (f.outcome === "skipped") w.add("skipped IS NOT NULL");
    if (f.outcome === "error") w.add("errors <> '[]'::jsonb");
    if (f.text) {
      const like = likeText(f.text);
      w.add("(decision::text LIKE ? ESCAPE '\\' OR groups::text LIKE ? ESCAPE '\\' OR errors::text LIKE ? ESCAPE '\\')", like, like, like);
    }
    return w;
  }
  async count(f: RoundFilter): Promise<number> {
    const w = this.#where(f);
    return (await this.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM rounds WHERE ${w.clause}`, w.args))!.n;
  }
  list(f: RoundFilter, s: Slice): Promise<any[]> {
    const w = this.#where(f);
    return this.db.many(`SELECT * FROM rounds WHERE ${w.clause} ORDER BY at DESC, id DESC LIMIT ${w.after(1)} OFFSET ${w.after(2)}`, [...w.args, s.limit, s.offset]);
  }
  get(id: number): Promise<any> {
    return this.db.one("SELECT * FROM rounds WHERE station_id = $1 AND id = $2", [this.station, id]);
  }
  deleteBefore(ms: number): Promise<number> {
    return this.changes("DELETE FROM rounds WHERE station_id = $1 AND at < $2", [this.station, ms]);
  }
  // Request labels come from the chat: after their window the round keeps only its numbers.
  clearLabelsBefore(ms: number): Promise<number> {
    return this.changes("UPDATE rounds SET groups = '[]'::jsonb WHERE station_id = $1 AND at < $2 AND groups <> '[]'::jsonb", [this.station, ms]);
  }
}

export type SecurityInsert = { at: number; day: string; type: string; severity: string; author: string | null; channel: string | null; excerpt: string | null; details: string };
export type SecurityFilter = Window & { types: string[]; severities: string[]; text: string | null };

export class SecurityRepo extends Repo {
  insert(e: SecurityInsert): Promise<number> {
    return this.addRow("security_events", { at: e.at, day: e.day, type: e.type, severity: e.severity, author: e.author, channel: e.channel, excerpt: e.excerpt, details: e.details });
  }
  #where(f: SecurityFilter) {
    const w = new Where(this.station, f);
    if (f.types.length) w.add(`type IN (${f.types.map(() => "?").join(", ")})`, ...f.types);
    if (f.severities.length) w.add(`severity IN (${f.severities.map(() => "?").join(", ")})`, ...f.severities);
    if (f.text) {
      const like = likeText(f.text);
      w.add("(author LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\' OR details::text LIKE ? ESCAPE '\\')", like, like, like);
    }
    return w;
  }
  async count(f: SecurityFilter): Promise<number> {
    const w = this.#where(f);
    return (await this.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM security_events WHERE ${w.clause}`, w.args))!.n;
  }
  list(f: SecurityFilter, s: Slice, order: "newest" | "oldest"): Promise<any[]> {
    const w = this.#where(f);
    const by = order === "newest" ? "at DESC, id DESC" : "at ASC, id ASC";
    return this.db.many(`SELECT * FROM security_events WHERE ${w.clause} ORDER BY ${by} LIMIT ${w.after(1)} OFFSET ${w.after(2)}`, [...w.args, s.limit, s.offset]);
  }
  countsByDay(w: Window): Promise<{ day: string; type: string; severity: string; n: number }[]> {
    return this.db.many("SELECT day, type, severity, COUNT(*) AS n FROM security_events WHERE station_id = $1 AND at >= $2 AND at < $3 GROUP BY day, type, severity", [this.station, w.startMs, w.endMs]);
  }
  async existsOn(day: string, type: string): Promise<boolean> {
    return Boolean(await this.db.one("SELECT 1 FROM security_events WHERE station_id = $1 AND day = $2 AND type = $3 LIMIT 1", [this.station, day, type]));
  }
  latestOf(type: string): Promise<any> {
    return this.db.one("SELECT * FROM security_events WHERE station_id = $1 AND type = $2 ORDER BY at DESC, id DESC LIMIT 1", [this.station, type]);
  }
  deleteBefore(ms: number): Promise<number> {
    return this.changes("DELETE FROM security_events WHERE station_id = $1 AND at < $2", [this.station, ms]);
  }
}

export type AuditInsert = { at: number; day: string; actor: string; action: string; target: string | null; ip: string | null; details: string };
export type AuditFilter = Window & { actor: string | null; action: string | null };

// The admin audit: written with the running station; an entry of no station (station_id NULL) is every station's.
export class AuditRepo extends Repo {
  insert(e: AuditInsert): Promise<number> {
    return this.addRow("admin_audit", { at: e.at, day: e.day, actor: e.actor, action: e.action, target: e.target, ip: e.ip, details: e.details });
  }
  #where(f: AuditFilter) {
    const w = new Where(this.station, f);
    w.parts[0] = "(station_id = $1 OR station_id IS NULL)";
    if (f.actor) w.add("actor = ?", f.actor);
    if (f.action) w.add("action = ?", f.action);
    return w;
  }
  async count(f: AuditFilter): Promise<number> {
    const w = this.#where(f);
    return (await this.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM admin_audit WHERE ${w.clause}`, w.args))!.n;
  }
  list(f: AuditFilter, s: Slice): Promise<any[]> {
    const w = this.#where(f);
    return this.db.many(`SELECT * FROM admin_audit WHERE ${w.clause} ORDER BY at DESC, id DESC LIMIT ${w.after(1)} OFFSET ${w.after(2)}`, [...w.args, s.limit, s.offset]);
  }
  // Only this station's own entries: one station's retention never deletes what is every station's.
  deleteBefore(ms: number): Promise<number> {
    return this.changes("DELETE FROM admin_audit WHERE station_id = $1 AND at < $2", [this.station, ms]);
  }
}

export type CallInsert = {
  at: number; day: string; kind: "round" | "composer" | "naming"; model: string; engine: "claude-code" | "api"; billing: "api" | "subscription"; durationMs: number;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number; ok: number; usageLimit: number;
};

export class CallsRepo extends Repo {
  insert(c: CallInsert): Promise<number> {
    return this.addRow("claude_calls", {
      at: c.at, day: c.day, kind: c.kind, model: c.model, engine: c.engine, billing: c.billing, duration_ms: c.durationMs, input_tokens: c.inputTokens,
      output_tokens: c.outputTokens, cache_read_tokens: c.cacheReadTokens, cache_creation_tokens: c.cacheCreationTokens, cost_usd: c.costUsd, ok: c.ok, usage_limit: c.usageLimit,
    });
  }
  between(w: Window): Promise<any[]> {
    return this.db.many("SELECT * FROM claude_calls WHERE station_id = $1 AND at >= $2 AND at < $3 ORDER BY at, id", [this.station, w.startMs, w.endMs]);
  }
  deleteBefore(ms: number): Promise<number> {
    return this.changes("DELETE FROM claude_calls WHERE station_id = $1 AND at < $2", [this.station, ms]);
  }
}

export class DailyRepo extends Repo {
  async load(day: string): Promise<string | null> {
    const row = await this.db.one<{ data: string }>("SELECT data::text AS data FROM daily_stats WHERE station_id = $1 AND day = $2", [this.station, day]);
    return row ? row.data : null;
  }
  async save(day: string, data: string): Promise<void> {
    await this.db.query("INSERT INTO daily_stats (station_id, day, data) VALUES ($1, $2, $3) ON CONFLICT (station_id, day) DO UPDATE SET data = excluded.data", [this.station, day, data]);
  }
  async insertIfMissing(day: string, data: string): Promise<boolean> {
    return (await this.changes("INSERT INTO daily_stats (station_id, day, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [this.station, day, data])) > 0;
  }
  deleteBefore(day: string): Promise<number> {
    return this.changes("DELETE FROM daily_stats WHERE station_id = $1 AND day < $2", [this.station, day]);
  }
  // The day's top requests come from the chat: after their window the summary keeps only its numbers.
  clearRequestsBefore(day: string): Promise<number> {
    return this.changes(
      `UPDATE daily_stats SET data = jsonb_set(data, '{requests}', '{}'::jsonb)
        WHERE station_id = $1 AND day < $2 AND COALESCE(jsonb_typeof(data -> 'requests'), 'null') <> 'null' AND data -> 'requests' <> '{}'::jsonb`,
      [this.station, day],
    );
  }
}

export type UncoveredInsert = { day: string; at: number; kind: string; key: string; name: string; mappedTo: string | null; count: number; example: string | null };
export type UncoveredRow = { kind: string; key: string; name: string; mappedTo: string | null; count: number; examples: string[]; firstAt: number; lastAt: number };
export const EXAMPLES_KEPT = 2;

export class UncoveredRepo extends Repo {
  async add(u: UncoveredInsert): Promise<void> {
    await this.db.tx(async (t) => {
      const row = await t.one<{ id: number; examples: string[] }>(
        "SELECT id, examples FROM uncovered_requests WHERE station_id = $1 AND day = $2 AND kind = $3 AND name_key = $4 FOR UPDATE",
        [this.station, u.day, u.kind, u.key],
      );
      if (!row) {
        await t.query(
          "INSERT INTO uncovered_requests (station_id, day, kind, name_key, name, mapped_to, count, examples, first_at, last_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)",
          [this.station, u.day, u.kind, u.key, u.name, u.mappedTo, u.count, JSON.stringify(u.example ? [u.example] : []), u.at],
        );
        return;
      }
      const examples = [...row.examples];
      if (u.example && examples.length < EXAMPLES_KEPT && !examples.includes(u.example)) examples.push(u.example);
      await t.query("UPDATE uncovered_requests SET count = count + $1, mapped_to = COALESCE($2, mapped_to), examples = $3, last_at = GREATEST(last_at, $4) WHERE id = $5", [
        u.count, u.mappedTo, JSON.stringify(examples), u.at, row.id,
      ]);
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
    return rows.map((r) => ({ ...r, examples: [...new Set((r.examples as string[][]).flat())].slice(0, EXAMPLES_KEPT) })) as UncoveredRow[];
  }
  async total(kind: string, key: string): Promise<number> {
    return (await this.db.one<{ n: number }>("SELECT COALESCE(SUM(count), 0) AS n FROM uncovered_requests WHERE station_id = $1 AND kind = $2 AND name_key = $3", [this.station, kind, key]))!.n;
  }
  deleteBefore(day: string): Promise<number> {
    return this.changes("DELETE FROM uncovered_requests WHERE station_id = $1 AND day < $2", [this.station, day]);
  }
}

export const BACKLOG_STATUSES = ["pendiente", "investigando", "agregado"] as const;
export type BacklogRow = { id: number; kind: string; name: string; total: number; status: (typeof BACKLOG_STATUSES)[number]; addedAt: number; updatedAt: number };

export class BacklogRepo extends Repo {
  // Adds it, or brings its total up to date (the status stays).
  async upsert(kind: string, key: string, name: string, total: number, at: number): Promise<number> {
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO catalog_backlog (station_id, kind, name_key, name, total, added_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (station_id, kind, name_key) DO UPDATE SET total = GREATEST(catalog_backlog.total, excluded.total), updated_at = excluded.updated_at RETURNING id`,
      [this.station, kind, key, name, total, at],
    );
    return row!.id;
  }
  list(): Promise<BacklogRow[]> {
    return this.db.many(
      `SELECT id, kind, name, total, status, added_at AS "addedAt", updated_at AS "updatedAt" FROM catalog_backlog WHERE station_id = $1 ORDER BY status = 'agregado', total DESC, id`,
      [this.station],
    );
  }
  async setStatus(id: number, status: string, at: number): Promise<boolean> {
    return (await this.changes("UPDATE catalog_backlog SET status = $1, updated_at = $2 WHERE station_id = $3 AND id = $4", [status, at, this.station, id])) > 0;
  }
}

export type TrackInsert = {
  playedAt: number; day: string; number: number; title: string; genre: string; vibe: string; bpm: number; profile: string | null;
  source: "claude" | "procedural" | "library"; engine: string | null; model: string | null; brief: string; round: number | null; block: number | null;
  votes: string; costUsd: number; sheet: string; libraryId?: string | null;
};

// A track's last play: the first one, or its last replay.
const LAST_PLAYED = "GREATEST(t.played_at, COALESCE((SELECT MAX(p.played_at) FROM track_plays p WHERE p.track_id = t.id), 0))";

export class TracksRepo extends Repo {
  insert(t: TrackInsert): Promise<number> {
    return this.addRow("tracks", {
      played_at: t.playedAt, day: t.day, number: t.number, title: t.title, genre: t.genre, vibe: t.vibe, bpm: t.bpm, profile: t.profile, source: t.source,
      engine: t.engine, model: t.model, brief: t.brief, round: t.round, block: t.block, votes: t.votes, cost_usd: t.costUsd, sheet: t.sheet, library_id: t.libraryId ?? null,
    });
  }
  async count(): Promise<number> {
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
      `SELECT t.*, t.sheet::text AS sheet, (SELECT COUNT(*) FROM track_plays p WHERE p.track_id = t.id) AS plays, ${LAST_PLAYED} AS last_played_at
         FROM tracks t WHERE t.station_id = $1 ORDER BY t.played_at DESC, t.id DESC LIMIT $2 OFFSET $3`,
      [this.station, s.limit, s.offset],
    );
  }
  // A replay of a stored track (the repertoire); false when there is no such track.
  async recordPlay(p: { trackId: number; playedAt: number; day: string; number: number; block: number | null }): Promise<boolean> {
    const n = await this.changes(
      "INSERT INTO track_plays (station_id, track_id, played_at, day, number, block) SELECT $1, id, $3, $4, $5, $6 FROM tracks WHERE station_id = $1 AND id = $2",
      [this.station, p.trackId, p.playedAt, p.day, p.number, p.block],
    );
    return n > 0;
  }
  // The repertoire: the sheets of a genre and vibe (and style, as `rated`) of exactly that profile (null: none), rated
  // at least `min` and not played (first play or replay) since `since`; best first, then the least recently played.
  repertoire(genre: string, vibe: string, o: { profile: string | null; min: number; since: number; limit: number; only?: { style: string; first: string } }): Promise<{ id: number; sheet: string }[]> {
    const w = new Where(this.station).add("t.genre = ?", genre).add("t.vibe = ?", vibe);
    w.parts[0] = "t.station_id = $1";
    if (o.only) w.add("COALESCE(t.sheet ->> 'style', ?) = ?", o.only.first, o.only.style);
    w.add("t.profile IS NOT DISTINCT FROM ?", o.profile).add("t.rating >= ?", o.min);
    return this.db.many(
      `SELECT id, sheet FROM (
         SELECT t.id, t.sheet::text AS sheet, t.rating, ${LAST_PLAYED} AS last FROM tracks t WHERE ${w.clause}
       ) r WHERE last < ${w.after(1)} ORDER BY rating DESC, last ASC, id ASC LIMIT ${w.after(2)}`,
      [...w.args, o.since, o.limit],
    );
  }
  async sheet(id: number): Promise<string | null> {
    const row = await this.db.one<{ sheet: string }>("SELECT sheet::text AS sheet FROM tracks WHERE station_id = $1 AND id = $2", [this.station, id]);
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
  rated(genre: string, vibe: string, o: { min?: number; max?: number; limit: number; only?: { style: string; first: string } }): Promise<{ sheet: string; bpm: number }[]> {
    const best = o.min !== undefined;
    const w = new Where(this.station).add("genre = ?", genre).add("vibe = ?", vibe);
    if (o.only) w.add("COALESCE(sheet ->> 'style', ?) = ?", o.only.first, o.only.style);
    w.add(`rating ${best ? ">=" : "<="} ?`, best ? o.min : o.max);
    return this.db.many(`SELECT sheet::text AS sheet, bpm FROM tracks WHERE ${w.clause} ORDER BY rating ${best ? "DESC" : "ASC"}, played_at DESC, id DESC LIMIT ${w.after(1)}`, [...w.args, o.limit]);
  }
  // Old tracks go with their replays; old replays of a kept track go too.
  async deleteBefore(ms: number): Promise<number> {
    await this.changes("DELETE FROM track_plays WHERE station_id = $1 AND played_at < $2", [this.station, ms]);
    return this.changes("DELETE FROM tracks WHERE station_id = $1 AND played_at < $2", [this.station, ms]);
  }
}

export type ReviewRow = { id: number; at: number; text: string; understood: Record<string, unknown>; expected: Record<string, unknown>; note: string | null };

export class ReviewsRepo extends Repo {
  insert(r: { at: number; day: string; text: string; understood: string; expected: string; note: string | null }): Promise<number> {
    return this.addRow("understanding_reviews", { at: r.at, day: r.day, text: r.text, understood: r.understood, expected: r.expected, note: r.note });
  }
  async list(limit: number): Promise<ReviewRow[]> {
    const rows = await this.db.many("SELECT * FROM understanding_reviews WHERE station_id = $1 ORDER BY at DESC, id DESC LIMIT $2", [this.station, limit]);
    return rows.map((r) => ({ id: r.id, at: r.at, text: r.text, understood: r.understood, expected: r.expected, note: r.note }));
  }
  async delete(id: number): Promise<boolean> {
    return (await this.changes("DELETE FROM understanding_reviews WHERE station_id = $1 AND id = $2", [this.station, id])) > 0;
  }
  deleteBefore(ms: number): Promise<number> {
    return this.changes("DELETE FROM understanding_reviews WHERE station_id = $1 AND at < $2", [this.station, ms]);
  }
}

export class DemoRepo extends Repo {
  list(samples: string): Promise<{ genre: string; style: string; rating: number; rated_at: number }[]> {
    return this.db.many("SELECT genre, style, rating, rated_at FROM demo_ratings WHERE station_id = $1 AND samples = $2 ORDER BY genre, style", [this.station, samples]);
  }
  async get(genre: string, style: string, samples: string): Promise<number | null> {
    const row = await this.db.one<{ rating: number }>("SELECT rating FROM demo_ratings WHERE station_id = $1 AND genre = $2 AND style = $3 AND samples = $4", [this.station, genre, style, samples]);
    return row ? row.rating : null;
  }
  async set(genre: string, style: string, samples: string, rating: number | null, at: number): Promise<void> {
    if (rating === null) await this.db.query("DELETE FROM demo_ratings WHERE station_id = $1 AND genre = $2 AND style = $3 AND samples = $4", [this.station, genre, style, samples]);
    else
      await this.db.query(
        `INSERT INTO demo_ratings (station_id, genre, style, samples, rating, rated_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (station_id, genre, style, samples) DO UPDATE SET rating = excluded.rating, rated_at = excluded.rated_at`,
        [this.station, genre, style, samples, rating, at],
      );
  }
}

// ---- the library (#596) ---------------------------------------------------------------------------------------
// library_tracks is shared by every station; library_station holds what one station decided, a row only where it
// decided something: a track with none reads as pending and unrated for it.

export type LibraryRowStatus = "pending" | "approved" | "discarded";
export type LibraryRow = {
  id: string;
  sha256: string;
  genre: string; // a catalog value: "cumbia", or "cumbia/villera" for a style
  vibe: "tranqui" | "arriba" | "de noche";
  sizeBytes: number;
  durationSeconds: number;
  bpm: number | null;
  key: string | null;
  loudnessLufs: number;
  gainDb: number;
  name?: string;
  status: LibraryRowStatus;
  rating: number | null;
  importedAt: string; // ISO
  provenance: { tool: string; version: string; modelLicense: string; generatedAt: string; prompt: string; seed?: number | null };
};

const LIBRARY_COLUMNS = "t.id, t.sha256, t.genre, t.style, t.vibe, t.size_bytes, t.duration_seconds, t.bpm, t.key, t.loudness_lufs, t.gain_db, t.name, t.imported_at, t.provenance";

function libraryRow(r: Record<string, any>, status: LibraryRowStatus, rating: number | null): LibraryRow {
  return {
    id: r.id,
    sha256: String(r.sha256).trim(),
    genre: r.style ? `${r.genre}/${r.style}` : r.genre,
    vibe: r.vibe,
    sizeBytes: Number(r.size_bytes),
    durationSeconds: Number(r.duration_seconds),
    bpm: r.bpm === null ? null : Number(r.bpm),
    key: r.key,
    loudnessLufs: Number(r.loudness_lufs),
    gainDb: Number(r.gain_db),
    ...(r.name !== null && { name: r.name }),
    status,
    rating: rating === null || rating === undefined ? null : Number(rating),
    importedAt: new Date(Number(r.imported_at)).toISOString(),
    provenance: typeof r.provenance === "string" ? JSON.parse(r.provenance) : r.provenance,
  };
}

export class LibraryRepo {
  readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  // Every track as `station` sees it: its own status and rating, pending and unrated where it decided nothing.
  async view(station: string): Promise<LibraryRow[]> {
    const rows = await this.db.many(
      `SELECT ${LIBRARY_COLUMNS}, s.status AS station_status, s.rating AS station_rating
       FROM library_tracks t LEFT JOIN library_station s ON s.track_id = t.id AND s.station_id = $1
       ORDER BY t.imported_at, t.id`,
      [station],
    );
    return rows.map((r) => libraryRow(r, r.station_status ?? "pending", r.station_rating ?? null));
  }

  // Every track with its own (import) status, no station's.
  async all(): Promise<LibraryRow[]> {
    const rows = await this.db.many(`SELECT ${LIBRARY_COLUMNS}, t.status, t.rating FROM library_tracks t ORDER BY t.imported_at, t.id`);
    return rows.map((r) => libraryRow(r, r.status, r.rating));
  }

  // A new track; `ratedAt` for a rating it carries. Throws on a repeated id, sha256 or name (the constraints).
  async insert(t: LibraryRow, nameFolded: string | null, ratedAt: number | null = null): Promise<void> {
    const [genre, style] = t.genre.split("/");
    await this.db.query(
      `INSERT INTO library_tracks (id, sha256, genre, style, vibe, bucket, size_bytes, duration_seconds, bpm, key, loudness_lufs, gain_db, name, name_folded, status, rating, rated_at, imported_at, provenance)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        t.id, t.sha256, genre, style ?? null, t.vibe, `${genre}${style ? `-${style}` : ""}-${t.vibe.replace(/ /g, "-")}`, t.sizeBytes, t.durationSeconds, t.bpm, t.key,
        t.loudnessLufs, t.gainDb, t.name ?? null, t.name === undefined ? null : nameFolded, t.status, t.rating, ratedAt, Date.parse(t.importedAt) || 0, JSON.stringify(t.provenance),
      ],
    );
  }

  // A station's status for these tracks, inserted or updated (keyed on station and track).
  async setStatus(station: string, ids: string[], status: LibraryRowStatus): Promise<void> {
    for (const id of ids) {
      await this.db.query(
        `INSERT INTO library_station (station_id, track_id, status) VALUES ($1, $2, $3)
         ON CONFLICT (station_id, track_id) DO UPDATE SET status = excluded.status`,
        [station, id, status],
      );
    }
  }

  async rate(station: string, id: string, rating: number | null, at: number): Promise<void> {
    await this.db.query(
      `INSERT INTO library_station (station_id, track_id, rating, rated_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (station_id, track_id) DO UPDATE SET rating = excluded.rating, rated_at = excluded.rated_at`,
      [station, id, rating, rating === null ? null : at],
    );
  }

  // A station's whole decision at once (the migration of a station's old manifest).
  async setStation(station: string, id: string, status: LibraryRowStatus, rating: number | null, ratedAt: number | null): Promise<void> {
    await this.db.query(
      `INSERT INTO library_station (station_id, track_id, status, rating, rated_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (station_id, track_id) DO UPDATE SET status = excluded.status, rating = excluded.rating, rated_at = excluded.rated_at`,
      [station, id, status, rating, ratedAt],
    );
  }

  async rename(id: string, name: string, nameFolded: string): Promise<number> {
    return (await this.db.query("UPDATE library_tracks SET name = $2, name_folded = $3 WHERE id = $1", [id, name, nameFolded])).rowCount;
  }

  async count(): Promise<number> {
    return (await this.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM library_tracks"))!.n;
  }
}
