// Moving today's library (#596, C1): `npm run library:migrate` reads the old library.json and its bucket folders,
// puts every file in the flat folder as <sha256>.mp3, inserts every entry as a library_tracks row (mar-de-ajo's
// status and rating in library_station), uploads each file to the `library` container, and removes the old files and
// library.json only once all of it worked. A second run changes nothing; a missing file or a sha256 shared by two
// entries aborts before any change, naming the entry.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { memoryBlobStore, type BlobStore } from "../controller/blob-store.ts";
import { migrateLibrary } from "../controller/library-migrate.ts";
import { DEFAULT_STATION } from "../controller/store/migrations.ts";
import { LibraryRepo } from "../controller/store/repos.ts";
import { libraryTrack, writeOldLibrary } from "./helpers/library-fixtures.mjs";
import { openMigratedDb } from "./helpers/pg.mts";

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-migrate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const OLD = () => [
  libraryTrack("cumbia-tranqui-01", { status: "approved", rating: 5, gainDb: -2.5, name: "Brisa en la rambla" }),
  libraryTrack("cumbia-tranqui-02", { status: "discarded", rating: 2, gainDb: 1.5 }),
  libraryTrack("cumbia-villera-de-noche-01", { status: "pending", gainDb: 0, name: "Faro de medianoche" }),
  libraryTrack("rock-arriba-07", { status: "approved", rating: null, gainDb: 3 }),
];

// A store that remembers every call, and can be told to fail an upload.
function countingStore(fail?: (name: string) => boolean): BlobStore & { containers: Map<string, Map<string, Buffer>>; uploads: string[] } {
  const inner = memoryBlobStore();
  const uploads: string[] = [];
  return {
    containers: inner.containers,
    uploads,
    exists: (c, n) => inner.exists(c, n),
    download: (c, n, f) => inner.download(c, n, f),
    remove: (c, n) => inner.remove(c, n),
    async upload(c, n, d) {
      if (fail?.(n)) throw new Error("storage refused it");
      uploads.push(n);
      await inner.upload(c, n, d);
    },
  };
}

const flat = (dir: string) => fs.readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.mp3$/.test(f)).sort();

test("C1: the migration moves every file to <sha256>.mp3, every entry to a row with its status, rating, name and gainDb, every file to the container; a second run changes nothing", async (t) => {
  const dir = path.join(tmp(t), "library");
  const tracks = OLD();
  writeOldLibrary(dir, tracks);
  const db = await openMigratedDb();
  const blobs = countingStore();

  const first = await migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs });
  assert.equal(first.migrated, 4);
  assert.equal(first.uploaded, 4);

  // The flat folder: one file per track, named by its content; no bucket folder, no library.json, no lock.
  assert.deepEqual(flat(dir), tracks.map((x) => `${x.sha256}.mp3`).sort());
  assert.deepEqual(fs.readdirSync(dir).filter((f) => !/^[0-9a-f]{64}\.mp3$/.test(f)), []);

  // Every entry is a row, the station's status and rating as they were.
  const repo = new LibraryRepo(db);
  const view = await repo.view(DEFAULT_STATION);
  assert.equal(view.length, 4);
  for (const old of tracks) {
    const row = view.find((r) => r.id === old.id)!;
    assert.ok(row, old.id);
    assert.equal(row.sha256, old.sha256);
    assert.equal(row.status, old.status, `${old.id} status`);
    assert.equal(row.rating, old.rating, `${old.id} rating`);
    assert.equal(row.gainDb, old.gainDb, `${old.id} gainDb`);
    assert.equal(row.name, old.name, `${old.id} name`);
    assert.equal(row.genre, old.genre);
    assert.equal(row.vibe, old.vibe);
    assert.equal(row.provenance.prompt, old.provenance.prompt);
  }

  // Every file is in the container, byte for byte.
  const container = blobs.containers.get("library")!;
  for (const old of tracks) assert.deepEqual(container.get(`${old.sha256}.mp3`), fs.readFileSync(path.join(dir, `${old.sha256}.mp3`)));

  // A second run: nothing to move, nothing uploaded, the same rows.
  const before = { files: flat(dir), rows: JSON.stringify(await repo.view(DEFAULT_STATION)) };
  const second = await migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs });
  assert.equal(second.migrated, 0);
  assert.equal(second.uploaded, 0);
  assert.equal(blobs.uploads.length, 4);
  assert.deepEqual(flat(dir), before.files);
  assert.equal(JSON.stringify(await repo.view(DEFAULT_STATION)), before.rows);
});

test("C1: with no storage it migrates locally and says the uploads wait; a later run with storage uploads every file", async (t) => {
  const dir = path.join(tmp(t), "library");
  const tracks = OLD();
  writeOldLibrary(dir, tracks);
  const db = await openMigratedDb();
  const local = await migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs: null });
  assert.equal(local.migrated, 4);
  assert.equal(local.uploaded, 0);
  assert.equal(local.pendingUploads, 4);
  assert.ok(!fs.existsSync(path.join(dir, "library.json")));
  const blobs = countingStore();
  const later = await migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs });
  assert.equal(later.migrated, 0);
  assert.equal(later.uploaded, 4);
  assert.equal(blobs.containers.get("library")!.size, 4);
});

test("C1: a missing file or a sha256 shared by two entries aborts the whole migration naming the entry, and changes nothing", async (t) => {
  for (const [label, spoil, id] of [
    ["missing file", (dir: string, tracks: ReturnType<typeof OLD>) => fs.rmSync(path.join(dir, tracks[2].file)), "cumbia-villera-de-noche-01"],
    [
      "shared sha256",
      (dir: string, tracks: ReturnType<typeof OLD>) => {
        fs.copyFileSync(path.join(dir, tracks[0].file), path.join(dir, tracks[3].file));
        const m = JSON.parse(fs.readFileSync(path.join(dir, "library.json"), "utf8"));
        m.tracks[3].sha256 = tracks[0].sha256;
        fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify(m));
      },
      "rock-arriba-07",
    ],
  ] as const) {
    const dir = path.join(tmp(t), "library");
    const tracks = OLD();
    writeOldLibrary(dir, tracks);
    spoil(dir, tracks);
    const listing = () => fs.readdirSync(dir, { recursive: true }).map(String).sort();
    const before = listing();
    const manifest = fs.readFileSync(path.join(dir, "library.json"), "utf8");
    const db = await openMigratedDb();
    const blobs = countingStore();
    await assert.rejects(migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs }), (e: Error) => e.message.includes(id), label);
    assert.deepEqual(listing(), before, `${label}: the folder is as it was`);
    assert.equal(fs.readFileSync(path.join(dir, "library.json"), "utf8"), manifest);
    assert.equal(await new LibraryRepo(db).count(), 0, `${label}: no row`);
    assert.equal(blobs.uploads.length, 0, `${label}: nothing uploaded`);
  }
});

test("C1: an upload that fails rolls everything back: no row, no flat copy, no blob left, library.json kept", async (t) => {
  const dir = path.join(tmp(t), "library");
  const tracks = OLD();
  writeOldLibrary(dir, tracks);
  const db = await openMigratedDb();
  const blobs = countingStore((name) => name === `${tracks[3].sha256}.mp3`);
  await assert.rejects(migrateLibrary({ dir, db, station: DEFAULT_STATION, blobs }), /storage refused it/);
  assert.equal(await new LibraryRepo(db).count(), 0);
  assert.deepEqual(flat(dir), []);
  assert.equal(blobs.containers.get("library")?.size ?? 0, 0);
  assert.ok(fs.existsSync(path.join(dir, "library.json")));
  for (const x of tracks) assert.ok(fs.existsSync(path.join(dir, x.file)), x.file);
});

test("C1: npm run library:migrate moves the library over the records' database, and with nothing to move needs no database", async (t) => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { startTestDatabaseServer } = await import("./helpers/pg-server.mts");
  const { Storage } = await import("../controller/storage.ts");
  const run = promisify(execFile);
  const script = path.join(import.meta.dirname, "..", "scripts", "library-migrate.mjs");
  const data = tmp(t);
  const empty = await run(process.execPath, [script], { env: { ...process.env, FM_DATA_DIR: data, FM_DATABASE_URL: "", FM_STORAGE_ACCOUNT: "" } });
  assert.match(empty.stdout, /nothing to migrate/);

  const tracks = OLD();
  writeOldLibrary(path.join(data, "library"), tracks);
  const server = await startTestDatabaseServer();
  t.after(() => server.close());
  const r = await run(process.execPath, [script], { env: { ...process.env, ...server.env, FM_DATA_DIR: data, FM_STORAGE_ACCOUNT: "" } });
  assert.match(r.stdout, /4 tracks migrated, 0 uploaded, 4 uploads pending/);
  assert.doesNotMatch(r.stdout + r.stderr, /instrumental test track/, "never a prompt");
  const storage = await Storage.connect(server.env);
  t.after(() => storage.close());
  assert.equal(await new LibraryRepo(storage.db).count(), 4);
  assert.deepEqual(flat(path.join(data, "library")), tracks.map((x) => `${x.sha256}.mp3`).sort());
  // A bad library.json fails with the reason and a non-zero exit.
  fs.writeFileSync(path.join(data, "library", "library.json"), "{ nope");
  await assert.rejects(run(process.execPath, [script], { env: { ...process.env, ...server.env, FM_DATA_DIR: data, FM_STORAGE_ACCOUNT: "" } }), /not valid JSON/);
});
