// The records as JSON lines (#594): one line per row, `{"table": "...", "row": {...}}`, table by table in the order a
// copy fills them, each ordered by its key. Backups, data:export and data:import use it, so no pg_dump is needed.
// A dump is one station's: station_id is left out of the rows and written again as the running station on load.
import type { Db } from "./db.ts";
import { isShared, RECORD_TABLES, STATION_TABLES } from "./migrations.ts";

export type DumpLine = { table: string; row: Record<string, unknown> };

const KEYS: Record<string, string[]> = { daily_stats: ["day"], demo_ratings: ["genre", "style", "samples"], library_station: ["track_id"] };
const OWN_TABLES = [...STATION_TABLES, "admin_audit"];
const keyCols = (table: string) => KEYS[table] ?? ["id"];
const keyOf = (table: string) => keyCols(table).join(", ");
const PAGE = 1000;

export type DumpOptions = { securityFrom?: number; pageSize?: number };

// Every row of the station, a page at a time, handed to `onRow` in order. The whole dump runs in one read-only
// REPEATABLE READ transaction, so it is one snapshot while the radio keeps writing (a track and its plays, a row
// pruned between pages), and pages go by key (`WHERE key > last`), never by OFFSET. `securityFrom`: security
// events older than that (ms) stay out.
export async function dumpRows(db: Db, station: string, onRow: (line: DumpLine) => void | Promise<void>, o: DumpOptions = {}): Promise<void> {
  const size = o.pageSize ?? PAGE;
  await db.tx(async (t) => {
    await t.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    for (const table of RECORD_TABLES) {
      // The shared library (#596) goes whole: every station plays from it.
      const shared = isShared(table);
      const where = shared ? "TRUE" : table === "admin_audit" ? "(station_id = $1 OR station_id IS NULL)" : "station_id = $1";
      const base: unknown[] = shared ? [] : [station];
      let extra = "";
      if (table === "security_events" && o.securityFrom !== undefined) {
        base.push(o.securityFrom);
        extra = ` AND at >= $${base.length}`;
      }
      const cols = keyCols(table);
      let last: unknown[] | null = null;
      for (;;) {
        const after = last ? ` AND (${keyOf(table)}) > (${cols.map((_, i) => `$${base.length + i + 1}`).join(", ")})` : "";
        const rows = await t.many(`SELECT * FROM ${table} WHERE ${where}${extra}${after} ORDER BY ${keyOf(table)} LIMIT ${size}`, last ? [...base, ...last] : base);
        for (const { station_id: _, ...row } of rows) await onRow({ table, row });
        if (rows.length < size) break;
        const end = rows[rows.length - 1];
        last = cols.map((c) => end[c]);
      }
    }
  });
}

export async function dumpLines(db: Db, station: string, o: DumpOptions = {}): Promise<string[]> {
  const out: string[] = [];
  await dumpRows(db, station, (line) => void out.push(JSON.stringify(line)), o);
  return out;
}

// The columns of each record table and which hold jsonb, read from the database itself: a dump's keys must be
// among them, so no name from a file is ever written into the SQL.
export async function columnsOf(db: Db): Promise<Map<string, Map<string, boolean>>> {
  const rows = await db.many<{ table_name: string; column_name: string; data_type: string }>(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ANY($1)",
    [[...RECORD_TABLES]],
  );
  const out = new Map<string, Map<string, boolean>>();
  for (const r of rows) {
    if (!out.has(r.table_name)) out.set(r.table_name, new Map());
    out.get(r.table_name)!.set(r.column_name, r.data_type === "jsonb");
  }
  return out;
}

// How many rows the record tables hold, every station's.
export async function rowCounts(db: Db): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of RECORD_TABLES) out[table] = (await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
  return out;
}

// How many rows --replace would delete (the station's own) and how many it would leave and still be refused by
// (another station's, or the audit's rows of no station).
export async function replaceableRows(db: Db, station: string): Promise<{ own: number; other: number }> {
  let own = 0;
  let other = 0;
  for (const table of OWN_TABLES) {
    const r = (await db.one<{ own: number; other: number }>(
      `SELECT COUNT(*) FILTER (WHERE station_id = $1) AS own, COUNT(*) FILTER (WHERE station_id IS DISTINCT FROM $1) AS other FROM ${table}`,
      [station],
    ))!;
    own += Number(r.own);
    other += Number(r.other);
  }
  return { own, other };
}

// Throws unless every record table is empty (any station's row refuses it): what loadRows needs, checked before a
// restore writes anything else. The shared library may hold tracks already: a load only adds the ones it lacks.
export async function assertEmpty(db: Db): Promise<void> {
  const busy = Object.entries(await rowCounts(db)).filter(([table, n]) => n > 0 && !isShared(table));
  if (busy.length) throw new Error(`refused: the database already holds records (${busy.map(([table]) => table).join(", ")}); it loads only into empty tables`);
}

// Loads rows into a database whose record tables are all empty (any station's row refuses it), in one transaction:
// every row under `station`, its ids kept, then each identity moved past the highest id. Counts per table. With
// `replace`, the station's own rows are deleted first in the same transaction (what a first start wrote before the
// old records were moved); another station's rows, or the audit's rows of no station, still refuse it.
export async function loadRows(db: Db, station: string, rows: AsyncIterable<DumpLine> | Iterable<DumpLine>, options: { replace?: boolean } = {}): Promise<Record<string, number>> {
  return db.tx(async (t) => {
    if (options.replace) for (const table of [...OWN_TABLES].reverse()) await t.query(`DELETE FROM ${table} WHERE station_id = $1`, [station]);
    await assertEmpty(t);
    const columns = await columnsOf(t);
    const counts: Record<string, number> = Object.fromEntries(RECORD_TABLES.map((table) => [table, 0]));
    // A loaded track the database holds already under another id (the same file, by sha256): the station's rows for it
    // follow the id the database has, so its status and rating are kept and no row points at a track that is not there.
    const sameFile = new Map<string, string>();
    for await (const { table, row: line } of rows) {
      let row = line;
      if (table === "library_station" && typeof row.track_id === "string" && sameFile.has(row.track_id)) row = { ...row, track_id: sameFile.get(row.track_id) };
      const cols = columns.get(table);
      if (!cols || !(RECORD_TABLES as readonly string[]).includes(table)) throw new Error(`refused: ${JSON.stringify(String(table).slice(0, 40))} is not a table of the records`);
      const names = Object.keys(row).filter((c) => c !== "station_id");
      const unknown = names.find((c) => !cols.has(c));
      if (unknown) throw new Error(`refused: ${table} has no column ${JSON.stringify(unknown.slice(0, 40))}`);
      const values = names.map((c) => (cols.get(c) && row[c] !== null && row[c] !== undefined ? JSON.stringify(row[c]) : row[c]));
      if (isShared(table)) {
        // A track the database holds already (by id or by content) stays as it is: never a duplicate.
        const r = await t.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) ON CONFLICT DO NOTHING`, values);
        counts[table] += r.rowCount;
        if (table === "library_tracks" && r.rowCount === 0 && typeof row.id === "string" && typeof row.sha256 === "string") {
          const held = await t.query<{ id: string }>(`SELECT id FROM library_tracks WHERE sha256 = $1`, [row.sha256]);
          if (held.rows[0] && held.rows[0].id !== row.id) sameFile.set(row.id, held.rows[0].id);
        }
        continue;
      }
      const all = ["station_id", ...names];
      await t.query(`INSERT INTO ${table} (${all.join(", ")}) VALUES (${all.map((_, i) => `$${i + 1}`).join(", ")})`, [station, ...values]);
      counts[table]++;
    }
    for (const table of RECORD_TABLES) {
      if (keyOf(table) !== "id" || isShared(table)) continue;
      await t.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
    }
    return counts;
  });
}

