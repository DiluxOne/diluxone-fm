// One station's settings (#597): the row of station_settings that holds its validated document (controller/settings.ts).
// Every statement is filtered by the station; a write carries the version it read and is stale when the row moved on.
import type { Db } from "./db.ts";

export type SettingsRow = { data: unknown; version: number; updatedAt: number; updatedBy: string };

export class SettingsRepo {
  #db: Db;
  #station: string;
  constructor(db: Db, station: string) {
    this.#db = db;
    this.#station = station;
  }

  async read(): Promise<SettingsRow | null> {
    const r = await this.#db.one<{ data: unknown; version: number; updated_at: number; updated_by: string }>(
      "SELECT data, version, updated_at, updated_by FROM station_settings WHERE station_id = $1",
      [this.#station],
    );
    return r ? { data: r.data, version: r.version, updatedAt: r.updated_at, updatedBy: r.updated_by } : null;
  }

  // The first document of the station, at version 1, only when it has none; false when a row was there already.
  async insertIfEmpty(data: unknown, by: string, now = Date.now()): Promise<boolean> {
    const r = await this.#db.query(
      "INSERT INTO station_settings (station_id, data, version, updated_at, updated_by) VALUES ($1, $2, 1, $3, $4) ON CONFLICT (station_id) DO NOTHING",
      [this.#station, JSON.stringify(data), now, by],
    );
    return r.rowCount > 0;
  }

  // Saves over `expectedVersion`: the new version, or null when the row is no longer at it (a stale write, nothing changed).
  async write(data: unknown, expectedVersion: number, by: string, now = Date.now()): Promise<number | null> {
    const r = await this.#db.one<{ version: number }>(
      "UPDATE station_settings SET data = $3, version = version + 1, updated_at = $4, updated_by = $5 WHERE station_id = $1 AND version = $2 RETURNING version",
      [this.#station, expectedVersion, JSON.stringify(data), now, by],
    );
    return r ? r.version : null;
  }
}
