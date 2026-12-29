// C2 (#594): `npm run data:migrate-sqlite -- <diluxone.db>` copies every row of the old SQLite file into PostgreSQL
// under mar-de-ajo, in one transaction, refusing a target that holds records; it prints counts per table and never
// writes the source (its sha256 is unchanged). The old file is built here with Node's own node:sqlite.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { importSqlite } from "../controller/sqlite-import.ts";
import { Storage } from "../controller/storage.ts";
import { RECORD_TABLES } from "../controller/store/migrations.ts";
import { openMigratedDb } from "./helpers/pg.mts";
import { startTestDatabaseServer } from "./helpers/pg-server.mts";

const ROOT = path.join(import.meta.dirname, "..");
const DAY = "2026-11-10";
const AT = Date.parse(`${DAY}T12:00:00-03:00`);

// The schema the SQLite records had at their last version (user_version 10), and one row or two in every table.
const OLD_SCHEMA = `
  CREATE TABLE rounds (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, round INTEGER, skipped TEXT, mode TEXT NOT NULL, messages INTEGER NOT NULL, valid INTEGER NOT NULL, greetings INTEGER NOT NULL, filtered INTEGER NOT NULL, filtered_by TEXT NOT NULL, groups TEXT NOT NULL, decision TEXT, errors TEXT NOT NULL, brain_ms INTEGER, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0);
  CREATE TABLE daily_stats (day TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE security_events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL, author TEXT, excerpt TEXT, details TEXT NOT NULL DEFAULT '{}', channel TEXT);
  CREATE TABLE admin_audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, ip TEXT, details TEXT NOT NULL DEFAULT '{}');
  CREATE TABLE claude_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, model TEXT NOT NULL, engine TEXT NOT NULL, billing TEXT NOT NULL, duration_ms INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, cache_creation_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, ok INTEGER NOT NULL, usage_limit INTEGER NOT NULL);
  CREATE TABLE uncovered_requests (id INTEGER PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, mapped_to TEXT, count INTEGER NOT NULL, examples TEXT NOT NULL DEFAULT '[]', first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, UNIQUE (day, kind, name_key));
  CREATE TABLE catalog_backlog (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pendiente', added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (kind, name_key));
  CREATE TABLE understanding_reviews (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, understood TEXT NOT NULL, expected TEXT NOT NULL, note TEXT);
  CREATE TABLE tracks (id INTEGER PRIMARY KEY, played_at INTEGER NOT NULL, day TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, genre TEXT NOT NULL, vibe TEXT NOT NULL, bpm INTEGER NOT NULL, profile TEXT, source TEXT NOT NULL, engine TEXT, model TEXT, brief TEXT NOT NULL DEFAULT '{}', round INTEGER, block INTEGER, votes TEXT NOT NULL DEFAULT '{}', cost_usd REAL NOT NULL DEFAULT 0, sheet TEXT NOT NULL, rating INTEGER, rated_at INTEGER, library_id TEXT);
  CREATE TABLE demo_ratings (genre TEXT NOT NULL, style TEXT NOT NULL DEFAULT '', samples TEXT NOT NULL, rating INTEGER NOT NULL, rated_at INTEGER NOT NULL, PRIMARY KEY (genre, style, samples));
  CREATE TABLE track_plays (id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks (id) ON DELETE CASCADE, played_at INTEGER NOT NULL, day TEXT NOT NULL, number INTEGER NOT NULL, block INTEGER);
  PRAGMA user_version = 10;
`;

function oldFile(t: { after: (fn: () => void) => void }): { file: string; counts: Record<string, number> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-sqlite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "diluxone.db");
  const db = new DatabaseSync(file);
  db.exec(OLD_SCHEMA);
  db.exec("PRAGMA journal_mode = WAL");
  const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).run(...values);
  for (const id of [1, 2]) {
    run(
      "INSERT INTO rounds (id, at, day, round, mode, messages, valid, greetings, filtered, filtered_by, groups, decision, errors, cost_usd) VALUES (?, ?, ?, 1, 'brain', 3, 2, 1, 0, '{}', ?, ?, '[]', 0.0012)",
      id, AT + id, DAY, JSON.stringify([{ label: "cumbia", votes: 2, applied: true }]), JSON.stringify({ screen: "Suena cumbia", scene: {}, music: {} }),
    );
  }
  run("INSERT INTO daily_stats (day, data) VALUES (?, ?)", DAY, JSON.stringify({ date: DAY, rounds: 2, requests: { cumbia: 2 } }));
  run("INSERT INTO security_events (id, at, day, type, severity, author, excerpt, details, channel) VALUES (7, ?, ?, 'harm', 'high', '@troll', 'pegale', '{\"round\":1}', 'UC123')", AT, DAY);
  run("INSERT INTO admin_audit (id, at, day, actor, action, details) VALUES (3, ?, ?, 'dilo@example.com', 'settings.update', '{\"changed\":{}}')", AT, DAY);
  run("INSERT INTO claude_calls (at, day, kind, model, engine, billing, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, ok, usage_limit) VALUES (?, ?, 'naming', 'claude-haiku-5-5', 'api', 'api', 900, 10, 5, 0, 0, 0.0001, 1, 0)", AT, DAY);
  run("INSERT INTO uncovered_requests (day, kind, name_key, name, mapped_to, count, examples, first_at, last_at) VALUES (?, 'artist', 'alguien', 'Alguien', 'cumbia', 2, '[\"pone alguien\"]', ?, ?)", DAY, AT, AT);
  run("INSERT INTO catalog_backlog (kind, name_key, name, total, added_at, updated_at) VALUES ('artist', 'alguien', 'Alguien', 2, ?, ?)", AT, AT);
  run("INSERT INTO understanding_reviews (at, day, text, understood, expected) VALUES (?, ?, 'cumbia', '{\"intents\":[\"chatter\"]}', '{\"intents\":[\"music\"]}')", AT, DAY);
  run("INSERT INTO tracks (id, played_at, day, number, title, genre, vibe, bpm, source, sheet, rating, rated_at) VALUES (5, ?, ?, 1, 'Ola', 'cumbia', 'chill', 90, 'procedural', '{\"title\":\"Ola\",\"style\":\"villera\"}', 4, ?)", AT, DAY, AT);
  run("INSERT INTO tracks (id, played_at, day, number, title, genre, vibe, bpm, source, sheet, library_id) VALUES (6, ?, ?, 2, 'Pop tranqui', 'pop', 'chill', 100, 'library', '{}', 'pop-chill-1')", AT, DAY);
  run("INSERT INTO track_plays (track_id, played_at, day, number) VALUES (5, ?, ?, 3)", AT + 10, DAY);
  run("INSERT INTO demo_ratings (genre, style, samples, rating, rated_at) VALUES ('cuarteto', '', 'abc123', 5, ?)", AT);
  // The SQLite file never held the library (#596: it moved from library.json).
  const counts = Object.fromEntries(RECORD_TABLES.filter((table) => !table.startsWith("library_")).map((table) => [table, Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)]));
  db.close();
  return { file, counts };
}

const sha256 = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test("npm run data:migrate-sqlite copies every table into PostgreSQL under mar-de-ajo, prints counts, and leaves the source untouched", async (t) => {
  const { file, counts } = oldFile(t);
  assert.ok(Object.values(counts).every((n) => n > 0), "the fixture has rows in every table");
  const before = sha256(file);
  const server = await startTestDatabaseServer();
  t.after(() => server.close());
  // Asynchronously: the database is served from this process, which must keep answering while the script runs.
  const r = await promisify(execFile)("npm", ["run", "--silent", "data:migrate-sqlite", "--", file], { cwd: ROOT, env: { ...process.env, ...server.env }, encoding: "utf8", timeout: 120_000 });
  for (const [table, n] of Object.entries(counts)) assert.match(r.stdout, new RegExp(`^${table}: ${n}$`, "m"));
  assert.doesNotMatch(r.stdout + r.stderr, /troll|pegale|test@|postgres:\/\//, "counts only: never a row's content or the URL");
  assert.equal(sha256(file), before, "the source file is unchanged");

  const storage = await Storage.connect(server.env);
  t.after(() => storage.close());
  for (const [table, n] of Object.entries(counts)) {
    const rows = await storage.db.many<{ station_id: string | null }>(`SELECT station_id FROM ${table}`);
    assert.equal(rows.length, n, `${table}: same row count`);
    assert.ok(rows.every((row) => row.station_id === "mar-de-ajo"), `${table}: every row is mar-de-ajo's`);
  }
  // The JSON columns arrive as jsonb, the ids are kept and the identities move past them.
  const round = (await storage.rounds({ from: DAY, to: DAY })).items[0];
  assert.equal(round.screen, "Suena cumbia");
  assert.deepEqual((await storage.security.page({ from: DAY, to: DAY })).items[0].details, { round: 1 });
  assert.deepEqual((await storage.ratedSheets("cumbia", "chill", "villera")).best.map((s) => s.sheet.title), ["Ola"]);
  assert.equal((await storage.tracks({})).items.find((x) => x.id === 5)!.plays, 1);
  assert.ok((await storage.recordTrack({ at: AT, number: 9, bpm: 90, source: "procedural", sheet: { title: "Nueva", genre: "cumbia", vibe: "chill" } })) > 6);
});

test("a target that already holds records is refused, and nothing is copied", async (t) => {
  const { file } = oldFile(t);
  const db = await openMigratedDb();
  await db.query("INSERT INTO admin_audit (station_id, at, day, actor, action) VALUES ('mar-de-ajo', 1, '2026-01-01', 'x', 'y')");
  await assert.rejects(importSqlite(file, db), /refused: the database already holds records \(admin_audit\)/);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM rounds"))!.n, 0);
});

test("a source that is not the records' SQLite file is refused with its reason", async (t) => {
  const db = await openMigratedDb();
  await assert.rejects(importSqlite(path.join(os.tmpdir(), "no-such-diluxone.db"), db), /no such file/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-sqlite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const other = path.join(dir, "other.db");
  new DatabaseSync(other).close();
  await assert.rejects(importSqlite(other, db), /not the records' SQLite file: no table rounds/);
});

// The first start writes records before the old file can be moved (the settings' audit, a pass, a call): --replace
// clears the running station's rows in the same transaction and copies the old file, so the move needs no hand SQL.
test("after the controller's first start, --replace moves the old file over the station's own rows; another station's rows still refuse it", async (t) => {
  const { file, counts } = oldFile(t);
  const server = await startTestDatabaseServer();
  t.after(() => server.close());
  const first = await Storage.connect(server.env);
  await first.audit({ actor: "system", action: "settings.load", details: {} } as any);
  await first.recordCall({ at: AT, kind: "round", model: "m", engine: "api", billing: "api", durationMs: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.5, ok: true, usageLimit: false });
  await first.close();

  const run = (args: string[]) =>
    promisify(execFile)("npm", ["run", "--silent", "data:migrate-sqlite", "--", ...args], { cwd: ROOT, env: { ...process.env, ...server.env }, encoding: "utf8", timeout: 120_000 });
  // Only the station's own rows: the hint names --replace and how many rows it would delete.
  await assert.rejects(run([file]), (err: any) => /already holds records/.test(err.stderr) && /--replace/.test(err.stderr) && /2 rows of mar-de-ajo/.test(err.stderr));
  const r = await run(["--replace", file]);
  for (const [table, n] of Object.entries(counts)) assert.match(r.stdout, new RegExp(`^${table}: ${n}$`, "m"));

  const storage = await Storage.connect(server.env);
  t.after(() => storage.close());
  for (const [table, n] of Object.entries(counts)) {
    assert.equal((await storage.db.many(`SELECT 1 FROM ${table}`)).length, n, `${table}: only the old file's rows`);
  }
  // With a row --replace would not clear (another station's), the refusal does not point to --replace.
  await storage.db.query("INSERT INTO stations (id, name, created_at) VALUES ('otra', 'otra', 1) ON CONFLICT DO NOTHING");
  await storage.db.query("INSERT INTO admin_audit (station_id, at, day, actor, action) VALUES ('otra', 1, '2026-01-01', 'x', 'y')");
  await assert.rejects(run([file]), (err: any) => /already holds records/.test(err.stderr) && !/--replace/.test(err.stderr));
  // Another station's rows are never cleared: the replace refuses and changes nothing.
  const db = await openMigratedDb();
  await db.query("INSERT INTO stations (id, name, created_at) VALUES ('otra', 'otra', 1) ON CONFLICT DO NOTHING");
  await db.query("INSERT INTO admin_audit (station_id, at, day, actor, action) VALUES ('otra', 1, '2026-01-01', 'x', 'y')");
  await db.query("INSERT INTO admin_audit (station_id, at, day, actor, action) VALUES ('mar-de-ajo', 1, '2026-01-01', 'x', 'y')");
  await assert.rejects(importSqlite(file, db, "mar-de-ajo", { replace: true }), /already holds records \(admin_audit\)/);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM admin_audit"))!.n, 2);
});
