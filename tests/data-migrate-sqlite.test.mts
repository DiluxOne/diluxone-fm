// C2 (#594): `npm run data:migrate-sqlite -- <diluxone.db>` copies every row of the old SQLite file into PostgreSQL
// under mar-de-ajo, in one transaction, refusing a non-empty target; the source file is never changed.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { importSqlite } from "../controller/sqlite-import.ts";
import { STATION_TABLES } from "../controller/store/migrations.ts";
import { openTestDb } from "./helpers/pg.mts";
import { writeOldSqlite } from "./helpers/old-sqlite.mts";

const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const oldFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-sqlite-")), "diluxone.db");

test("every row of every table is copied under mar-de-ajo, and the source is unchanged", async () => {
  const file = oldFile();
  const counts = writeOldSqlite(file);
  const before = sha(file);
  const db = await openTestDb();
  try {
    const lines: string[] = [];
    const copied = await importSqlite(file, db, { log: (l) => lines.push(l) });
    for (const table of STATION_TABLES) {
      assert.ok(counts[table] > 0, `the fixture fills ${table}`);
      const n = (await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
      assert.equal(n, counts[table], table);
      assert.equal(copied[table], counts[table], table);
      const other = (await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE station_id IS DISTINCT FROM 'mar-de-ajo'`))!.n;
      assert.equal(other, 0, `${table}: every row is mar-de-ajo's`);
      assert.ok(lines.includes(`${table}: ${counts[table]}`), `prints ${table}'s count`);
    }
    assert.equal(sha(file), before, "the source file is untouched");
    // The JSON text became jsonb, the ids stayed, and the next insert gets a fresh id.
    const round = await db.one("SELECT id, groups, decision FROM rounds WHERE id = 20");
    assert.deepEqual(round!.groups, [{ label: "cumbia", votes: 2, applied: true }]);
    assert.equal(round!.decision.screen, "hola");
    assert.equal((await db.one("SELECT track_id FROM track_plays"))!.track_id, 7);
    const next = await db.one<{ id: number }>("INSERT INTO rounds (station_id, at, day, mode, messages, valid, greetings, filtered, filtered_by, groups, errors) VALUES ('mar-de-ajo', 1, 'd', 'm', 0, 0, 0, 0, '{}', '[]', '[]') RETURNING id");
    assert.ok(next!.id > 30);
    assert.ok(!lines.some((l) => l.includes("ignorá") || l.includes("@x")), "prints counts, never row contents");
  } finally {
    await db.close();
  }
});

test("a target that already holds rows is refused, and nothing is copied", async () => {
  const file = oldFile();
  writeOldSqlite(file, 1);
  const db = await openTestDb();
  try {
    await db.query("INSERT INTO daily_stats (station_id, day, data) VALUES ('mar-de-ajo', '2026-01-01', '{}')");
    await assert.rejects(importSqlite(file, db, { log: () => {} }), /not empty/);
    assert.equal((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM rounds"))!.n, 0);
  } finally {
    await db.close();
  }
});

test("a copy that fails midway leaves the target empty (one transaction)", async () => {
  const file = oldFile();
  writeOldSqlite(file, 2);
  const db = await openTestDb();
  try {
    await assert.rejects(importSqlite(file, db, { log: () => {}, failAfter: "tracks" }));
    for (const table of STATION_TABLES) assert.equal((await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n, 0, table);
  } finally {
    await db.close();
  }
});

test("a missing source file is refused before anything is touched", async () => {
  const db = await openTestDb();
  try {
    await assert.rejects(importSqlite("/nonexistent/diluxone.db", db, { log: () => {} }), /no such file/);
  } finally {
    await db.close();
  }
});
