// Moving the library out of library.json (#596, `npm run library:migrate`, scripts/library-migrate.mjs): the old
// manifest (schema/library.schema.json) and its bucket folders become one flat folder of <sha256>.mp3 files, one
// library_tracks row per entry and the station's decisions (status, rating) in library_station, every file uploaded
// to the storage's `library` container. All or nothing: everything is checked first (a missing file, a file that is
// not its sha256, or a sha256 shared by two entries aborts naming the entry); then the flat copies, the rows (one
// transaction) and the uploads; any failure removes what this run created and rolls the rows back. Only after all of
// it the old files, the emptied folders, library.json and its lock go. With no library.json it reconciles: every
// row's local file missing in the container is uploaded, so a run with no storage (its uploads pending) is finished
// by a later one. A second run changes nothing. It prints ids and counts, never a prompt.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/library.schema.json" with { type: "json" };
import { LIBRARY_CONTAINER, type BlobStore } from "./blob-store.ts";
import { foldTrackName, trackNameProblem } from "./library.ts";
import type { Db } from "./store/db.ts";
import { LibraryRepo, type LibraryRow } from "./store/repos.ts";

type OldTrack = LibraryRow & { file: string; importedAt: string };
export type MigrateResult = { migrated: number; uploaded: number; pendingUploads: number; removed: number };
export type MigrateOptions = { dir: string; db: Db; station: string; blobs: BlobStore | null; log?: (line: string) => void };

const checkManifest = new Ajv2020({ allErrors: false }).compile(schema);
const flatName = (sha256: string) => `${sha256}.mp3`;
const hashOf = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// The old manifest, checked whole; null when there is none.
function readOld(dir: string): OldTrack[] | null {
  const file = path.join(dir, "library.json");
  if (!fs.existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error("library.json: not valid JSON; nothing was migrated");
  }
  if (!checkManifest(data)) {
    const e = checkManifest.errors?.[0];
    throw new Error(`library.json: ${e?.instancePath || "/"} ${e?.message || "invalid"}; nothing was migrated`);
  }
  return (data as { tracks: OldTrack[] }).tracks;
}

export async function migrateLibrary(o: MigrateOptions): Promise<MigrateResult> {
  const log = o.log ?? (() => {});
  const dir = path.resolve(o.dir);
  const repo = new LibraryRepo(o.db);
  const result: MigrateResult = { migrated: 0, uploaded: 0, pendingUploads: 0, removed: 0 };
  const old = readOld(dir);

  if (old) {
    // 1. Everything checked before anything changes.
    const existing = new Map((await repo.all()).map((r) => [r.id, r]));
    const ids = new Set<string>();
    const shas = new Map<string, string>();
    const names = new Set<string>();
    for (const t of old) {
      if (ids.has(t.id)) throw new Error(`library.json: ${t.id} appears twice; nothing was migrated`);
      ids.add(t.id);
      if (shas.has(t.sha256)) throw new Error(`library.json: ${t.id} has the same sha256 as ${shas.get(t.sha256)}; nothing was migrated`);
      shas.set(t.sha256, t.id);
      const source = path.resolve(dir, t.file);
      if (!source.startsWith(dir + path.sep) || !fs.existsSync(source)) throw new Error(`library.json: the file of ${t.id} is missing; nothing was migrated`);
      if (hashOf(source) !== t.sha256) throw new Error(`library.json: the file of ${t.id} is not its sha256; nothing was migrated`);
      const row = existing.get(t.id);
      if (row && row.sha256 !== t.sha256) throw new Error(`library.json: ${t.id} is in the database with another file; nothing was migrated`);
      if (t.name !== undefined) {
        const problem = trackNameProblem(t.name, []);
        if (problem) throw new Error(`library.json: the name of ${t.id}: ${problem}; nothing was migrated`);
        if (names.has(foldTrackName(t.name))) throw new Error(`library.json: the name of ${t.id} is another track's; nothing was migrated`);
        names.add(foldTrackName(t.name));
      }
    }

    // 2. The flat copies, the rows and the uploads; any failure undoes what this run created.
    const copied: string[] = [];
    const uploaded: string[] = [];
    try {
      for (const t of old) {
        const dest = path.join(dir, flatName(t.sha256));
        if (fs.existsSync(dest)) continue;
        const tmp = `${dest}.${process.pid}.tmp`;
        fs.copyFileSync(path.join(dir, t.file), tmp);
        fs.renameSync(tmp, dest);
        copied.push(dest);
      }
      await o.db.tx(async (tx) => {
        const r = new LibraryRepo(tx);
        for (const t of old) {
          if (!existing.has(t.id)) {
            const row: LibraryRow = { ...t, sizeBytes: fs.statSync(path.join(dir, flatName(t.sha256))).size };
            delete (row as Partial<OldTrack>).file;
            await r.insert(row, t.name === undefined ? null : foldTrackName(t.name), null);
            result.migrated++;
          }
          await r.setStation(o.station, t.id, t.status, t.rating, null); // the old manifest kept no rating time
        }
        // The uploads inside the transaction: a failed one rolls the rows back.
        if (o.blobs) {
          for (const t of old) {
            const name = flatName(t.sha256);
            if (await o.blobs.exists(LIBRARY_CONTAINER, name)) continue;
            await o.blobs.upload(LIBRARY_CONTAINER, name, path.join(dir, name));
            uploaded.push(name);
          }
        }
      });
    } catch (err) {
      for (const file of copied) fs.rmSync(file, { force: true });
      for (const name of uploaded) await o.blobs?.remove(LIBRARY_CONTAINER, name).catch(() => {});
      throw err;
    }
    result.uploaded = uploaded.length;
    if (!o.blobs) result.pendingUploads = old.length;

    // 3. Only now the old layout goes: its files, the emptied bucket folders, library.json and its lock.
    for (const t of old) {
      const source = path.resolve(dir, t.file);
      if (source !== path.join(dir, flatName(t.sha256))) {
        fs.rmSync(source, { force: true });
        result.removed++;
      }
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !fs.readdirSync(path.join(dir, entry.name)).length) fs.rmdirSync(path.join(dir, entry.name));
    }
    fs.rmSync(path.join(dir, "library.json.lock"), { force: true });
    fs.rmSync(path.join(dir, "library.json"));
    log(`library: ${result.migrated} tracks migrated, ${result.uploaded} uploaded${o.blobs ? "" : `, ${result.pendingUploads} uploads pending (no FM_STORAGE_ACCOUNT)`}`);
    return result;
  }

  // No library.json: the reconciliation. Every row's local file the container lacks is uploaded.
  const rows = await repo.all();
  if (!o.blobs) {
    result.pendingUploads = rows.filter((r) => fs.existsSync(path.join(dir, flatName(r.sha256)))).length;
    log(`library: nothing to migrate${result.pendingUploads ? `; ${result.pendingUploads} uploads wait for FM_STORAGE_ACCOUNT` : ""}`);
    return result;
  }
  for (const r of rows) {
    const name = flatName(r.sha256);
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || (await o.blobs.exists(LIBRARY_CONTAINER, name))) continue;
    await o.blobs.upload(LIBRARY_CONTAINER, name, file);
    result.uploaded++;
  }
  log(`library: nothing to migrate; ${result.uploaded} uploaded`);
  return result;
}
