// A library for the tests (#596): the tracks as library_tracks rows on a throwaway PostgreSQL (tests/helpers/pg.mts),
// the station's status and rating in library_station, and each file in the flat folder as <sha256>.mp3 (the bytes of
// library-fixtures' trackBytes, so its sha256 is real). The sync runs once before it is handed over, so the approved
// tracks are verified as the radio's would be.
import fs from "node:fs";
import path from "node:path";
import type { BlobStore } from "../../controller/blob-store.ts";
import { Library, type LibraryTrack } from "../../controller/library.ts";
import { LibrarySync } from "../../controller/library-sync.ts";
import type { Db } from "../../controller/store/db.ts";
import { DEFAULT_STATION, ensureStation } from "../../controller/store/migrations.ts";
import { LibraryRepo } from "../../controller/store/repos.ts";
import { trackBytes } from "./library-fixtures.mjs";
import { openMigratedDb } from "./pg.mts";

type Fixture = Omit<LibraryTrack, "sizeBytes"> & { file?: string; sizeBytes?: number };
export type TestLibraryOptions = { db?: Db; station?: string; blobs?: BlobStore | null; files?: boolean; sync?: boolean; report?: (type: string, details: { id: string }) => void };

// Rows for these tracks (library-fixtures' libraryTrack) and, unless files is false, their files.
export async function seedLibrary(db: Db, dir: string, tracks: Fixture[], station = DEFAULT_STATION, o: { files?: boolean } = {}): Promise<void> {
  await ensureStation(db, station);
  fs.mkdirSync(dir, { recursive: true });
  const repo = new LibraryRepo(db);
  for (const t of tracks) {
    const bytes = trackBytes(t.id);
    if (o.files !== false) fs.writeFileSync(path.join(dir, `${t.sha256}.mp3`), bytes);
    const { file: _, ...row } = { ...t, sizeBytes: t.sizeBytes ?? bytes.length };
    await repo.insert({ ...row, status: "pending", rating: null }, t.name === undefined ? null : t.name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim());
    if (t.status !== "pending" || t.rating !== null) await repo.setStation(station, t.id, t.status, t.rating, null);
  }
}

// The station's Library over these tracks, its sync run once.
export async function openTestLibrary(dir: string, tracks: Fixture[] = [], o: TestLibraryOptions = {}): Promise<Library> {
  const db = o.db ?? (await openMigratedDb());
  const station = o.station ?? DEFAULT_STATION;
  await seedLibrary(db, dir, tracks, station, { files: o.files });
  const sync = new LibrarySync({ dir, blobs: o.blobs ?? null, report: o.report ?? (() => {}) });
  const library = await Library.open({ dir, db, station, sync });
  if (o.sync !== false) await library.syncNow();
  return library;
}

// Another view of the same library (what a restart, or another process, reads).
export async function reopen(library: Library, station = library.station): Promise<Library> {
  const other = await Library.open({ dir: library.dir, db: library.db, station, sync: new LibrarySync({ dir: library.dir, report: () => {} }) });
  await other.syncNow();
  return other;
}
