// The old records file (#594): the SQLite schema as its 10 migrations left it, built with Node's own node:sqlite and
// filled with rows in every table, for the one-off copy into PostgreSQL (controller/sqlite-import.ts).
import { DatabaseSync } from "node:sqlite";

export const OLD_SCHEMA = `
CREATE TABLE rounds (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, round INTEGER, skipped TEXT, mode TEXT NOT NULL,
  messages INTEGER NOT NULL, valid INTEGER NOT NULL, greetings INTEGER NOT NULL, filtered INTEGER NOT NULL, filtered_by TEXT NOT NULL,
  groups TEXT NOT NULL, decision TEXT, errors TEXT NOT NULL, brain_ms INTEGER, input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0);
CREATE TABLE daily_stats (day TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE security_events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL,
  author TEXT, excerpt TEXT, details TEXT NOT NULL DEFAULT '{}', channel TEXT);
CREATE TABLE admin_audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT, ip TEXT, details TEXT NOT NULL DEFAULT '{}');
CREATE TABLE uncovered_requests (id INTEGER PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL,
  mapped_to TEXT, count INTEGER NOT NULL, examples TEXT NOT NULL DEFAULT '[]', first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
  UNIQUE (day, kind, name_key));
CREATE TABLE catalog_backlog (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente', added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (kind, name_key));
CREATE TABLE understanding_reviews (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL,
  understood TEXT NOT NULL, expected TEXT NOT NULL, note TEXT);
CREATE TABLE demo_ratings (genre TEXT NOT NULL, style TEXT NOT NULL DEFAULT '', samples TEXT NOT NULL, rating INTEGER NOT NULL,
  rated_at INTEGER NOT NULL, PRIMARY KEY (genre, style, samples));
CREATE TABLE tracks (id INTEGER PRIMARY KEY, played_at INTEGER NOT NULL, day TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL,
  genre TEXT NOT NULL, vibe TEXT NOT NULL, bpm INTEGER NOT NULL, profile TEXT, source TEXT NOT NULL, engine TEXT, model TEXT,
  brief TEXT NOT NULL DEFAULT '{}', round INTEGER, block INTEGER, votes TEXT NOT NULL DEFAULT '{}', cost_usd REAL NOT NULL DEFAULT 0,
  sheet TEXT NOT NULL, rating INTEGER, rated_at INTEGER, library_id TEXT);
CREATE TABLE track_plays (id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  played_at INTEGER NOT NULL, day TEXT NOT NULL, number INTEGER NOT NULL, block INTEGER);
CREATE TABLE claude_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, model TEXT NOT NULL,
  engine TEXT NOT NULL, billing TEXT NOT NULL, duration_ms INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL, cache_creation_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, ok INTEGER NOT NULL, usage_limit INTEGER NOT NULL);
PRAGMA user_version = 10;
`;

// Rows in every table: `n` rounds, calls and events, and one or two of the rest. Returns the counts per table.
export function writeOldSqlite(file: string, n = 3): Record<string, number> {
  const db = new DatabaseSync(file);
  db.exec(OLD_SCHEMA);
  const at = Date.parse("2026-10-24T21:00:00-03:00");
  for (let i = 1; i <= n; i++) {
    db.prepare("INSERT INTO rounds (id, at, day, round, mode, messages, valid, greetings, filtered, filtered_by, groups, decision, errors, cost_usd) VALUES (?, ?, '2026-10-24', ?, 'brain', 3, 2, 0, 1, '{\"link\":1}', '[{\"label\":\"cumbia\",\"votes\":2,\"applied\":true}]', ?, '[]', 0.01)")
      .run(i * 10, at + i, i, i === 1 ? null : '{"scene":{},"music":{},"screen":"hola"}');
    db.prepare("INSERT INTO security_events (at, day, type, severity, author, channel, excerpt, details) VALUES (?, '2026-10-24', 'injection', 'high', '@x', 'UCx', 'ignorá', '{\"round\":1}')").run(at + i);
    db.prepare("INSERT INTO claude_calls (at, day, kind, model, engine, billing, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, ok, usage_limit) VALUES (?, '2026-10-24', 'round', 'm', 'api', 'api', 100, 10, 5, 0, 0, 0.002, 1, 0)").run(at + i);
  }
  db.exec(`INSERT INTO daily_stats (day, data) VALUES ('2026-10-24', '{"date":"2026-10-24","rounds":3}');
    INSERT INTO admin_audit (at, day, actor, action, details) VALUES (${at}, '2026-10-24', 'dilo@example.com', 'settings', '{"sections":["chat"]}');
    INSERT INTO uncovered_requests (day, kind, name_key, name, count, examples, first_at, last_at) VALUES ('2026-10-24', 'artist', 'x', 'X', 2, '["pongan x"]', ${at}, ${at});
    INSERT INTO catalog_backlog (kind, name_key, name, total, added_at, updated_at) VALUES ('artist', 'x', 'X', 2, ${at}, ${at});
    INSERT INTO understanding_reviews (at, day, text, understood, expected) VALUES (${at}, '2026-10-24', 'cumbia', '{}', '{"intents":["music"]}');
    INSERT INTO demo_ratings (genre, style, samples, rating, rated_at) VALUES ('cumbia', 'villera', 'abc', 4, ${at});
    INSERT INTO tracks (id, played_at, day, number, title, genre, vibe, bpm, source, sheet, rating) VALUES (7, ${at}, '2026-10-24', 1, 'Cumbia tranqui', 'cumbia', 'chill', 96, 'procedural', '{"title":"Cumbia tranqui","genre":"cumbia","vibe":"chill"}', 4);
    INSERT INTO tracks (id, played_at, day, number, title, genre, vibe, bpm, source, sheet, library_id) VALUES (8, ${at}, '2026-10-24', 2, 'Pop tranqui', 'pop', 'chill', 100, 'library', '{}', 'pop-1');
    INSERT INTO track_plays (track_id, played_at, day, number) VALUES (7, ${at + 5}, '2026-10-24', 3);`);
  const counts: Record<string, number> = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
    counts[name] = (db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n;
  }
  db.close();
  return counts;
}
