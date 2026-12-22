// The records as JSON lines (#594): one line per row, `{"table": "...", "row": {...}}`, table by table in the order a
// copy fills them, each ordered by its key. Backups, data:export and data:import use it, so no pg_dump is needed.
// A dump is one station's: station_id is left out of the rows and written again as the running station on load.
import type { Db } from "./db.ts";
import { RECORD_TABLES } from "./migrations.ts";

export type DumpLine = { table: string; row: Record<string, unknown> };

const KEYS: Record<string, string> = { daily_stats: "day", demo_ratings: "genre, style, samples" };
const keyOf = (table: string) => KEYS[table] ?? "id";
const PAGE = 1000;

// Every row of the station, a page at a time. `securityFrom`: security events older than that (ms) stay out.
export async function* dumpRows(db: Db, station: string, o: { securityFrom?: number } = {}): AsyncGenerator<DumpLine> {
  for (const table of RECORD_TABLES) {
    const where = table === "admin_audit" ? "(station_id = $1 OR station_id IS NULL)" : "station_id = $1";
    const extra = table === "security_events" && o.securityFrom !== undefined ? " AND at >= $2" : "";
    const params: unknown[] = extra ? [station, o.securityFrom] : [station];
    for (let offset = 0; ; offset += PAGE) {
      const rows = await db.many(`SELECT * FROM ${table} WHERE ${where}${extra} ORDER BY ${keyOf(table)} LIMIT ${PAGE} OFFSET ${offset}`, params);
      for (const { station_id: _, ...row } of rows) yield { table, row };
      if (rows.length < PAGE) break;
    }
  }
}

export async function* dumpLines(db: Db, station: string, o: { securityFrom?: number } = {}): AsyncGenerator<string> {
  for await (const line of dumpRows(db, station, o)) yield JSON.stringify(line);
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

// Loads rows into a database whose record tables are all empty (any station's row refuses it), in one transaction:
// every row under `station`, its ids kept, then each identity moved past the highest id. Counts per table.
export async function loadRows(db: Db, station: string, rows: AsyncIterable<DumpLine> | Iterable<DumpLine>): Promise<Record<string, number>> {
  return db.tx(async (t) => {
    const busy = Object.entries(await rowCounts(t)).filter(([, n]) => n > 0);
    if (busy.length) throw new Error(`refused: the database already holds records (${busy.map(([table]) => table).join(", ")}); it loads only into empty tables`);
    const columns = await columnsOf(t);
    const counts: Record<string, number> = Object.fromEntries(RECORD_TABLES.map((table) => [table, 0]));
    for await (const { table, row } of rows) {
      const cols = columns.get(table);
      if (!cols || !(RECORD_TABLES as readonly string[]).includes(table)) throw new Error(`refused: ${JSON.stringify(String(table).slice(0, 40))} is not a table of the records`);
      const names = Object.keys(row).filter((c) => c !== "station_id");
      const unknown = names.find((c) => !cols.has(c));
      if (unknown) throw new Error(`refused: ${table} has no column ${JSON.stringify(unknown.slice(0, 40))}`);
      const values = names.map((c) => (cols.get(c) && row[c] !== null && row[c] !== undefined ? JSON.stringify(row[c]) : row[c]));
      const all = ["station_id", ...names];
      await t.query(`INSERT INTO ${table} (${all.join(", ")}) VALUES (${all.map((_, i) => `$${i + 1}`).join(", ")})`, [station, ...values]);
      counts[table]++;
    }
    for (const table of RECORD_TABLES) {
      if (keyOf(table) !== "id") continue;
      await t.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
    }
    return counts;
  });
}

