// The library (#485, #596): recorded instrumental tracks generated offline (ACE-Step on Dilo's PC). Each track is a
// library_tracks row in the records' database, shared by every station, and what a station decided (approved,
// discarded, its rating) is library_station; a track with no row for a station is pending for it. Each file is named
// by its content, FM_DATA_DIR/library/<sha256>.mp3 (data/dev/library/ in development), one flat folder; the storage's
// `library` container is the master copy and the sync (controller/library-sync.ts) brings and checks what the
// station approved. Only approved tracks whose local file was checked ever go on air; a discarded file stays on disk
// and can be approved later. Nothing here deletes a track.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import autopilot from "../scene/autopilot.js";
import genres from "../scene/genres.js";
import { artistNamedIn, namesSong } from "./artists.ts";
import { LIBRARY_CONTAINER, type BlobStore } from "./blob-store.ts";
import { LibrarySync, type SyncStatus } from "./library-sync.ts";
import { libraryDir as sharedLibraryDir } from "./paths.ts";
import type { Db } from "./store/db.ts";
import { LibraryRepo, type LibraryRow } from "./store/repos.ts";
import { screenTextProblem } from "./validation.ts";

export type LibraryVibe = "tranqui" | "arriba" | "de noche";
export type LibraryStatus = "pending" | "approved" | "discarded";
// A track as the station sees it (store/repos.ts LibraryRow): its id (<genre>-<vibe>-NN, the friendly id), its
// own name (#501), genre, vibe, size, duration, bpm, key, loudness and the gain applied at playback, its sha256 (the
// file's identity and name), the station's status and rating, when it was imported and how it was made.
export type LibraryTrack = LibraryRow;
export type BucketSummary = { approved: number; pending: number; discarded: number };

export const VIBES: readonly LibraryVibe[] = ["tranqui", "arriba", "de noche"];
export const STATUSES: readonly LibraryStatus[] = ["pending", "approved", "discarded"];
// The on-air loudness every track is brought to, matched to the composed music.
export const TARGET_LUFS = -16;
const GAIN_MAX_DB = 20;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const vibeSlug = (vibe: string) => vibe.replace(/ /g, "-");
// The scene's vibes (scene/catalog.js) ↔ the library's words.
const SCENE_VIBE: Record<LibraryVibe, string> = { tranqui: "chill", arriba: "upbeat", "de noche": "night" };
export const libraryVibe = (sceneVibe: string): LibraryVibe | null => (Object.keys(SCENE_VIBE) as LibraryVibe[]).find((v) => SCENE_VIBE[v] === sceneVibe) ?? null;
export const sceneVibe = (vibe: LibraryVibe): string => SCENE_VIBE[vibe];

// A track's bucket: "cumbia-tranqui", "cumbia-villera-de-noche".
export function bucketOf(genre: string, vibe: string): string {
  return `${genre.replace("/", "-")}-${vibeSlug(vibe)}`;
}

// The bucket of the music on air ({ genre, style, vibe } as the scene and the vote have it), or null when the vibe is
// not one of the library's. A genre's first style is the genre alone ("cumbia" is clásica).
export function bucketForMusic(music: { genre: string; style?: string | null; vibe: string }): string | null {
  const vibe = libraryVibe(music.vibe);
  if (!vibe) return null;
  const first = genres.STYLES[music.genre]?.[0];
  const genre = music.style && music.style !== first ? `${music.genre}/${music.style}` : music.genre;
  return bucketOf(genre, vibe);
}

// The on-air title: a fixed template from the catalog's own labels ("Cumbia tranqui"), never a file name or a prompt.
export function libraryTitle(genre: string, vibe: LibraryVibe): string {
  const [g, style] = genre.split("/");
  const name = genres.get(g, style)?.name || g;
  const text = `${name} ${vibe}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---- a track's own name (#501) -----------------------------------------------------------------------------

export const NAME_MAX = 40;
// A name as compared for uniqueness: no case, accents or spacing.
export const foldTrackName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Why a track's name cannot be stored, or null: empty, longer than 40, padded or holding a control character, the
// same as one of `others` (folded), failing the screen line's checks (a link, an artist, a promotion) or a known song.
export function trackNameProblem(name: unknown, others: Iterable<string>): string | null {
  if (typeof name !== "string") return "the name must be text";
  if (!name.trim()) return "the name is empty";
  if (name.length > NAME_MAX) return `the name is longer than ${NAME_MAX} characters`;
  if (/\p{Cc}/u.test(name)) return "the name holds a control character";
  if (name !== name.trim()) return "the name starts or ends with spaces";
  const folded = foldTrackName(name);
  for (const other of others) if (foldTrackName(other) === folded) return "another track already has that name";
  const screen = screenTextProblem(name);
  if (screen) return `the name ${screen}`;
  if (artistNamedIn(name)) return "the name names an artist";
  if (namesSong(name)) return "the name is a known song's title";
  return null;
}

// What a file's name says: `<genre>-<vibe>-NN.mp3`, the genre a catalog value (a style as `<genre>-<style>`).
export type ParsedName = { ok: true; id: string; genre: string; vibe: LibraryVibe; bucket: string } | { ok: false; reason: string };
export function parseTrackName(name: string): ParsedName {
  const m = /^([a-z0-9_-]+?)-(tranqui|arriba|de-noche|[a-z]+)-(\d{2,4})\.mp3$/.exec(name);
  if (!m) return { ok: false, reason: "the name is not <genre>-<vibe>-NN.mp3" };
  const [, genrePart, vibePart, number] = m;
  const vibe = VIBES.find((v) => vibeSlug(v) === vibePart);
  const [g, style, ...rest] = genrePart.split("-");
  const known = genres.ORDER.includes(g) && !rest.length && (style === undefined || (genres.STYLES[g] || []).includes(style));
  if (!known) return { ok: false, reason: `genre "${genrePart}" is not in the catalog` };
  if (!vibe) return { ok: false, reason: `vibe "${vibePart}" is not tranqui, arriba or de noche` };
  const genre = style ? `${g}/${style}` : g;
  const bucket = bucketOf(genre, vibe);
  return { ok: true, id: `${bucket}-${number}`, genre, vibe, bucket };
}

// ---- MP3: a frame and Xing/VBRI parser, so the import needs no ffmpeg for the duration -----------------------

const BITRATES: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Record<number, number[]> = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000] };

type Frame = { length: number; samples: number; rate: number; version: number; mono: boolean };
function frameAt(buf: Buffer, i: number): Frame | null {
  if (i + 4 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return null;
  const v = (buf[i + 1] >> 3) & 3;
  const l = (buf[i + 1] >> 1) & 3;
  const bi = buf[i + 2] >> 4;
  const si = (buf[i + 2] >> 2) & 3;
  if (v === 1 || l === 0 || bi === 0 || bi === 15 || si === 3) return null;
  const version = v === 3 ? 1 : v === 2 ? 2 : 25;
  const layer = 4 - l;
  const kbps = BITRATES[`${version === 1 ? 1 : 2}-${layer}`][bi];
  const rate = RATES[version][si];
  const pad = (buf[i + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && version !== 1 ? 576 : 1152;
  const length = layer === 1 ? Math.floor((12 * kbps * 1000) / rate + pad) * 4 : Math.floor(((samples / 8) * kbps * 1000) / rate) + pad;
  return { length, samples, rate, version, mono: buf[i + 3] >> 6 === 3 };
}

// Whether the bytes are an MP3, and how long it plays.
export function mp3Info(buf: Buffer): { ok: true; durationSeconds: number } | { ok: false } {
  let start = 0;
  if (buf.length >= 10 && buf.toString("latin1", 0, 3) === "ID3") {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    start = 10 + size + (buf[5] & 0x10 ? 10 : 0);
  }
  // The first frame whose next frame (or the end) is where its length says: a stray 0xFF is not a frame.
  let first = -1;
  for (let i = start; i < Math.min(buf.length, start + 65_536); i++) {
    const f = frameAt(buf, i);
    if (f && f.length > 4 && (i + f.length === buf.length || frameAt(buf, i + f.length))) {
      first = i;
      break;
    }
  }
  if (first < 0) return { ok: false };
  const head = frameAt(buf, first)!;
  // A VBR file says its frame count in a Xing/Info or a VBRI header inside its first frame.
  const side = head.version === 1 ? (head.mono ? 17 : 32) : head.mono ? 9 : 17;
  const xing = first + 4 + side;
  const tag = buf.toString("latin1", xing, xing + 4);
  if ((tag === "Xing" || tag === "Info") && buf.readUInt32BE(xing + 4) & 1) {
    const frames = buf.readUInt32BE(xing + 8);
    if (frames > 0) return { ok: true, durationSeconds: (frames * head.samples) / head.rate };
  }
  if (buf.toString("latin1", first + 36, first + 40) === "VBRI") {
    const frames = buf.readUInt32BE(first + 36 + 14);
    if (frames > 0) return { ok: true, durationSeconds: (frames * head.samples) / head.rate };
  }
  let seconds = 0;
  for (let i = first, f = frameAt(buf, i); f && f.length > 4; i += f.length, f = frameAt(buf, i)) seconds += f.samples / f.rate;
  return seconds > 0 ? { ok: true, durationSeconds: seconds } : { ok: false };
}

// ---- loudness: ffmpeg's ebur128 filter, run with fixed arguments and no shell --------------------------------

export function parseEbur128(stderr: string): number | null {
  const all = [...stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?)\s+LUFS/g)];
  const last = all.at(-1);
  return last ? Number(last[1]) : null;
}

export function measureLoudness(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      "ffmpeg",
      ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=framelog=verbose", "-f", "null", "-"],
      { maxBuffer: 16 * 1024 * 1024, timeout: 300_000, shell: false },
      (err, _stdout, stderr) => {
        if (err) return reject(new Error((err as NodeJS.ErrnoException).code === "ENOENT" ? "ffmpeg not found" : "ffmpeg failed"));
        const lufs = parseEbur128(String(stderr));
        if (lufs === null || !Number.isFinite(lufs)) return reject(new Error("no integrated loudness in ffmpeg's output"));
        resolve(lufs);
      },
    );
  });
}

export const gainFor = (lufs: number) => Math.max(-GAIN_MAX_DB, Math.min(GAIN_MAX_DB, Math.round((TARGET_LUFS - lufs) * 10) / 10));

// ---- the library: rows in the database, files on this disk (#596) ----------------------------------------------

export const RELOAD_EVERY_MS = 30_000;

export type LibraryOptions = {
  dir: string; // FM_DATA_DIR/library: the flat folder of <sha256>.mp3 files
  db: Db;
  station: string;
  sync?: LibrarySync; // one that only checks local files, by default
  // false in the admin's process (#598): no file is brought for an approval, only the one being listened to.
  background?: boolean;
  log?: (line: string) => void;
  now?: () => number;
};

// The station's view of the library, cached so the player's reads stay synchronous: loaded at open, reloaded every
// 30 s (an import from another process shows up) and after every write. Every write goes through one transaction.
// A database that fails a reload keeps the last view; one that fails the first load is error() until it answers.
export class Library {
  readonly dir: string;
  readonly station: string;
  readonly sync: LibrarySync;
  readonly db: Db;
  #tracks: LibraryTrack[] = [];
  #loaded = false;
  #error: string | null = null;
  #log: (line: string) => void;
  #now: () => number;
  #timer: NodeJS.Timeout | null = null;
  #background: boolean;
  #changed = new Set<() => void>();

  private constructor(o: LibraryOptions) {
    this.#background = o.background ?? true;
    this.dir = path.resolve(o.dir);
    this.station = o.station;
    this.db = o.db;
    this.#log = o.log || (() => {});
    this.#now = o.now || Date.now;
    this.sync = o.sync || new LibrarySync({ dir: this.dir, log: this.#log });
    this.sync.watch(() => this.#tracks.filter((t) => t.status === "approved"));
  }

  static async open(o: LibraryOptions): Promise<Library> {
    const library = new Library(o);
    await library.reload();
    return library;
  }

  async reload(): Promise<void> {
    try {
      this.#tracks = await new LibraryRepo(this.db).view(this.station);
      this.#loaded = true;
      this.#error = null;
    } catch (err) {
      if (!this.#loaded) this.#error = "the library could not be read from the database";
      this.#log(JSON.stringify({ library: "reload failed", error: (err as Error).name }));
    }
  }

  // Checks every approved track's local file now (and downloads what is missing when storage is set).
  syncNow(): Promise<SyncStatus> {
    return this.sync.kick();
  }

  // Told after every write of this process (an approval, a rating, a name): the admin tells the station (#598).
  onChange(fn: () => void): void {
    this.#changed.add(fn);
  }

  // The reload and the sync on their timers (the controller); without the background, the reload alone.
  start(): void {
    if (this.#background) this.sync.start();
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.reload(), RELOAD_EVERY_MS);
    this.#timer.unref();
  }

  stop(): void {
    this.sync.stop();
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  // Why the library could not be read, or null.
  error(): string | null {
    return this.#error;
  }

  tracks(): LibraryTrack[] {
    return this.#tracks.map((t) => structuredClone(t));
  }

  get(id: string): LibraryTrack | null {
    const t = this.#tracks.find((x) => x.id === id);
    return t ? structuredClone(t) : null;
  }

  // In one transaction: the station's view read fresh, the change made, then the cache reloaded.
  async #write<T>(change: (repo: LibraryRepo, view: LibraryTrack[]) => Promise<T>): Promise<T> {
    const out = await this.db.tx(async (t) => {
      const repo = new LibraryRepo(t);
      return change(repo, await repo.view(this.station));
    });
    await this.reload();
    for (const fn of this.#changed) fn();
    return out;
  }

  // What an approval does on this disk: the newly approved files checked now (so they may play at once), and the
  // sync kicked for what is not here (within a minute, the timer otherwise).
  async #approved(tracks: LibraryTrack[]): Promise<void> {
    if (!tracks.length || !this.#background) return;
    for (const t of tracks) await this.sync.verify(t);
    void this.sync.kick();
  }

  // Curation (Administración > Sala de escucha): the track after the change and what it was, or null for an unknown id.
  async setStatus(id: unknown, status: LibraryStatus): Promise<{ track: LibraryTrack; old: LibraryStatus } | null> {
    if (typeof id !== "string" || !ID.test(id)) return null;
    if (!(STATUSES as readonly string[]).includes(status)) throw new RangeError("status: pending, approved or discarded");
    const old = await this.#write(async (repo, view) => {
      const t = view.find((x) => x.id === id);
      if (!t) return null;
      await repo.setStatus(this.station, [id], status);
      return t.status;
    });
    if (old === null) return null;
    const track = this.get(id) as LibraryTrack;
    if (status === "approved") await this.#approved([track]);
    return { track, old };
  }
  // Many tracks at once (#493), all or nothing: every id is checked (a track id, no repeat, no more ids than the
  // library holds, each one a track) in the transaction before anything changes; one bad id throws a RangeError and
  // nothing is written. What it gives: each track whose status really changed, with what it was.
  async setStatusMany(ids: unknown, status: LibraryStatus): Promise<{ track: LibraryTrack; old: LibraryStatus }[]> {
    if (!(STATUSES as readonly string[]).includes(status)) throw new RangeError("status: pending, approved or discarded");
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string" || id.length > 80 || !ID.test(id))) throw new RangeError("ids: a non-empty list of track ids");
    if (new Set(ids).size !== ids.length) throw new RangeError("ids: an id appears twice");
    const olds = await this.#write(async (repo, view) => {
      if (ids.length > view.length) throw new RangeError("ids: more than the library holds");
      const byId = new Map(view.map((t) => [t.id, t]));
      const unknown = ids.find((id) => !byId.has(id));
      if (unknown !== undefined) throw new RangeError(`ids: no track ${unknown}`);
      const changed = (ids as string[]).filter((id) => byId.get(id)!.status !== status).map((id) => ({ id, old: byId.get(id)!.status }));
      await repo.setStatus(this.station, changed.map((c) => c.id), status);
      return changed;
    });
    const changed = olds.map(({ id, old }) => ({ track: this.get(id) as LibraryTrack, old }));
    if (status === "approved") await this.#approved(changed.map((c) => c.track));
    return changed;
  }
  approve(id: unknown) {
    return this.setStatus(id, "approved");
  }
  discard(id: unknown) {
    return this.setStatus(id, "discarded");
  }
  // 1 to 5, or null to clear it; anything else throws a RangeError and changes nothing. The station's own rating.
  async rate(id: unknown, rating: unknown): Promise<{ track: LibraryTrack; old: number | null } | null> {
    if (rating !== null && !(Number.isInteger(rating) && (rating as number) >= 1 && (rating as number) <= 5)) throw new RangeError("rating: 1 to 5, or null");
    if (typeof id !== "string" || !ID.test(id)) return null;
    const old = await this.#write(async (repo, view) => {
      const t = view.find((x) => x.id === id);
      if (!t) return undefined;
      await repo.rate(this.station, id, rating as number | null, this.#now());
      return t.rating;
    });
    return old === undefined ? null : { track: this.get(id) as LibraryTrack, old };
  }

  // A track's own name (#501), trimmed: it passes trackNameProblem against every other track's, or a RangeError says
  // why and nothing changes. It can be changed, never cleared. Null for an unknown id. Shared by every station.
  async rename(id: unknown, name: unknown): Promise<{ track: LibraryTrack; old: string | null } | null> {
    if (typeof name !== "string") throw new RangeError("the name must be text");
    const wanted = name.trim();
    const own = trackNameProblem(wanted, []);
    if (own) throw new RangeError(own);
    if (typeof id !== "string" || !ID.test(id)) return null;
    const old = await this.#write(async (repo, view) => {
      const t = view.find((x) => x.id === id);
      if (!t) return undefined;
      const problem = trackNameProblem(wanted, view.filter((x) => x.id !== id && x.name !== undefined).map((x) => x.name as string));
      if (problem) throw new RangeError(problem);
      await repo.rename(id, wanted, foldTrackName(wanted));
      return t.name ?? null;
    });
    return old === undefined ? null : { track: this.get(id) as LibraryTrack, old };
  }

  // Names for tracks that have none (#501, library-names.ts), in one transaction: a name only where none is set yet,
  // never one another track took meanwhile or one that fails trackNameProblem. What was written, and why not the rest.
  async nameUnnamed(entries: Iterable<[string, string]>): Promise<{ named: { id: string; name: string }[]; refused: Map<string, string> }> {
    const refused = new Map<string, string>();
    const named = await this.#write(async (repo, view) => {
      const used = view.flatMap((t) => (t.name === undefined ? [] : [t.name]));
      const out: { id: string; name: string }[] = [];
      for (const [id, name] of entries) {
        const t = view.find((x) => x.id === id);
        if (!t || t.name !== undefined) continue;
        const problem = trackNameProblem(name, used);
        if (problem) {
          refused.set(id, problem);
          continue;
        }
        await repo.rename(id, name, foldTrackName(name));
        used.push(name);
        out.push({ id, name });
      }
      return out;
    });
    return { named, refused };
  }

  // A new track (the import), pending for every station. False when its id or its content is there already.
  async add(track: LibraryTrack): Promise<boolean> {
    if (track.name !== undefined && trackNameProblem(track.name, [])) throw new RangeError(`the name of ${track.id}: ${trackNameProblem(track.name, [])}`);
    return this.#write(async (repo, view) => {
      if (view.some((t) => t.sha256 === track.sha256 || t.id === track.id)) return false;
      // A name another writer took meanwhile is left for Claude.
      const named = track.name !== undefined && !view.some((t) => t.name !== undefined && foldTrackName(t.name) === foldTrackName(track.name as string));
      const row = { ...track, status: "pending" as const, rating: null };
      if (!named) delete row.name;
      await repo.insert(row, named ? foldTrackName(track.name as string) : null);
      return true;
    });
  }

  // Per bucket, how many tracks are approved, pending and discarded (for this station).
  summary(): Record<string, BucketSummary> {
    const out: Record<string, BucketSummary> = {};
    for (const t of this.#tracks) {
      const b = (out[bucketOf(t.genre, t.vibe)] ||= { approved: 0, pending: 0, discarded: 0 });
      b[t.status]++;
    }
    return out;
  }

  // The file a track's id names: <sha256>.mp3 in the flat folder, only once the sync has checked it (#596).
  resolve(id: unknown): { track: LibraryTrack; file: string } | null {
    if (typeof id !== "string" || id.length > 80 || !ID.test(id)) return null;
    const track = this.#tracks.find((x) => x.id === id);
    if (!track || !this.sync.isVerified(track.sha256)) return null;
    return { track: structuredClone(track), file: this.sync.fileOf(track.sha256) };
  }

  // The same for the admin's page-only player, which also plays a pending track: its local file checked now when the
  // sync has not, or brought from storage and checked when it is not here (the sync brings only approved tracks, and a
  // track must be heard before it is approved); a file that is not its sha256 is deleted and reported, never played.
  async resolveChecked(id: unknown, o: { timeoutMs?: number } = {}): Promise<{ track: LibraryTrack; file: string } | null> {
    if (typeof id !== "string" || id.length > 80 || !ID.test(id)) return null;
    const track = this.#tracks.find((x) => x.id === id);
    if (!track || !(await this.sync.fetch(track, o.timeoutMs))) return null;
    return { track: structuredClone(track), file: this.sync.fileOf(track.sha256) };
  }
}

// ---- the selection: which approved track of a bucket plays next ------------------------------------------------

export type LibraryPlay = { id: string; at: number; block: number | null };

// Pure. From the bucket's approved tracks, every one not played in this block nor within repeatHours, weighted by
// its rating (unrated counts as 3) and, between tracks of the same rating, by how recently it was imported (#569): the
// latest imported adds up to half a point (0.5 × how many of its rating were imported before it / how many there
// are), so it never reaches the next rating. When every one is excluded, the one played longest ago, never one played in this
// block while another is left. Null when the bucket has no approved track.
export function pickLibraryTrack(bucket: LibraryTrack[], history: LibraryPlay[], now: number, settings: { repeatHours: number; block: number | null }, rng: () => number = Math.random): LibraryTrack | null {
  const approved = bucket.filter((t) => t.status === "approved");
  if (!approved.length) return null;
  const since = now - settings.repeatHours * 3_600_000;
  const inBlock = new Set(history.filter((h) => settings.block !== null && h.block === settings.block).map((h) => h.id));
  const recent = new Set(history.filter((h) => h.at >= since).map((h) => h.id));
  const free = approved.filter((t) => !inBlock.has(t.id) && !recent.has(t.id));
  if (free.length) {
    const rating = (t: LibraryTrack) => t.rating ?? 3;
    const imported = (t: LibraryTrack) => Date.parse(t.importedAt) || 0;
    const recency = (t: LibraryTrack) => {
      const peers = free.filter((x) => rating(x) === rating(t));
      return (0.5 * peers.filter((x) => imported(x) < imported(t)).length) / peers.length;
    };
    const weights = new Map(free.map((t) => [t, rating(t) + recency(t)]));
    const weight = (t: LibraryTrack) => weights.get(t) as number;
    const total = free.reduce((sum, t) => sum + weight(t), 0);
    let r = rng() * total;
    for (const t of free) {
      r -= weight(t);
      if (r < 0) return t;
    }
    return free[free.length - 1];
  }
  const lastPlayed = (id: string) => Math.max(-Infinity, ...history.filter((h) => h.id === id).map((h) => h.at));
  const notInBlock = approved.filter((t) => !inBlock.has(t.id));
  const pool = notInBlock.length ? notInBlock : approved;
  return pool.reduce((best, t) => (lastPlayed(t.id) < lastPlayed(best.id) ? t : best));
}

// The approved tracks of a bucket whose file is there (`resolve`), when it has at least minApproved of them; else null
// (the block composes). A manifest that says approved for a file that is gone never counts toward the threshold.
export function libraryBucket(library: Library | undefined, bucket: string | null, minApproved: number): LibraryTrack[] | null {
  if (!library || !bucket || library.error()) return null;
  const tracks = library.tracks().filter((t) => t.status === "approved" && bucketOf(t.genre, t.vibe) === bucket && library.resolve(t.id) !== null);
  return tracks.length >= minApproved ? tracks : null;
}

// The floor of "Temas ya creados" (#569): minApproved while any bucket of the library has that many approved tracks
// with their file there, so a short bucket does not repeat the same few; when none reaches it, 1, so any bucket with a
// playable track plays.
export function libraryFloor(library: Library | undefined, minApproved: number): number {
  if (!library || library.error()) return 1;
  const counts = new Map<string, number>();
  for (const t of library.tracks()) {
    if (t.status !== "approved" || library.resolve(t.id) === null) continue;
    const bucket = bucketOf(t.genre, t.vibe);
    const n = (counts.get(bucket) ?? 0) + 1;
    if (n >= minApproved) return minApproved;
    counts.set(bucket, n);
  }
  return 1;
}

// Why "Temas ya creados" has to compose (#569), or null when at least one approved track has its file there: no library
// or a manifest that failed ("library_error", "La biblioteca no se pudo leer"), no approved track ("no_approved", "No
// hay temas aprobados"), or approved tracks whose files are all gone ("files_missing", "Faltan los archivos de los
// temas"). A fixed reason only: never a path, a file name or a prompt.
export type LibraryHealth = "no_approved" | "files_missing" | "library_error" | null;
export function libraryHealth(library: Library | undefined): LibraryHealth {
  if (!library || library.error()) return "library_error";
  const approved = library.tracks().filter((t) => t.status === "approved");
  if (!approved.length) return "no_approved";
  return approved.some((t) => library.resolve(t.id) !== null) ? null : "files_missing";
}

// The genres the closed vote may offer for a vibe (#486, controller/vote-options.ts): those with a bucket (the genre
// alone or one of its styles) that libraryBucket would play, in catalog order. The same check the player makes.
export function eligibleGenres(library: Library | undefined, vibe: string, minApproved: number): string[] {
  if (!library) return [];
  return genres.ORDER.filter((genre: string) => (genres.STYLES[genre] || [null]).some((style: string | null) => libraryBucket(library, bucketForMusic({ genre, style, vibe }), minApproved)));
}

// What the schedule may play from the library (#561, scene/autopilot.js musicAt): for each scene vibe, the genre
// values with a bucket libraryBucket would play ("cumbia", or "cumbia/villera" when only a style has one), one per
// genre (its first style with a bucket), in catalog order. Empty lists for no library or a manifest error.
export type Playable = { chill: string[]; upbeat: string[]; night: string[] };
export function libraryPlayable(library: Library | undefined, minApproved: number): Playable {
  const playable: Playable = { chill: [], upbeat: [], night: [] };
  if (!library || library.error()) return playable;
  for (const vibe of Object.keys(playable) as (keyof Playable)[]) {
    for (const genre of genres.ORDER as string[]) {
      const styles: (string | null)[] = genres.STYLES[genre] || [null];
      const i = styles.findIndex((style) => libraryBucket(library, bucketForMusic({ genre, style, vibe }), minApproved));
      if (i < 0) continue;
      playable[vibe].push(i === 0 || !styles[i] ? genre : `${genre}/${styles[i]}`);
    }
  }
  return playable;
}

// "Temas ya creados" (#569): the music that really plays for a decided one (a vote, the schedule). `plays` says whether
// the library plays a music's bucket now (libraryBucket at the floor); `playable` is libraryPlayable's map. The same
// music when its bucket plays; else the same genre (its style, or the genre's playable one) in the closest vibe (#561's
// order, scene/autopilot.js CLOSEST_VIBES); else another playable genre in the first vibe that has one, rotating by
// `rotate` (the Argentina hour, as the schedule's substitute does). A new vibe or genre takes its preset's bpm. The
// input untouched when nothing is playable (it composes, never silence).
type FitMusic = { genre: string; style?: string; vibe: string; bpm: number };
const CLOSEST_VIBES: Record<string, string[]> = autopilot.CLOSEST_VIBES;
function musicOfValue(value: string, vibe: string): FitMusic {
  const [genre, style] = value.split("/");
  const music: FitMusic = { genre, vibe, bpm: genres.get(genre, style).vibes[vibe].bpm };
  if (style) music.style = style;
  return music;
}
export function fitToLibrary<M extends FitMusic>(music: M, playable: Playable, plays: (m: FitMusic) => boolean, rotate = 0): M | FitMusic {
  if (plays(music)) return music;
  const lists = playable as Record<string, string[]>;
  const vibes = CLOSEST_VIBES[music.vibe] || [music.vibe];
  for (const vibe of vibes) {
    const same = { genre: music.genre, ...(music.style && { style: music.style }), vibe };
    if (vibe !== music.vibe && plays({ ...same, bpm: music.bpm })) return musicOfValue(music.style && music.style !== genres.STYLES[music.genre]?.[0] ? `${music.genre}/${music.style}` : music.genre, vibe);
    const style = (lists[vibe] || []).find((v) => v.split("/")[0] === music.genre);
    if (style) return musicOfValue(style, vibe);
  }
  const vibe = vibes.find((v) => (lists[v] || []).length);
  if (!vibe) return music;
  const values = lists[vibe];
  return musicOfValue(values[Math.abs(Math.floor(rotate)) % values.length], vibe);
}

// ---- serving a track's file ------------------------------------------------------------------------------

// Sends an MP3 the library resolved, whole or one byte range, streamed (never read whole into memory).
export function sendAudio(req: http.IncomingMessage, res: http.ServerResponse, file: string, headers: Record<string, string> = {}): void {
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    res.writeHead(404, headers).end();
    return;
  }
  const base = { "content-type": "audio/mpeg", "accept-ranges": "bytes", "cache-control": "no-store", ...headers };
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (req.headers.range) {
    if (!range || (range[1] === "" && range[2] === "")) {
      res.writeHead(416, { ...base, "content-range": `bytes */${size}` }).end();
      return;
    }
    if (range[1] === "") start = Math.max(0, size - Number(range[2]));
    else {
      start = Number(range[1]);
      if (range[2] !== "") end = Math.min(end, Number(range[2]));
    }
    if (start >= size || start > end) {
      res.writeHead(416, { ...base, "content-range": `bytes */${size}` }).end();
      return;
    }
    status = 206;
  }
  res.writeHead(status, { ...base, "content-length": String(end - start + 1), ...(status === 206 && { "content-range": `bytes ${start}-${end}/${size}` }) });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file, { start, end });
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

// ---- import ----------------------------------------------------------------------------------------------

export type ImportResult = { added: string[]; skipped: string[]; refused: { file: string; reason: string }[] };
export type ImportOptions = { measureLoudness?: (file: string) => Promise<number>; now?: () => number; blobs?: BlobStore | null };

const text = (v: unknown, max: number, fallback: string) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : fallback);

// Copies every <genre>-<vibe>-NN.mp3 of a folder into the library as pending: its file to <sha256>.mp3, uploaded to
// the storage (when set) before its row is inserted (#596). The same file twice is a no-op; a
// refusal says why, never the prompt. It never deletes anything.
export async function importFolder(folder: string, library: Library, options: ImportOptions = {}): Promise<ImportResult> {
  const measure = options.measureLoudness || measureLoudness;
  const now = options.now || Date.now;
  const result: ImportResult = { added: [], skipped: [], refused: [] };
  const names = fs.readdirSync(folder).filter((n) => n.toLowerCase().endsWith(".mp3")).sort();
  for (const name of names) {
    const refuse = (reason: string) => result.refused.push({ file: name, reason });
    const parsed = parseTrackName(name);
    if (!parsed.ok) {
      refuse(parsed.reason);
      continue;
    }
    const source = path.join(folder, name);
    const bytes = fs.readFileSync(source);
    const info = mp3Info(bytes);
    if (!info.ok) {
      refuse("not an MP3");
      continue;
    }
    let sidecar: Record<string, unknown> = {};
    const sidecarFile = path.join(folder, name.replace(/\.mp3$/i, ".json"));
    if (fs.existsSync(sidecarFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(sidecarFile, "utf8"));
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
        sidecar = data;
      } catch {
        refuse("its sidecar is not a JSON object");
        continue;
      }
    }
    const prompt = typeof sidecar.prompt === "string" ? sidecar.prompt.slice(0, 2000) : "";
    if (artistNamedIn(prompt)) {
      refuse("the prompt names an artist");
      continue;
    }
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const existing = library.tracks();
    if (existing.some((t) => t.sha256 === sha256)) {
      result.skipped.push(name);
      continue;
    }
    if (existing.some((t) => t.id === parsed.id)) {
      refuse(`${parsed.id} is already in the library with another file`);
      continue;
    }
    let lufs: number;
    try {
      lufs = await measure(source);
    } catch (err) {
      refuse(`loudness not measured (${(err as Error).message})`);
      continue;
    }
    // A name the track carries from elsewhere (#501) is kept when it passes the checks here; else Claude names it.
    const carried = typeof sidecar.name === "string" ? sidecar.name.trim() : "";
    const ownName = carried && !trackNameProblem(carried, existing.flatMap((t) => (t.name === undefined ? [] : [t.name]))) ? carried : undefined;

    const generated = new Date(fs.statSync(source).mtimeMs).toISOString().slice(0, 10);
    const bpm = typeof sidecar.bpm === "number" && sidecar.bpm >= 20 && sidecar.bpm <= 300 ? sidecar.bpm : null;
    const seed = Number.isInteger(sidecar.seed) ? (sidecar.seed as number) : undefined;
    const track: LibraryTrack = {
      id: parsed.id,
      genre: parsed.genre,
      vibe: parsed.vibe,
      sizeBytes: bytes.length,
      durationSeconds: Math.round(info.durationSeconds * 1000) / 1000,
      bpm,
      key: text(sidecar.key, 40, "") || null,
      loudnessLufs: Math.round(lufs * 10) / 10,
      gainDb: gainFor(lufs),
      sha256,
      ...(ownName !== undefined && { name: ownName }),
      status: "pending",
      rating: null,
      importedAt: new Date(now()).toISOString(),
      provenance: {
        tool: text(sidecar.tool, 60, "ACE-Step"),
        version: text(sidecar.version, 40, "unknown"),
        modelLicense: text(sidecar.modelLicense, 60, "unknown"),
        generatedAt: text(sidecar.generatedAt, 40, generated),
        prompt,
        ...(seed !== undefined && { seed }),
      },
    };
    const dest = path.join(library.dir, `${sha256}.mp3`);
    fs.mkdirSync(library.dir, { recursive: true });
    const created = !fs.existsSync(dest);
    if (created) {
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.copyFileSync(source, tmp);
      fs.renameSync(tmp, dest);
    }
    // The master copy first (#596): uploaded unless the container holds that name already, then the row.
    if (options.blobs) {
      try {
        if (!(await options.blobs.exists(LIBRARY_CONTAINER, `${sha256}.mp3`))) await options.blobs.upload(LIBRARY_CONTAINER, `${sha256}.mp3`, dest);
      } catch {
        if (created) fs.rmSync(dest, { force: true });
        refuse("the storage could not take the file; import it again");
        continue;
      }
    }
    if (await library.add(track)) result.added.push(name);
    else result.skipped.push(name);
  }
  return result;
}

// Where the library lives: FM_DATA_DIR/library, shared by every station on the machine (#599, controller/paths.ts), or
// data/dev/library in development.
export function libraryDir(env: Record<string, string | undefined>, root = path.join(import.meta.dirname, "..")): string {
  return sharedLibraryDir(env, path.join(root, "data", "dev"));
}

// The controller's library: the station's view loaded from the database, its approved local files checked, then its
// reload and its sync on their timers (the downloads in the background: until a file is here and checked, its track
// does not play). A database that cannot be read leaves the radio on composed music, logged with the reason.
export async function openLibrary(o: { dir: string; db: Db; station: string; blobs?: BlobStore | null; background?: boolean; log?: (line: string) => void }): Promise<Library | undefined> {
  const log = o.log ?? console.log;
  try {
    const sync = new LibrarySync({ dir: o.dir, blobs: o.blobs ?? null, log });
    const library = await Library.open({ dir: o.dir, db: o.db, station: o.station, sync, background: o.background, log });
    // The local files of what the station approved are checked before the radio starts, so its first block can play
    // them; what is missing is brought by the sync, in the background, from the storage.
    if (o.background !== false) for (const t of library.tracks()) if (t.status === "approved") await sync.verify(t);
    library.start();
    return library;
  } catch (err) {
    log(JSON.stringify({ library: "refused", reason: (err as Error).message }));
    return undefined;
  }
}
