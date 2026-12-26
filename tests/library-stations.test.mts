// A station's own rows (#596, C4): library_tracks is shared, library_station holds what each station decided. A track
// with no row for a station reads as pending and unrated for it; the first approve, discard, pending or rate inserts
// that station's row, and one station's decision never changes another's.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Library, libraryBucket } from "../controller/library.ts";
import { LibrarySync } from "../controller/library-sync.ts";
import { DEFAULT_STATION, ensureStation } from "../controller/store/migrations.ts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
import { openTestLibrary, reopen } from "./helpers/library-db.mts";

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-stations-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "library");
}

const stationRows = async (library: Library) => (await library.db.many("SELECT station_id, track_id, status, rating FROM library_station ORDER BY station_id, track_id")) as { station_id: string; track_id: string; status: string; rating: number | null }[];

test("C4: given two stations, when one discards a track, the other's status for it is unchanged", async (t) => {
  const dir = tmp(t);
  const tracks = [libraryTrack("cumbia-tranqui-01", { status: "approved", rating: 4 }), libraryTrack("cumbia-tranqui-02", { status: "approved" })];
  const ajo = await openTestLibrary(dir, tracks);
  await ensureStation(ajo.db, "villa-gesell");
  const gesell = await Library.open({ dir, db: ajo.db, station: "villa-gesell", sync: new LibrarySync({ dir, report: () => {} }) });

  // A new station starts with no rows: every track is pending and unrated for it, so it plays nothing.
  assert.deepEqual(gesell.tracks().map((x) => [x.id, x.status, x.rating]), [["cumbia-tranqui-01", "pending", null], ["cumbia-tranqui-02", "pending", null]]);
  await gesell.syncNow();
  assert.equal(libraryBucket(gesell, "cumbia-tranqui", 1), null);

  // The new station approves both: its own rows, mar-de-ajo's unchanged.
  await gesell.setStatusMany(["cumbia-tranqui-01", "cumbia-tranqui-02"], "approved");
  assert.equal(libraryBucket(gesell, "cumbia-tranqui", 1)?.length, 2);

  // mar-de-ajo discards one: villa-gesell still has it approved, and still plays it.
  const changed = await ajo.discard("cumbia-tranqui-01");
  assert.equal(changed?.old, "approved");
  assert.equal(ajo.get("cumbia-tranqui-01")?.status, "discarded");
  const other = await reopen(gesell);
  assert.equal(other.get("cumbia-tranqui-01")?.status, "approved");
  assert.equal(libraryBucket(other, "cumbia-tranqui", 1)?.length, 2);
  assert.equal(libraryBucket(await reopen(ajo), "cumbia-tranqui", 1)?.length, 1);

  // A rating is the station's own too.
  await gesell.rate("cumbia-tranqui-01", 2);
  assert.equal((await reopen(ajo)).get("cumbia-tranqui-01")?.rating, 4);
  assert.equal((await reopen(gesell)).get("cumbia-tranqui-01")?.rating, 2);

  // One row per station and track: an upsert, never a second row.
  assert.deepEqual(await stationRows(ajo), [
    { station_id: DEFAULT_STATION, track_id: "cumbia-tranqui-01", status: "discarded", rating: 4 },
    { station_id: DEFAULT_STATION, track_id: "cumbia-tranqui-02", status: "approved", rating: null },
    { station_id: "villa-gesell", track_id: "cumbia-tranqui-01", status: "approved", rating: 2 },
    { station_id: "villa-gesell", track_id: "cumbia-tranqui-02", status: "approved", rating: null },
  ]);
});

test("C4: the first decision of a station inserts its row; a rating alone leaves its status pending", async (t) => {
  const dir = tmp(t);
  const library = await openTestLibrary(dir, [libraryTrack("rock-arriba-01", { status: "pending" })]);
  assert.deepEqual(await stationRows(library), []);
  await library.rate("rock-arriba-01", 5);
  assert.deepEqual(await stationRows(library), [{ station_id: DEFAULT_STATION, track_id: "rock-arriba-01", status: "pending", rating: 5 }]);
  await library.setStatus("rock-arriba-01", "approved");
  assert.deepEqual(await stationRows(library), [{ station_id: DEFAULT_STATION, track_id: "rock-arriba-01", status: "approved", rating: 5 }]);
});
