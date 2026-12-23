// One station's records as rows per table (#594), ordered by key: what an export (controller/data-archive.ts) and a
// backup (controller/storage.ts) write as JSON lines, and what an import reads back into an empty database. The
// station's own id is left out of each row: the target's running station is written instead.
import type { Db } from "./db.ts";
import { STATION_TABLES, type StationTable } from "./migrations.ts";
import { insertRows, nonEmptyTables, resetSequences } from "../sqlite-import.ts";
import { ensureStation } from "./db.ts";

const ORDER: Record<StationTable, string> = {
  rounds: "id", daily_stats: "day", security_events: "id", admin_audit: "id", claude_calls: "id", uncovered_requests: "id",
  catalog_backlog: "id", understanding_reviews: "id", tracks: "id", track_plays: "id", demo_ratings: "genre, style, samples",
};

// The station's rows of one table; the audit includes the entries of no station.
export async function tableRows(db: Db, table: StationTable, station: string): Promise<Record<string, unknown>[]> {
  const where = table === "admin_audit" ? "station_id = $1 OR station_id IS NULL" : "station_id = $1";
  const rows = await db.many(`SELECT * FROM ${table} WHERE ${where} ORDER BY ${ORDER[table]}`, [station]);
  return rows.map(({ station_id: _station, ...row }) => row);
}

export async function dumpStation(db: Db, station: string): Promise<Record<StationTable, Record<string, unknown>[]>> {
  const out = {} as Record<StationTable, Record<string, unknown>[]>;
  for (const table of STATION_TABLES) out[table] = await tableRows(db, table, station);
  return out;
}

// Into an empty database, in one transaction, under `station`; the counts per table.
export async function loadStation(db: Db, station: string, tables: Partial<Record<string, Record<string, unknown>[]>>): Promise<Record<string, number>> {
  const full = await nonEmptyTables(db);
  if (full.length) throw new Error(`the target database is not empty (${full.join(", ")})`);
  const counts: Record<string, number> = {};
  await db.tx(async (t) => {
    await ensureStation(t, station);
    for (const table of STATION_TABLES) {
      const rows = tables[table] || [];
      const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => c !== "station_id" && /^[a-z_]+$/.test(c));
      if (rows.length) await insertRows(t, table, columns, rows, station, true);
      counts[table] = rows.length;
    }
    await resetSequences(t);
  });
  return counts;
}
