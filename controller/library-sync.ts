// The library's sync (#596): the files the station plays are on its own disk, FM_DATA_DIR/library/<sha256>.mp3, and
// the storage's `library` container is the master copy. For every track the station approved it checks the local file
// (its sha256, streamed, remembered by size and mtime so it is hashed once), downloads a missing one to a temporary
// name, checks it and only then renames it into place. Only a verified file is ever played (Library.resolve asks
// isVerified). A file that is not its sha256 is deleted and recorded as a `warn` event (library_sync_mismatch, the
// friendly id only); storage unreachable leaves the local files as they are, says so in status() and never throws
// into the block. With no storage it only verifies what is local. Downloads go one at a time; a storage error ends the
// run and the next one (60 s, or a kick after an approval) tries again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { LIBRARY_CONTAINER, type BlobStore } from "./blob-store.ts";
import { recordSecurityEvent } from "./store/events.ts";

export const SYNC_EVERY_MS = 60_000;
const SHA = /^[0-9a-f]{64}$/;

export type SyncTrack = { id: string; sha256: string };
export type SyncStatus = {
  at: number | null; // the last run's end
  storage: "none" | "ok" | "unreachable";
  verified: number; // approved tracks whose file is local and checked
  missing: number; // approved tracks with no verified local file
  downloaded: number; // in the last run
  mismatches: number; // in the last run
};
export type SyncOptions = {
  dir: string;
  blobs?: BlobStore | null;
  // A mismatch's event; recordSecurityEvent by default.
  report?: (type: "library_sync_mismatch", details: { id: string }) => void;
  log?: (line: string) => void;
  now?: () => number;
};

export class LibrarySync {
  readonly dir: string;
  #blobs: BlobStore | null;
  #report: NonNullable<SyncOptions["report"]>;
  #log: (line: string) => void;
  #now: () => number;
  #verified = new Map<string, { size: number; mtimeMs: number }>();
  #status: SyncStatus;
  #running: Promise<SyncStatus> | null = null;
  #again = false;
  #tracks: () => SyncTrack[] = () => [];
  #timer: NodeJS.Timeout | null = null;

  constructor(o: SyncOptions) {
    this.dir = path.resolve(o.dir);
    this.#blobs = o.blobs ?? null;
    this.#report = o.report ?? ((type, details) => recordSecurityEvent({ type, severity: "warn", details }));
    this.#log = o.log ?? (() => {});
    this.#now = o.now ?? Date.now;
    this.#status = { at: null, storage: this.#blobs ? "ok" : "none", verified: 0, missing: 0, downloaded: 0, mismatches: 0 };
  }

  fileOf(sha256: string): string {
    if (!SHA.test(sha256)) throw new RangeError("not a sha256");
    return path.join(this.dir, `${sha256}.mp3`);
  }

  // Whether the local file of this sha256 was checked and has not changed since (a regular file, same size and
  // mtime). Cheap: one lstat.
  isVerified(sha256: string): boolean {
    const seen = this.#verified.get(sha256);
    if (!seen) return false;
    try {
      const s = fs.lstatSync(this.fileOf(sha256));
      if (s.isFile() && s.size === seen.size && s.mtimeMs === seen.mtimeMs) return true;
    } catch {}
    this.#verified.delete(sha256);
    return false;
  }

  // Checks the local file of a track: true when it is its sha256. One that is not is deleted and reported.
  async verify(track: SyncTrack): Promise<boolean> {
    if (this.isVerified(track.sha256)) return true;
    const file = this.fileOf(track.sha256);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;
    if ((await hashFile(file)) === track.sha256) {
      this.#verified.set(track.sha256, { size: stat.size, mtimeMs: stat.mtimeMs });
      return true;
    }
    this.#mismatch(track, file);
    return false;
  }

  #mismatch(track: SyncTrack, file: string): void {
    fs.rmSync(file, { force: true });
    this.#status.mismatches++;
    this.#report("library_sync_mismatch", { id: track.id });
    this.#log(JSON.stringify({ library: "mismatch", id: track.id }));
  }

  // One run over these (approved) tracks: each local file checked, each missing one downloaded and checked. Never
  // throws: a storage error ends the run with status.storage "unreachable".
  async run(tracks: SyncTrack[]): Promise<SyncStatus> {
    this.#status = { ...this.#status, downloaded: 0, mismatches: 0 };
    let storage: SyncStatus["storage"] = this.#blobs ? "ok" : "none";
    for (const t of tracks) {
      if (!SHA.test(t.sha256)) continue;
      if (await this.verify(t)) continue;
      if (!this.#blobs || storage === "unreachable") continue;
      const file = this.fileOf(t.sha256);
      const tmp = `${file}.${process.pid}.download`;
      try {
        await this.#blobs.download(LIBRARY_CONTAINER, `${t.sha256}.mp3`, tmp);
      } catch {
        fs.rmSync(tmp, { force: true });
        storage = "unreachable";
        this.#log(JSON.stringify({ library: "sync", storage: "unreachable" }));
        continue;
      }
      if ((await hashFile(tmp)) !== t.sha256) {
        this.#mismatch(t, tmp);
        continue;
      }
      fs.renameSync(tmp, file);
      const s = fs.lstatSync(file);
      this.#verified.set(t.sha256, { size: s.size, mtimeMs: s.mtimeMs });
      this.#status.downloaded++;
    }
    const verified = tracks.filter((t) => SHA.test(t.sha256) && this.isVerified(t.sha256)).length;
    this.#status = { ...this.#status, at: this.#now(), storage, verified, missing: tracks.length - verified };
    return this.status();
  }

  status(): SyncStatus {
    return { ...this.#status };
  }

  // What the timer and kick() sync: the station's approved tracks, read when each run starts.
  watch(tracks: () => SyncTrack[]): void {
    this.#tracks = tracks;
  }

  // A run now (or right after the one running), never two at once.
  kick(): Promise<SyncStatus> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = (async () => {
      let status: SyncStatus;
      do {
        this.#again = false;
        status = await this.run(this.#tracks()).catch(() => this.status());
      } while (this.#again);
      this.#running = null;
      return status;
    })();
    return this.#running;
  }

  start(): void {
    if (this.#timer) return;
    void this.kick();
    this.#timer = setInterval(() => void this.kick(), SYNC_EVERY_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }
}

export function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}
