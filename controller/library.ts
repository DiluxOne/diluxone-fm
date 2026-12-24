// The library (#485): recorded instrumental tracks generated offline (ACE-Step on Dilo's PC), kept outside the
// repository in FM_DATA_DIR/library/ (data/dev/library/ in development), one folder per <genre>-<vibe> bucket, and
// described by library.json (schema/library.schema.json). The controller refuses a manifest that fails its schema.
// Writes are atomic (a temp file and a rename) and locked (library.json.lock): each one re-reads the file under the
// lock and applies its change to what it finds, so the import CLI and the controller never lose each other's entries.
// Only approved tracks ever go on air; a discarded file stays on disk and can be approved later. Nothing here deletes.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/library.schema.json" with { type: "json" };
import autopilot from "../scene/autopilot.js";
import genres from "../scene/genres.js";
import { artistNamedIn, namesSong } from "./artists.ts";
import { dataDir } from "./paths.ts";
import { screenTextProblem } from "./validation.ts";

export type LibraryVibe = "tranqui" | "arriba" | "de noche";
export type LibraryStatus = "pending" | "approved" | "discarded";
export type LibraryTrack = {
  id: string; // <genre>-<vibe>-NN, the vibe slugged ("de-noche")
  name?: string; // the track's own title (#501), unique in the library; set once, never regenerated
  genre: string; // a catalog value: "cumbia", or "cumbia/villera" for a style
  vibe: LibraryVibe;
  file: string; // <bucket>/<id>.mp3, inside the library folder
  durationSeconds: number;
  bpm: number | null;
  key: string | null;
  loudnessLufs: number; // integrated loudness measured on import (ffmpeg ebur128)
  gainDb: number; // −16 − loudnessLufs, applied at playback: the file stays as handed in
  sha256: string; // the file's identity
  status: LibraryStatus;
  rating: number | null; // 1 to 5
  importedAt: string;
  provenance: { tool: string; version: string; modelLicense: string; generatedAt: string; prompt: string; seed?: number | null };
};
export type LibraryManifest = { version: 1; tracks: LibraryTrack[] };
export type BucketSummary = { approved: number; pending: number; discarded: number };

export const VIBES: readonly LibraryVibe[] = ["tranqui", "arriba", "de noche"];
export const STATUSES: readonly LibraryStatus[] = ["pending", "approved", "discarded"];
// The on-air loudness every track is brought to, matched to the composed music.
export const TARGET_LUFS = -16;
const GAIN_MAX_DB = 20;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 10_000;

const ajv = new Ajv2020({ allErrors: false });
const checkManifest = ajv.compile(schema);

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

// The first bad or repeated name in a manifest, or null.
function namesProblem(manifest: LibraryManifest): string | null {
  const seen = new Set<string>();
  for (const t of manifest.tracks) {
    if (t.name === undefined) continue;
    const problem = trackNameProblem(t.name, []);
    if (problem) return `the name of ${t.id}: ${problem}`;
    const folded = foldTrackName(t.name);
    if (seen.has(folded)) return `the name of ${t.id}: another track already has that name`;
    seen.add(folded);
  }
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

// ---- the manifest ------------------------------------------------------------------------------------------

export type LibraryOptions = { dir: string; log?: (line: string) => void };

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export class Library {
  readonly dir: string;
  readonly file: string;
  #tracks: LibraryTrack[] = [];
  #seen = "";
  #error: string | null = null;
  #log: (line: string) => void;

  // Throws when the manifest is there and fails its schema: the controller refuses it.
  constructor(options: LibraryOptions) {
    this.dir = path.resolve(options.dir);
    this.file = path.join(this.dir, "library.json");
    this.#log = options.log || (() => {});
    const loaded = this.#read();
    this.#tracks = loaded.tracks;
    this.#seen = this.#stamp();
  }

  // The manifest as it is on disk; throws with the reason when it fails.
  #read(): LibraryManifest {
    if (!fs.existsSync(this.file)) return { version: 1, tracks: [] };
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      throw new Error("library.json: not valid JSON");
    }
    if (!checkManifest(data)) {
      const e = checkManifest.errors?.[0];
      throw new Error(`library.json: ${e?.instancePath || "/"} ${e?.message || "invalid"}`);
    }
    const manifest = data as LibraryManifest;
    const ids = new Set<string>();
    for (const t of manifest.tracks) {
      if (ids.has(t.id)) throw new Error(`library.json: the id ${t.id} appears twice`);
      ids.add(t.id);
    }
    const names = namesProblem(manifest);
    if (names) throw new Error(`library.json: ${names}`);
    return manifest;
  }

  #stamp(): string {
    try {
      const s = fs.statSync(this.file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "none";
    }
  }

  // Picks up a change the import made meanwhile. A manifest that turns bad is refused: no track until it is fixed.
  #refresh(): void {
    const stamp = this.#stamp();
    if (stamp === this.#seen) return;
    this.#seen = stamp;
    try {
      this.#tracks = this.#read().tracks;
      this.#error = null;
    } catch (err) {
      this.#tracks = [];
      this.#error = (err as Error).message;
      this.#log(JSON.stringify({ library: "refused", reason: this.#error }));
    }
  }

  // Why the manifest on disk was refused, or null.
  error(): string | null {
    this.#refresh();
    return this.#error;
  }

  tracks(): LibraryTrack[] {
    this.#refresh();
    return this.#tracks.map((t) => structuredClone(t));
  }

  get(id: string): LibraryTrack | null {
    this.#refresh();
    const t = this.#tracks.find((x) => x.id === id);
    return t ? structuredClone(t) : null;
  }

  // Under the lock: the file re-read, the change applied to it, checked, and written atomically.
  update<T>(change: (manifest: LibraryManifest) => T): T {
    fs.mkdirSync(this.dir, { recursive: true });
    const lock = `${this.file}.lock`;
    const until = Date.now() + LOCK_WAIT_MS;
    let fd: number | null = null;
    while (fd === null) {
      try {
        fd = fs.openSync(lock, "wx");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmSync(lock, { force: true }); // a lock its writer left behind
        } catch {}
        if (Date.now() > until) throw new Error("library.json: locked by another writer");
        sleep(20);
      }
    }
    try {
      const manifest = this.#read();
      const result = change(manifest);
      if (!checkManifest(manifest)) {
        const e = checkManifest.errors?.[0];
        throw new RangeError(`library.json: ${e?.instancePath || "/"} ${e?.message || "invalid"}`);
      }
      const names = namesProblem(manifest);
      if (names) throw new RangeError(`library.json: ${names}`);
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(tmp, this.file);
      this.#tracks = manifest.tracks;
      this.#seen = this.#stamp();
      this.#error = null;
      return result;
    } finally {
      fs.closeSync(fd);
      fs.rmSync(lock, { force: true });
    }
  }

  // Curation (Administración > Sala de escucha): the track after the change and what it was, or null for an unknown id.
  #set(id: unknown, apply: (t: LibraryTrack) => void): LibraryTrack | null {
    if (typeof id !== "string" || !ID.test(id)) return null;
    return this.update((m) => {
      const t = m.tracks.find((x) => x.id === id);
      if (!t) return null;
      apply(t);
      return structuredClone(t);
    });
  }
  setStatus(id: unknown, status: LibraryStatus): { track: LibraryTrack; old: LibraryStatus } | null {
    let old: LibraryStatus = status;
    const track = this.#set(id, (t) => {
      old = t.status;
      t.status = status;
    });
    return track && { track, old };
  }
  // Many tracks at once (#493), all or nothing: every id is checked (a track id, no repeat, no more ids than the
  // library holds, each one in the manifest) under the lock before anything changes; one bad id throws a RangeError
  // and nothing is written. What it gives: each track whose status really changed, with what it was.
  setStatusMany(ids: unknown, status: LibraryStatus): { track: LibraryTrack; old: LibraryStatus }[] {
    if (!(STATUSES as readonly string[]).includes(status)) throw new RangeError("status: pending, approved or discarded");
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string" || id.length > 80 || !ID.test(id))) throw new RangeError("ids: a non-empty list of track ids");
    if (new Set(ids).size !== ids.length) throw new RangeError("ids: an id appears twice");
    return this.update((m) => {
      if (ids.length > m.tracks.length) throw new RangeError("ids: more than the library holds");
      const byId = new Map(m.tracks.map((t) => [t.id, t]));
      const unknown = ids.find((id) => !byId.has(id));
      if (unknown !== undefined) throw new RangeError(`ids: no track ${unknown}`);
      const changed: { track: LibraryTrack; old: LibraryStatus }[] = [];
      for (const id of ids as string[]) {
        const t = byId.get(id) as LibraryTrack;
        if (t.status === status) continue;
        const old = t.status;
        t.status = status;
        changed.push({ track: structuredClone(t), old });
      }
      return changed;
    });
  }
  approve(id: unknown) {
    return this.setStatus(id, "approved");
  }
  discard(id: unknown) {
    return this.setStatus(id, "discarded");
  }
  // 1 to 5, or null to clear it; anything else throws a RangeError and changes nothing.
  rate(id: unknown, rating: unknown): { track: LibraryTrack; old: number | null } | null {
    if (rating !== null && !(Number.isInteger(rating) && (rating as number) >= 1 && (rating as number) <= 5)) throw new RangeError("rating: 1 to 5, or null");
    let old: number | null = null;
    const track = this.#set(id, (t) => {
      old = t.rating;
      t.rating = rating as number | null;
    });
    return track && { track, old };
  }

  // A track's own name (#501), trimmed: it passes trackNameProblem against every other track's, or a RangeError says
  // why and nothing changes. It can be changed, never cleared. Null for an unknown id.
  rename(id: unknown, name: unknown): { track: LibraryTrack; old: string | null } | null {
    if (typeof name !== "string") throw new RangeError("the name must be text");
    const wanted = name.trim();
    const own = trackNameProblem(wanted, []);
    if (own) throw new RangeError(own);
    if (typeof id !== "string" || !ID.test(id)) return null;
    return this.update((m) => {
      const t = m.tracks.find((x) => x.id === id);
      if (!t) return null;
      const problem = trackNameProblem(wanted, m.tracks.filter((x) => x.id !== id && x.name !== undefined).map((x) => x.name as string));
      if (problem) throw new RangeError(problem);
      const old = t.name ?? null;
      t.name = wanted;
      return { track: structuredClone(t), old };
    });
  }

  // Per bucket, how many tracks are approved, pending and discarded.
  summary(): Record<string, BucketSummary> {
    const out: Record<string, BucketSummary> = {};
    for (const t of this.tracks()) {
      const b = (out[bucketOf(t.genre, t.vibe)] ||= { approved: 0, pending: 0, discarded: 0 });
      b[t.status]++;
    }
    return out;
  }

  // The file a track's id names, only for an id in the manifest whose file stays inside the library folder.
  resolve(id: unknown): { track: LibraryTrack; file: string } | null {
    if (typeof id !== "string" || id.length > 80 || !ID.test(id)) return null;
    const track = this.get(id);
    if (!track) return null;
    const file = path.resolve(this.dir, track.file);
    if (!file.startsWith(this.dir + path.sep)) return null;
    // A link that leads out of the folder is not the library's.
    try {
      const real = fs.realpathSync(file);
      if (!real.startsWith(fs.realpathSync(this.dir) + path.sep)) return null;
    } catch {
      return null;
    }
    return { track, file };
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
export type ImportOptions = { measureLoudness?: (file: string) => Promise<number>; now?: () => number };

const text = (v: unknown, max: number, fallback: string) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : fallback);

// Copies every <genre>-<vibe>-NN.mp3 of a folder into the library as pending. The same file twice is a no-op; a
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
    const file = `${parsed.bucket}/${parsed.id}.mp3`;
    const generated = new Date(fs.statSync(source).mtimeMs).toISOString().slice(0, 10);
    const bpm = typeof sidecar.bpm === "number" && sidecar.bpm >= 20 && sidecar.bpm <= 300 ? sidecar.bpm : null;
    const seed = Number.isInteger(sidecar.seed) ? (sidecar.seed as number) : undefined;
    const track: LibraryTrack = {
      id: parsed.id,
      genre: parsed.genre,
      vibe: parsed.vibe,
      file,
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
    fs.mkdirSync(path.join(library.dir, parsed.bucket), { recursive: true });
    fs.copyFileSync(source, path.join(library.dir, file));
    library.update((m) => {
      if (m.tracks.some((t) => t.sha256 === sha256 || t.id === track.id)) return;
      // A name another writer took meanwhile is left for Claude, never a refused manifest.
      if (track.name !== undefined && m.tracks.some((t) => t.name !== undefined && foldTrackName(t.name) === foldTrackName(track.name as string))) delete track.name;
      m.tracks.push(track);
    });
    result.added.push(name);
  }
  return result;
}

// Where the library lives: FM_DATA_DIR/library, or data/dev/library in development.
export function libraryDir(env: Record<string, string | undefined>, root = path.join(import.meta.dirname, "..")): string {
  return path.join(dataDir(env, path.join(root, "data", "dev")), "library");
}

// The controller's library: a manifest that fails its schema is refused (logged with the reason), and the radio plays
// composed music as before.
export function openLibrary(dir: string, log: (line: string) => void = console.log): Library | undefined {
  try {
    return new Library({ dir, log });
  } catch (err) {
    log(JSON.stringify({ library: "refused", reason: (err as Error).message }));
    return undefined;
  }
}
