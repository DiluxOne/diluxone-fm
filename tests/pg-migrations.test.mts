// C1 (#594): on an empty PostgreSQL database the start applies every migration once, records each in
// schema_migrations, and a second start applies none. Against a throwaway database (tests/helpers/pg.mts).
import test from "node:test";
import assert from "node:assert/strict";
import { MIGRATIONS, migrate, ensureStation, schemaVersion } from "../controller/store/migrations.ts";
import { openTestDb } from "./helpers/pg.mts";

const STATION_TABLES = ["rounds", "tracks", "track_plays", "claude_calls", "daily_stats", "security_events", "uncovered_requests", "understanding_reviews", "catalog_backlog", "demo_ratings"];

test("an empty database gets every migration once, recorded in schema_migrations; a second start applies none", async () => {
  const db = await openTestDb();
  assert.equal(await schemaVersion(db), 0);
  assert.equal(await migrate(db), MIGRATIONS.length);
  const rows = await db.many<{ version: number; applied_at: number }>("SELECT version, applied_at FROM schema_migrations ORDER BY version");
  assert.deepEqual(rows.map((r) => r.version), MIGRATIONS.map((_, i) => i + 1));
  assert.ok(rows.every((r) => typeof r.applied_at === "number" && r.applied_at > 0));
  assert.equal(await schemaVersion(db), MIGRATIONS.length);
  assert.equal(await migrate(db), 0, "a second start applies none");
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM schema_migrations"))!.n, MIGRATIONS.length);
});

test("the schema: the stations table seeded with mar-de-ajo, and station_id on every table of one radio", async () => {
  const db = await openTestDb();
  await migrate(db);
  assert.deepEqual(await db.many("SELECT id, name FROM stations"), [{ id: "mar-de-ajo", name: "Mar de Ajó" }]);
  const cols = await db.many<{ table_name: string; is_nullable: string }>(
    "SELECT table_name, is_nullable FROM information_schema.columns WHERE column_name = 'station_id' AND table_schema = current_schema()",
  );
  const nullable = Object.fromEntries(cols.map((c) => [c.table_name, c.is_nullable]));
  for (const t of STATION_TABLES) assert.equal(nullable[t], "NO", `${t}.station_id is required`);
  assert.equal(nullable.admin_audit, "YES", "admin_audit.station_id is nullable");
  const json = await db.many<{ table_name: string; column_name: string }>(
    "SELECT table_name, column_name FROM information_schema.columns WHERE data_type = 'jsonb' AND table_schema = current_schema() ORDER BY 1, 2",
  );
  assert.ok(json.some((c) => c.table_name === "rounds" && c.column_name === "decision"));
  assert.ok(json.some((c) => c.table_name === "daily_stats" && c.column_name === "data"));
  await assert.rejects(db.query("INSERT INTO rounds (station_id, at, day, mode, messages, valid, greetings, filtered, filtered_by, groups, errors) VALUES ('nowhere', 1, '2026-01-01', 'x', 0, 0, 0, 0, '{}', '[]', '[]')"), /foreign key/);
});

test("a station that is not on record is added at start with its id as its name; a bad id is refused", async () => {
  const db = await openTestDb();
  await migrate(db);
  await ensureStation(db, "villa-gesell");
  await ensureStation(db, "villa-gesell");
  assert.deepEqual(await db.many("SELECT id, name FROM stations ORDER BY id"), [{ id: "mar-de-ajo", name: "Mar de Ajó" }, { id: "villa-gesell", name: "villa-gesell" }]);
  await assert.rejects(ensureStation(db, "Bad Id; DROP"), /station/);
});

test("two starts at once apply each migration once", async () => {
  const db = await openTestDb();
  const [a, b] = await Promise.all([migrate(db), migrate(db)]);
  assert.equal(a + b, MIGRATIONS.length);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM schema_migrations"))!.n, MIGRATIONS.length);
});
