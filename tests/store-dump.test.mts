// The records' dump (controller/store/dump.ts, #594): one snapshot, paged by key, so a copy taken while the radio
// writes neither skips nor repeats a row.
import test from "node:test";
import assert from "node:assert/strict";
import { wrapDb, type Db } from "../controller/store/db.ts";
import { dumpRows, dumpLines, type DumpLine } from "../controller/store/dump.ts";
import { openMigratedDb } from "./helpers/pg.mts";

const STATION = "mar-de-ajo";

// The same database with a tx that runs on it directly, so a test can write between two pages as the radio would.
const passthrough = (db: Db): Db => {
  const self: Db = wrapDb({ query: db.query, exec: db.exec, tx: (fn) => fn(self), close: db.close });
  return self;
};

async function seed(db: Db) {
  for (const [genre, style, samples] of [["cumbia", "", "a"], ["cumbia", "villera", "a"], ["cumbia", "villera", "b"], ["jazz", "", "a"], ["zamba", "", "a"]])
    await db.query("INSERT INTO demo_ratings (station_id, genre, style, samples, rating, rated_at) VALUES ($1, $2, $3, $4, 3, 0)", [STATION, genre, style, samples]);
  for (const day of ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"])
    await db.query("INSERT INTO daily_stats (station_id, day, data) VALUES ($1, $2, '{}')", [STATION, day]);
  for (let i = 1; i <= 5; i++)
    await db.query(
      "INSERT INTO rounds (station_id, at, day, mode, messages, valid, greetings, filtered, filtered_by, groups, errors) VALUES ($1, $2, '2026-10-01', 'brain', 0, 0, 0, 0, '{}', '[]', '[]')",
      [STATION, i],
    );
}

const of = (lines: DumpLine[], table: string) => lines.filter((l) => l.table === table).map((l) => l.row);

test("a row deleted between two pages skips none of the rest (pages go by key, never by offset)", async () => {
  const db = await openMigratedDb();
  await seed(db);
  const lines: DumpLine[] = [];
  const deleted = new Set<string>();
  await dumpRows(
    passthrough(db),
    STATION,
    async (line) => {
      lines.push(line);
      // The first row of each table is pruned as soon as it is read, before the next page.
      if (deleted.has(line.table)) return;
      deleted.add(line.table);
      if (line.table === "demo_ratings") await db.query("DELETE FROM demo_ratings WHERE genre = $1 AND style = $2 AND samples = $3", [line.row.genre, line.row.style, line.row.samples]);
      if (line.table === "daily_stats") await db.query("DELETE FROM daily_stats WHERE day = $1", [line.row.day]);
      if (line.table === "rounds") await db.query("DELETE FROM rounds WHERE id = $1", [line.row.id]);
    },
    { pageSize: 2 },
  );
  assert.deepEqual(of(lines, "demo_ratings").map((r) => `${r.genre}/${r.style}/${r.samples}`), ["cumbia//a", "cumbia/villera/a", "cumbia/villera/b", "jazz//a", "zamba//a"]);
  assert.deepEqual(of(lines, "daily_stats").map((r) => r.day), ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"]);
  assert.deepEqual(of(lines, "rounds").map((r) => r.at), [1, 2, 3, 4, 5]);
  await db.close();
});

test("the whole dump is one read-only REPEATABLE READ transaction", async () => {
  const db = await openMigratedDb();
  await seed(db);
  const outside: string[] = [];
  const inside: string[] = [];
  let txs = 0;
  const watched: Db = wrapDb({
    query: (sql, params) => (outside.push(sql), db.query(sql, params)),
    exec: db.exec,
    tx: (fn) => {
      txs++;
      return db.tx((t) => fn(wrapDb({ query: (sql, params) => (inside.push(sql), t.query(sql, params)), exec: t.exec, tx: t.tx, close: t.close })));
    },
    close: db.close,
  });
  const lines = await dumpLines(watched, STATION, { pageSize: 2 });
  assert.equal(txs, 1);
  assert.deepEqual(outside, []);
  assert.match(inside[0], /^SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY$/);
  assert.ok(inside.slice(1).every((sql) => /^SELECT \* FROM /.test(sql) && !/OFFSET/.test(sql)));
  assert.equal(lines.map((l) => JSON.parse(l)).filter((l) => l.table === "rounds").length, 5);
  await db.close();
});

test("security events older than securityFrom stay out, paged like the rest", async () => {
  const db = await openMigratedDb();
  const cols = await db.many<{ column_name: string; is_nullable: string; column_default: string | null }>(
    "SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'security_events'",
  );
  const required = cols.filter((c) => c.is_nullable === "NO" && c.column_default === null && !["id", "station_id", "at"].includes(c.column_name)).map((c) => c.column_name);
  for (let at = 1; at <= 5; at++) {
    const values: Record<string, unknown> = { day: "2026-10-01", type: "link", severity: "info" };
    const names = ["station_id", "at", ...required];
    await db.query(`INSERT INTO security_events (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`, [STATION, at, ...required.map((c) => values[c] ?? "x")]);
  }
  const lines: DumpLine[] = [];
  await dumpRows(db, STATION, (l) => void lines.push(l), { securityFrom: 2, pageSize: 2 });
  assert.deepEqual(of(lines, "security_events").map((r) => r.at), [2, 3, 4, 5]);
  await db.close();
});
