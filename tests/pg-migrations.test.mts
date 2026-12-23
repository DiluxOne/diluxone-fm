// C1 (#594): an empty PostgreSQL gets every migration once, recorded in schema_migrations; a second start applies none.
import test from "node:test";
import assert from "node:assert/strict";
import { migrate, version } from "../controller/store/db.ts";
import { MIGRATIONS, STATION_TABLES } from "../controller/store/migrations.ts";
import { freshDb } from "./helpers/pg.mts";

test("an empty database gets every migration once, and a second start applies none", async () => {
  const db = freshDb();
  try {
    const first = await migrate(db, () => 1000);
    assert.deepEqual(first, MIGRATIONS.map((_, i) => i + 1));
    const rows = await db.many("SELECT version, applied_at FROM schema_migrations ORDER BY version");
    assert.deepEqual(rows, MIGRATIONS.map((_, i) => ({ version: i + 1, applied_at: 1000 })));
    assert.equal(await version(db), MIGRATIONS.length);
    assert.deepEqual(await migrate(db, () => 2000), []);
    assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM schema_migrations"))!.n, MIGRATIONS.length);
  } finally {
    await db.close();
  }
});

test("the schema has the stations, seeded with mar-de-ajo, and every station table names its station", async () => {
  const db = freshDb();
  try {
    await migrate(db);
    assert.deepEqual(await db.many("SELECT id FROM stations"), [{ id: "mar-de-ajo" }]);
    for (const table of STATION_TABLES.filter((t) => t !== "admin_audit")) {
      const col = await db.one("SELECT is_nullable FROM information_schema.columns WHERE table_name = $1 AND column_name = 'station_id'", [table]);
      assert.ok(col, `${table} has station_id`);
      assert.equal(col.is_nullable, "NO", `${table}.station_id is required`);
    }
    const audit = await db.one("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'admin_audit' AND column_name = 'station_id'");
    assert.equal(audit!.is_nullable, "YES");
  } finally {
    await db.close();
  }
});

test("a migration that fails leaves nothing of it and is not recorded", async () => {
  const db = freshDb();
  try {
    await migrate(db);
    MIGRATIONS.push("CREATE TABLE half_done (n integer); SELECT * FROM no_such_table;");
    try {
      await assert.rejects(migrate(db));
    } finally {
      MIGRATIONS.pop();
    }
    assert.equal(await db.one("SELECT 1 FROM information_schema.tables WHERE table_name = 'half_done'"), undefined);
    assert.equal(await version(db), MIGRATIONS.length);
  } finally {
    await db.close();
  }
});
