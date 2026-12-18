// The SQLite database behind the records (better-sqlite3). All SQL lives in controller/store/*, so another
// backend (PostgreSQL) would be a contained change: the repositories keep their method names and shapes.
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

// Versioned schema changes, applied in order, each in a transaction; PRAGMA user_version is the version.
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
     severity TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'high')),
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
  // 2: one row per Claude call (rounds and the composer, either engine), for costs and budgets. No user data.
  `CREATE TABLE claude_calls (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('round', 'composer')),
     model TEXT NOT NULL,
     engine TEXT NOT NULL CHECK (engine IN ('claude-code', 'api')),
     billing TEXT NOT NULL CHECK (billing IN ('api', 'subscription')),
     duration_ms INTEGER NOT NULL,
     input_tokens INTEGER NOT NULL,
     output_tokens INTEGER NOT NULL,
     cache_read_tokens INTEGER NOT NULL,
     cache_creation_tokens INTEGER NOT NULL,
     cost_usd REAL NOT NULL,
     ok INTEGER NOT NULL,
     usage_limit INTEGER NOT NULL
   );
   CREATE INDEX calls_at ON claude_calls (at);`,
  // 3: requests for artists, songs or styles we don't have, per Argentina day (counts and up to 2 example texts,
  // no authors; gone after 30 days with the rest of the chat-derived data), and the catalog backlog: only a name,
  // its kind and a total, kept (generic knowledge, no user data).
  `CREATE TABLE uncovered_requests (
     id INTEGER PRIMARY KEY,
     day TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('artist', 'song', 'genre', 'other')),
     name_key TEXT NOT NULL,
     name TEXT NOT NULL,
     mapped_to TEXT,
     count INTEGER NOT NULL,
     examples TEXT NOT NULL DEFAULT '[]',
     first_at INTEGER NOT NULL,
     last_at INTEGER NOT NULL,
     UNIQUE (day, kind, name_key)
   );
   CREATE INDEX uncovered_day ON uncovered_requests (day);
   CREATE TABLE catalog_backlog (
     id INTEGER PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('artist', 'song', 'genre', 'other')),
     name_key TEXT NOT NULL,
     name TEXT NOT NULL,
     total INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'investigando', 'agregado')),
     added_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     UNIQUE (kind, name_key)
   );`,
  // 4: "Lo entendió mal": a chat message an admin marked, what was understood and what it should have been. The
  // text is chat-derived: opt-in (settings.review) and pruned after review.days, 30 at most. No author.
  `CREATE TABLE understanding_reviews (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     text TEXT NOT NULL,
     understood TEXT NOT NULL,
     expected TEXT NOT NULL,
     note TEXT
   );
   CREATE INDEX reviews_at ON understanding_reviews (at);`,
  // 5: the Listening room (Sala de escucha): every track that played, with how it was made, its sheet and the
  // admin's rating. No user data: the vote is counts per value, the brief is the composer's input without chat text.
  `CREATE TABLE tracks (
     id INTEGER PRIMARY KEY,
     played_at INTEGER NOT NULL,
     day TEXT NOT NULL,
     number INTEGER NOT NULL,
     title TEXT NOT NULL,
     genre TEXT NOT NULL,
     vibe TEXT NOT NULL,
     bpm INTEGER NOT NULL,
     profile TEXT,
     source TEXT NOT NULL CHECK (source IN ('claude', 'procedural')),
     engine TEXT,
     model TEXT,
     brief TEXT NOT NULL DEFAULT '{}',
     round INTEGER,
     block INTEGER,
     votes TEXT NOT NULL DEFAULT '{}',
     cost_usd REAL NOT NULL DEFAULT 0,
     sheet TEXT NOT NULL,
     rating INTEGER CHECK (rating BETWEEN 1 AND 5),
     rated_at INTEGER
   );
   CREATE INDEX tracks_played_at ON tracks (played_at);
   CREATE INDEX tracks_rated ON tracks (genre, vibe, rating);`,
  // 6: the author's channel id (YouTube's authorDetails.channelId) next to the handle, so Moderación can block the
  // viewer and not the name. Like the handle it lives only here, and goes with the row (30 days at most).
  `ALTER TABLE security_events ADD COLUMN channel TEXT;`,
  // 7: the Sala de escucha's demos (#372): an admin's 1 to 5 for the demo of a Latin genre or style ('' for none),
  // per version of the samples it played with. Never read by the composer: a demo is a fixed procedural seed.
  `CREATE TABLE demo_ratings (
     genre TEXT NOT NULL,
     style TEXT NOT NULL DEFAULT '',
     samples TEXT NOT NULL,
     rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
     rated_at INTEGER NOT NULL,
     PRIMARY KEY (genre, style, samples)
   );`,
  // 8: the repertoire (#333): every replay of a stored track, as a play of the original (its row keeps the sheet and
  // the rating). Only ids, times and numbers; it goes with its track.
  `CREATE TABLE track_plays (
     id INTEGER PRIMARY KEY,
     track_id INTEGER NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
     played_at INTEGER NOT NULL,
     day TEXT NOT NULL,
     number INTEGER NOT NULL,
     block INTEGER
   );
   CREATE INDEX track_plays_track ON track_plays (track_id, played_at);
   CREATE INDEX track_plays_at ON track_plays (played_at);`,
  // 9: the library (#485): a recorded track is kept as a track of source 'library' with its manifest id (library_id),
  // no sheet. SQLite cannot change a CHECK, so the table is rebuilt with its ids (track_plays points at them), with
  // the foreign keys off for it (FOREIGN_KEYS_OFF).
  `CREATE TABLE tracks_new (
     id INTEGER PRIMARY KEY,
     played_at INTEGER NOT NULL,
     day TEXT NOT NULL,
     number INTEGER NOT NULL,
     title TEXT NOT NULL,
     genre TEXT NOT NULL,
     vibe TEXT NOT NULL,
     bpm INTEGER NOT NULL,
     profile TEXT,
     source TEXT NOT NULL CHECK (source IN ('claude', 'procedural', 'library')),
     engine TEXT,
     model TEXT,
     brief TEXT NOT NULL DEFAULT '{}',
     round INTEGER,
     block INTEGER,
     votes TEXT NOT NULL DEFAULT '{}',
     cost_usd REAL NOT NULL DEFAULT 0,
     sheet TEXT NOT NULL,
     rating INTEGER CHECK (rating BETWEEN 1 AND 5),
     rated_at INTEGER,
     library_id TEXT
   );
   INSERT INTO tracks_new (id, played_at, day, number, title, genre, vibe, bpm, profile, source, engine, model, brief, round, block, votes, cost_usd, sheet, rating, rated_at)
     SELECT id, played_at, day, number, title, genre, vibe, bpm, profile, source, engine, model, brief, round, block, votes, cost_usd, sheet, rating, rated_at FROM tracks;
   DROP TABLE tracks;
   ALTER TABLE tracks_new RENAME TO tracks;
   CREATE INDEX tracks_played_at ON tracks (played_at);
   CREATE INDEX tracks_rated ON tracks (genre, vibe, rating);
   CREATE INDEX tracks_library ON tracks (library_id, played_at);`,
  // 10: the vote announcements a pass reports (#518): counts sent and skipped by kind and reason, as JSON; never text.
  `ALTER TABLE rounds ADD COLUMN announcements TEXT;`,
  // 10: the library's naming calls (#501) are their own kind of Claude call, so Costs and the budget count them for
  // what they are and Inicio's per-track average (composer calls only) is untouched. SQLite cannot change a CHECK:
  // the table is rebuilt with its rows. Nothing references it.
  `CREATE TABLE claude_calls_new (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('round', 'composer', 'naming')),
     model TEXT NOT NULL,
     engine TEXT NOT NULL CHECK (engine IN ('claude-code', 'api')),
     billing TEXT NOT NULL CHECK (billing IN ('api', 'subscription')),
     duration_ms INTEGER NOT NULL,
     input_tokens INTEGER NOT NULL,
     output_tokens INTEGER NOT NULL,
     cache_read_tokens INTEGER NOT NULL,
     cache_creation_tokens INTEGER NOT NULL,
     cost_usd REAL NOT NULL,
     ok INTEGER NOT NULL,
     usage_limit INTEGER NOT NULL
   );
   INSERT INTO claude_calls_new SELECT id, at, day, kind, model, engine, billing, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, ok, usage_limit FROM claude_calls;
   DROP TABLE claude_calls;
   ALTER TABLE claude_calls_new RENAME TO claude_calls;
   CREATE INDEX calls_at ON claude_calls (at);`,
];
// The migrations (by index) that rebuild a table others reference: run with the foreign keys off, then checked.
const FOREIGN_KEYS_OFF = new Set([8]);

export function openDatabase(file: string): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  // Incremental vacuum has to be chosen before anything is written to a new file (even the WAL switch).
  if (version(db) === 0) db.pragma("auto_vacuum = INCREMENTAL");
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

export function version(db: Db): number {
  return Number(db.pragma("user_version", { simple: true }));
}

function migrate(db: Db): void {
  for (let v = version(db); v < MIGRATIONS.length; v++) {
    const keysOff = FOREIGN_KEYS_OFF.has(v) && Number(db.pragma("foreign_keys", { simple: true })) === 1;
    if (keysOff) db.pragma("foreign_keys = OFF"); // outside the transaction, where SQLite reads it
    try {
      db.transaction(() => {
        db.exec(MIGRATIONS[v]);
        if (keysOff && (db.pragma("foreign_key_check") as unknown[]).length) throw new Error(`migration ${v + 1}: a foreign key no longer holds`);
        db.pragma(`user_version = ${v + 1}`);
      })();
    } finally {
      if (keysOff) db.pragma("foreign_keys = ON");
    }
  }
}

// After pruning: give the freed pages back to the disk and refresh the planner's statistics.
export function maintain(db: Db): void {
  db.pragma("incremental_vacuum");
  db.pragma("optimize");
}

// The file and its WAL, in bytes.
export function sizeOnDisk(file: string): number {
  if (file === ":memory:") return 0;
  return [file, `${file}-wal`].reduce((n, f) => n + (fs.existsSync(f) ? fs.statSync(f).size : 0), 0);
}

// An online, consistent copy while the radio keeps writing.
export async function backupTo(db: Db, dest: string): Promise<void> {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await db.backup(dest);
}

// A backup copy keeps no security event from before `before` (ms): the copy's own journal, the rows deleted,
// and a full VACUUM so nothing of them lingers in free pages. The rest of the copy stays as it was.
export function pruneBackupCopy(file: string, before: number): number {
  const copy = new Database(file);
  try {
    copy.pragma("journal_mode = DELETE");
    const removed = copy.prepare("DELETE FROM security_events WHERE at < ?").run(before).changes;
    copy.exec("VACUUM");
    return removed;
  } finally {
    copy.close();
  }
}
