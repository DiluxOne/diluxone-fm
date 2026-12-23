// The one-off move of today's records (#594): every row of the old SQLite file (FM_DATA_DIR/diluxone.db) into
// PostgreSQL under one station, in one transaction, refusing a target that already holds rows. The source is opened
// read-only with Node's own node:sqlite and never written. It prints a count per table, never a row's contents.
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_STATION, ensureStation, type Db } from "./store/db.ts";
import { IDENTITY_TABLES, JSON_COLUMNS, STATION_TABLES } from "./store/migrations.ts";

const BATCH = 200;

export type ImportOptions = { station?: string; log?: (line: string) => void; failAfter?: string /* tests: fail once this table is copied */ };

// Inserts the rows into `table` with the station, in batches. JSON columns arrive as text (the SQLite file: checked by
// parsing it) or as values (`parsed`: an export or a backup).
export async function insertRows(db: Db, table: string, columns: string[], rows: Record<string, unknown>[], station: string, parsed = false): Promise<void> {
  const json = new Set(JSON_COLUMNS[table as keyof typeof JSON_COLUMNS] || []);
  const cols = ["station_id", ...columns];
  for (let i = 0; i < rows.length; i += BATCH) {
    const params: unknown[] = [];
    const values = rows.slice(i, i + BATCH).map((row) => {
      const cells = cols.map((c) => {
        let v = c === "station_id" ? station : row[c];
        if (json.has(c) && v !== null && v !== undefined) v = !parsed && typeof v === "string" ? JSON.stringify(JSON.parse(v)) : JSON.stringify(v);
        if (typeof v === "bigint") v = Number(v);
        params.push(v ?? null);
        return `$${params.length}${json.has(c) ? "::jsonb" : ""}`;
      });
      return `(${cells.join(", ")})`;
    });
    await db.query(`INSERT INTO ${table} (${cols.join(", ")}) VALUES ${values.join(", ")}`, params);
  }
}

// Brings every identity sequence past the ids a copy brought.
export async function resetSequences(db: Db): Promise<void> {
  for (const table of IDENTITY_TABLES) {
    await db.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
  }
}

// The station tables that hold any row (a copy or an import goes only into an empty database).
export async function nonEmptyTables(db: Db): Promise<string[]> {
  const out: string[] = [];
  for (const table of STATION_TABLES) if (await db.one(`SELECT 1 FROM ${table} LIMIT 1`)) out.push(table);
  return out;
}

async function targetColumns(db: Db, table: string): Promise<Set<string>> {
  const rows = await db.many<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1", [table]);
  return new Set(rows.map((r) => r.column_name));
}

export async function importSqlite(file: string, db: Db, o: ImportOptions = {}): Promise<Record<string, number>> {
  const station = o.station ?? DEFAULT_STATION;
  const log = o.log ?? ((line: string) => console.log(line));
  if (!fs.existsSync(file)) throw new Error(`no such file: ${file}`);
  const full = await nonEmptyTables(db);
  if (full.length) throw new Error(`the target database is not empty (${full.join(", ")}): nothing was copied`);
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    const present = new Set((source.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
    const counts: Record<string, number> = {};
    await db.tx(async (t) => {
      await ensureStation(t, station);
      for (const table of STATION_TABLES) {
        if (!present.has(table)) {
          counts[table] = 0;
          continue;
        }
        const target = await targetColumns(t, table);
        const order = (source.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[]);
        const columns = order.map((c) => c.name).filter((c) => target.has(c) && c !== "station_id");
        const rows = source.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<string, unknown>[];
        await insertRows(t, table, columns, rows, station);
        counts[table] = rows.length;
        if (o.failAfter === table) throw new Error(`stopped after ${table}`);
      }
      await resetSequences(t);
    });
    for (const table of STATION_TABLES) log(`${table}: ${counts[table]}`);
    return counts;
  } finally {
    source.close();
  }
}
