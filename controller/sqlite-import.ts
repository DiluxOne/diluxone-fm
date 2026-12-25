// Moving the records out of the old SQLite file (#594): every row of FM_DATA_DIR/diluxone.db copied into the
// PostgreSQL database under one station (mar-de-ajo), in one transaction, into empty tables only (controller/store/
// dump.ts loadRows). The source is opened read-only with Node's own node:sqlite and never written. The TEXT columns
// that held JSON become jsonb. Only counts come out: never a row's content.
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Db } from "./store/db.ts";
import { columnsOf, loadRows, type DumpLine } from "./store/dump.ts";
import { DEFAULT_STATION, RECORD_TABLES } from "./store/migrations.ts";

// `replace` deletes the station's own rows first, in the same transaction (dump.ts loadRows): for a database the
// controller already started on, so the move needs no hand SQL (infra/README.md, "Moving the old SQLite records").
export async function importSqlite(file: string, db: Db, station = DEFAULT_STATION, options: { replace?: boolean } = {}): Promise<Record<string, number>> {
  if (!fs.existsSync(file)) throw new Error(`${file}: no such file`);
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    const present = new Set((source.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
    if (!present.has("rounds")) throw new Error(`${file}: not the records' SQLite file: no table rounds`);
    const json = await columnsOf(db);
    function* rows(): Generator<DumpLine> {
      for (const table of RECORD_TABLES) {
        if (!present.has(table)) continue;
        const jsonb = json.get(table) ?? new Map<string, boolean>();
        for (const raw of source.prepare(`SELECT * FROM ${table} ORDER BY rowid`).iterate() as Iterable<Record<string, unknown>>) {
          const row: Record<string, unknown> = {};
          for (const [column, value] of Object.entries(raw)) {
            if (jsonb.get(column) && typeof value === "string") {
              try {
                row[column] = JSON.parse(value);
              } catch {
                throw new Error(`${table}.${column}: a row holds text that is not JSON; nothing was copied`);
              }
            } else row[column] = typeof value === "bigint" ? Number(value) : value;
          }
          yield { table, row };
        }
      }
    }
    return await loadRows(db, station, rows(), options);
  } finally {
    source.close();
  }
}
