// Moving the radio to another host (#504): one archive of the data volume (FM_DATA_DIR), and its restore into an empty
// folder. The archive is a gzipped POSIX tar (`tar tzf` lists it), written and read here so no dependency is added.
// Its first entry is MANIFEST.json (format version, time, and each file's size and sha256). The records (#594, in
// PostgreSQL, not on the volume) go in as database/<table>.jsonl, one JSON line per row of the running station, ordered
// by key, and are imported into an empty database; an old archive's diluxone.db (SQLite) is skipped with a note.
// The import refuses a folder that is not empty, any entry outside the target (absolute, `..`, a link or a device) and
// any file whose bytes differ from the manifest; it writes files at 600 and folders at 700, then checks the result
// as the controller's start does.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { PROBE_PREFIX, checkDataDir } from "./data-dir.ts";
import type { Db } from "./store/db.ts";
import { dumpStation, loadStation } from "./store/dump.ts";
import { STATION_TABLES } from "./store/migrations.ts";

export const ARCHIVE_VERSION = 1;
export const MANIFEST = "MANIFEST.json";
// The old SQLite records file: never archived from a volume, skipped in an old archive (npm run data:migrate-sqlite).
export const DATABASE = "diluxone.db";
// The records' tables in an archive: database/<table>.jsonl.
export const DATABASE_DIR = "database";
export type ArchiveDb = { db: Db; station: string };

export type ManifestFile = { size: number; sha256: string };
export type ArchiveManifest = { version: number; createdAt: string; files: Record<string, ManifestFile> };
export type TarEntry = { name: string; type: "file" | "dir"; data?: Buffer; file?: string; size?: number };

const BLOCK = 512;
const SMALL = 1 << 20; // files under 1 MB are read once and kept, so a settings write during the export changes nothing

// ---- the tar format (POSIX ustar) ----

function splitName(name: string): { name: string; prefix: string } {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: "" };
  for (let i = name.length - 1; i > 0; i--) {
    if (name[i] !== "/") continue;
    const prefix = name.slice(0, i);
    const rest = name.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) return { name: rest, prefix };
  }
  throw new Error(`${name}: the path is too long for the archive`);
}

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function header(name: string, type: "file" | "dir", size: number, mtime: number): Buffer {
  const h = Buffer.alloc(BLOCK);
  const parts = splitName(type === "dir" ? `${name}/` : name);
  h.write(parts.name, 0, 100, "utf8");
  h.write(octal(type === "dir" ? 0o700 : 0o600, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii");
  h.write(octal(0, 8), 116, "ascii");
  h.write(octal(type === "dir" ? 0 : size, 12), 124, "ascii");
  h.write(octal(Math.floor(mtime / 1000), 12), 136, "ascii");
  h.write("        ", 148, "ascii");
  h.write(type === "dir" ? "5" : "0", 156, "ascii");
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  h.write(parts.prefix, 345, 155, "utf8");
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(octal(sum, 7) + " ", 148, "ascii");
  return h;
}

const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

// Writes the entries to `archive` (a temp file renamed at the end, so a failure leaves no archive). An entry's bytes
// come from `data` or are streamed from `file`; `onFile` sees each chunk streamed (the export hashes them).
export async function writeTar(archive: string, entries: TarEntry[] | { name: string; data: Buffer }[], onChunk?: (name: string, chunk: Buffer) => void): Promise<void> {
  const tmp = `${archive}.partial-${crypto.randomBytes(4).toString("hex")}`;
  const now = Date.now();
  async function* blocks() {
    for (const raw of entries) {
      const entry = { type: "file", ...raw } as TarEntry;
      if (entry.type === "dir") {
        yield header(entry.name, "dir", 0, now);
        continue;
      }
      if (entry.data) {
        yield header(entry.name, "file", entry.data.length, now);
        yield entry.data;
        yield padding(entry.data.length);
        continue;
      }
      const size = entry.size!;
      yield header(entry.name, "file", size, now);
      let seen = 0;
      for await (const chunk of fs.createReadStream(entry.file!)) {
        const buf = chunk as Buffer;
        seen += buf.length;
        if (seen > size) throw new Error(`${entry.name}: changed during the export, run it again`);
        onChunk?.(entry.name, buf);
        yield buf;
      }
      if (seen !== size) throw new Error(`${entry.name}: changed during the export, run it again`);
      yield padding(size);
    }
    yield Buffer.alloc(BLOCK * 2);
  }
  try {
    await pipeline(Readable.from(blocks()), zlib.createGzip(), fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }));
    fs.renameSync(tmp, archive);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

type RawEntry = { name: string; typeflag: string; size: number };

// Reads the archive entry by entry; `onEntry` gets each header and an async iterator over its bytes.
async function walkTar(archive: string, onEntry: (entry: RawEntry, body: AsyncGenerator<Buffer>) => Promise<void>): Promise<void> {
  const file = fs.createReadStream(archive);
  const source = file.pipe(zlib.createGunzip());
  // a read error (a file removed or unreadable) ends the walk with its reason instead of an uncaught stream error
  file.on("error", (err) => source.destroy(err));
  const iterator = source[Symbol.asyncIterator]();
  let pending: Buffer[] = [];
  let have = 0;
  let done = false;
  async function fill(n: number): Promise<boolean> {
    while (have < n && !done) {
      const next = await iterator.next();
      if (next.done) done = true;
      else {
        pending.push(next.value as Buffer);
        have += (next.value as Buffer).length;
      }
    }
    return have >= n;
  }
  function take(n: number): Buffer {
    const all = pending.length === 1 ? pending[0] : Buffer.concat(pending);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    pending = rest.length ? [rest] : [];
    have = rest.length;
    return out;
  }
  try {
    for (;;) {
      if (!(await fill(BLOCK))) throw new Error("refused: the archive ends early");
      const h = take(BLOCK);
      if (h.every((b) => b === 0)) return;
      const field = (start: number, len: number) => {
        const raw = h.subarray(start, start + len);
        const end = raw.indexOf(0);
        return raw.subarray(0, end < 0 ? len : end).toString("utf8");
      };
      let sum = 0;
      for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
      if (parseInt(field(148, 8).trim(), 8) !== sum) throw new Error("refused: an entry's header is damaged");
      const prefix = field(345, 155);
      const name = (prefix ? `${prefix}/` : "") + field(0, 100);
      const size = parseInt(field(124, 12).trim() || "0", 8);
      if (!Number.isFinite(size) || size < 0) throw new Error("refused: an entry's size is damaged");
      const typeflag = field(156, 1) || "0";
      let left = size;
      async function* body() {
        while (left > 0) {
          if (!(await fill(1))) throw new Error("refused: the archive ends early");
          const n = Math.min(left, have, SMALL);
          left -= n;
          yield take(n);
        }
      }
      const it = body();
      await onEntry({ name, typeflag, size }, it);
      for await (const _ of it) {
        // drain what the handler did not read
      }
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;
      if (pad) {
        if (!(await fill(pad))) throw new Error("refused: the archive ends early");
        take(pad);
      }
    }
  } finally {
    source.destroy();
    file.destroy();
  }
}

// Every entry with its bytes (for small archives and tests).
export async function readArchive(archive: string): Promise<{ name: string; type: string; data?: Buffer }[]> {
  const out: { name: string; type: string; data?: Buffer }[] = [];
  await walkTar(archive, async (entry, body) => {
    const chunks: Buffer[] = [];
    for await (const c of body) chunks.push(c);
    const type = entry.typeflag === "5" ? "dir" : entry.typeflag === "0" ? "file" : entry.typeflag;
    out.push({ name: entry.name.replace(/\/$/, ""), type, ...(type === "file" && { data: Buffer.concat(chunks) }) });
  });
  return out;
}

// ---- export ----

// What never goes in the archive: an old SQLite records file and its journals, the records' own entries (written from the
// database instead), the start-up
// probe's files, the watchdog's trigger files left from before FM_RUN_DIR, the transient files of a write in progress
// (`*.tmp`, `*.lock`: a restored lock would hold the library's writes), secret files, the dev site's token folder and
// the filesystem's own `lost+found` at the volume's root.
export function skipped(rel: string): boolean {
  const base = path.posix.basename(rel);
  const top = rel.split("/")[0];
  if (rel === LOST_FOUND) return true;
  if (/\.(tmp|lock)$/.test(base)) return true;
  if (rel === DATABASE || /^diluxone\.db-(wal|shm|journal)$/.test(rel)) return true;
  if (top === DATABASE_DIR) return true;
  if (base.startsWith(PROBE_PREFIX)) return true;
  if (/-restart$/.test(base)) return true;
  if (base === "secrets.env" || base.startsWith(".env") || /\.(pem|key)$/i.test(base) || base === ".credentials.json") return true;
  if (top === "site") return true;
  return false;
}

function walk(dir: string, rel = ""): { dirs: string[]; files: string[] } {
  const out = { dirs: [] as string[], files: [] as string[] };
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (skipped(r)) continue;
    if (entry.isDirectory()) {
      out.dirs.push(r);
      const inner = walk(dir, r);
      out.dirs.push(...inner.dirs);
      out.files.push(...inner.files);
    } else if (entry.isFile()) out.files.push(r);
    // links, sockets and devices are not data: never followed, never archived
  }
  return out;
}

// The values of the secrets set in the environment: the known names, and any whose name ends in _KEY, _TOKEN or
// _SECRET. Short values (under 8 characters) are not secrets worth matching and would match anything.
const SECRET_NAMES = ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "FM_SITE_TOKEN", "FM_PUBLIC_FEED_TOKEN", "FM_REPO_TOKEN", "FM_DATABASE_URL"];
export function secretValues(env: Record<string, string | undefined>): Buffer[] {
  const values = new Set<string>();
  // The database URL's password on its own, too: a row or a file could hold it without the rest of the URL.
  try {
    const password = env.FM_DATABASE_URL ? decodeURIComponent(new URL(env.FM_DATABASE_URL).password) : "";
    if (password.length >= 8) values.add(password);
  } catch {
    // not a URL: the whole value is matched below
  }
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.trim().length < 8) continue;
    if (SECRET_NAMES.includes(name) || /_(KEY|TOKEN|SECRET)$/.test(name) || /^YT_.*(KEY|TOKEN|SECRET)/.test(name)) values.add(value.trim());
  }
  return [...values].map((v) => Buffer.from(v));
}

function hashFile(file: string, secrets: Buffer[], name: string): ManifestFile {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const longest = Math.max(0, ...secrets.map((s) => s.length));
  let size = 0;
  let tail = Buffer.alloc(0);
  try {
    const buf = Buffer.alloc(SMALL);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const chunk = buf.subarray(0, n);
      hash.update(chunk);
      size += n;
      if (secrets.length) {
        const window = Buffer.concat([tail, chunk]);
        if (secrets.some((s) => window.includes(s))) throw new SecretError(name);
        tail = window.subarray(Math.max(0, window.length - longest + 1));
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return { size, sha256: hash.digest("hex") };
}

export class SecretError extends Error {
  constructor(name: string) {
    super(`${name}: holds the value of a secret set in the environment; the archive was not written`);
  }
}

// Writes one archive of the data volume `dir` to `archive`. Refuses an archive that exists or sits inside the volume.
// `records`: the database and the station whose rows go in as database/<table>.jsonl (none: the folder only).
export async function exportData(dir: string, archive: string, env: Record<string, string | undefined>, records?: ArchiveDb): Promise<{ files: number; bytes: number; rows?: Record<string, number> }> {
  const volume = path.resolve(dir);
  const out = path.resolve(archive);
  if (!fs.existsSync(volume) || !fs.statSync(volume).isDirectory()) throw new Error(`${volume}: not a data folder`);
  if (out === volume || out.startsWith(volume + path.sep)) throw new Error("the archive must be written outside the data folder");
  if (fs.existsSync(out)) throw new Error(`${out}: exists already, never overwritten`);
  const secrets = secretValues(env);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "fm-export-"));
  try {
    const { dirs, files } = walk(volume);
    const sources: { name: string; file: string; data?: Buffer }[] = [];
    // The records: the station's rows of every table, as JSON lines, read in one transaction (one consistent view).
    let rows: Record<string, number> | undefined;
    if (records) {
      rows = {};
      const dump = await records.db.tx(async (t) => {
        await t.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
        return dumpStation(t, records.station);
      });
      if (dirs.includes(DATABASE_DIR)) throw new Error(`${DATABASE_DIR}: a folder of that name in the data folder would clash with the records`);
      dirs.push(DATABASE_DIR);
      for (const table of STATION_TABLES) {
        const file = path.join(staging, `${table}.jsonl`);
        fs.writeFileSync(file, dump[table].map((r) => JSON.stringify(r) + "\n").join(""), { mode: 0o600 });
        sources.push({ name: `${DATABASE_DIR}/${table}.jsonl`, file });
        rows[table] = dump[table].length;
      }
    }
    for (const rel of files) sources.push({ name: rel, file: path.join(volume, rel) });
    sources.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const manifest: ArchiveManifest = { version: ARCHIVE_VERSION, createdAt: new Date().toISOString(), files: {} };
    for (const s of sources) {
      const size = fs.statSync(s.file).size;
      if (size < SMALL) {
        s.data = fs.readFileSync(s.file);
        if (secrets.some((v) => s.data!.includes(v))) throw new SecretError(s.name);
        manifest.files[s.name] = { size: s.data.length, sha256: crypto.createHash("sha256").update(s.data).digest("hex") };
      } else manifest.files[s.name] = hashFile(s.file, secrets, s.name);
    }
    const entries: TarEntry[] = [{ name: MANIFEST, type: "file", data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") }];
    for (const d of dirs) entries.push({ name: d, type: "dir" });
    for (const s of sources) entries.push(s.data ? { name: s.name, type: "file", data: s.data } : { name: s.name, type: "file", file: s.file, size: manifest.files[s.name].size });
    // A big file is streamed again: it must be the same bytes the manifest describes.
    const hashes = new Map<string, crypto.Hash>();
    await writeTar(out, entries, (name, chunk) => {
      if (!hashes.has(name)) hashes.set(name, crypto.createHash("sha256"));
      hashes.get(name)!.update(chunk);
    });
    for (const [name, hash] of hashes) {
      if (hash.digest("hex") !== manifest.files[name].sha256) {
        fs.rmSync(out, { force: true });
        throw new Error(`${name}: changed during the export, run it again`);
      }
    }
    return { files: sources.length, bytes: sources.reduce((n, s) => n + manifest.files[s.name].size, 0), ...(rows && { rows }) };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

// ---- import ----

function safeName(name: string): string {
  const clean = name.replace(/\/$/, "");
  if (!clean || clean.startsWith("/") || clean.includes("\\") || clean.includes("\0")) throw new Error(`refused: ${JSON.stringify(name)} is not a relative path`);
  const parts = clean.split("/");
  if (parts.some((p) => p === ".." || p === "." || p === "")) throw new Error(`refused: ${JSON.stringify(name)} leaves the target`);
  return clean;
}

// A freshly formatted volume (ext4 and the like) holds this folder at its root: it belongs to the filesystem, is never
// archived and does not make the target "not empty".
const LOST_FOUND = "lost+found";

// Restores `archive` into `target`, which must be empty (but for `lost+found`) or missing (then it is created), and its
// records into `records`' database, which must hold no rows (they are checked before anything is written). Throws
// with the reason. An old archive's diluxone.db is not restored: `notes` says how to move it.
export async function importData(archive: string, target: string, records?: ArchiveDb): Promise<{ files: number; rows?: Record<string, number>; notes: string[] }> {
  const root = path.resolve(target);
  const source = path.resolve(archive);
  if (!fs.existsSync(source)) throw new Error(`${source}: no such archive`);
  if (!fs.statSync(source).isFile()) throw new Error(`${source}: not an archive file`);
  if (fs.existsSync(root)) {
    if (!fs.statSync(root).isDirectory()) throw new Error(`${root}: not a folder`);
    if (fs.readdirSync(root).some((name) => name !== LOST_FOUND)) throw new Error(`${root}: not empty, the import writes only into an empty folder`);
  } else fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(root, 0o700);
  } catch {
    // a mount point the importing user does not own keeps its mode; what it writes inside is 600 and 700
  }
  if (records) {
    const { nonEmptyTables } = await import("./sqlite-import.ts");
    const full = await nonEmptyTables(records.db);
    if (full.length) throw new Error(`the target database is not empty (${full.join(", ")}): nothing was imported`);
  }
  let manifest: ArchiveManifest | null = null;
  const written = new Set<string>();
  const tables: Record<string, Record<string, unknown>[]> = {};
  const notes: string[] = [];
  await walkTar(archive, async (entry, body) => {
    if (!manifest) {
      if (entry.name !== MANIFEST || entry.typeflag !== "0") throw new Error("refused: the archive does not start with its manifest");
      const chunks: Buffer[] = [];
      for await (const c of body) chunks.push(c);
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (parsed?.version !== ARCHIVE_VERSION || typeof parsed.files !== "object" || !parsed.files) throw new Error("refused: unknown archive format");
      manifest = parsed;
      return;
    }
    const name = safeName(entry.name);
    const dest = path.join(root, name);
    if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`refused: ${JSON.stringify(entry.name)} leaves the target`);
    if (entry.typeflag === "5") {
      fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
      fs.chmodSync(dest, 0o700);
      return;
    }
    if (entry.typeflag !== "0") throw new Error(`refused: ${JSON.stringify(entry.name)} is a link or a device`);
    const expected = (manifest as ArchiveManifest).files[name];
    if (!expected) throw new Error(`refused: ${name} is not in the manifest`);
    if (written.has(name)) throw new Error(`refused: ${name} appears twice`);
    // The records' tables go into the database, never onto the volume; an old SQLite file is left out.
    const table = name.startsWith(`${DATABASE_DIR}/`) ? name.slice(DATABASE_DIR.length + 1).replace(/\.jsonl$/, "") : null;
    if (table !== null || name === DATABASE) {
      const hash = crypto.createHash("sha256");
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        hash.update(chunk);
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      if (data.length !== expected.size || hash.digest("hex") !== expected.sha256) throw new Error(`refused: ${name} does not match the manifest's sha256`);
      written.add(name);
      if (name === DATABASE) {
        notes.push(`${DATABASE}: an old SQLite records file, not restored; copy it with npm run data:migrate-sqlite`);
        return;
      }
      if (!(STATION_TABLES as readonly string[]).includes(table!)) throw new Error(`refused: ${name} is not a table of the records`);
      tables[table!] = data.toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      return;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    const hash = crypto.createHash("sha256");
    const fd = fs.openSync(dest, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of body) {
        hash.update(chunk);
        size += chunk.length;
        fs.writeSync(fd, chunk);
      }
    } finally {
      fs.closeSync(fd);
    }
    if (size !== expected.size || hash.digest("hex") !== expected.sha256) throw new Error(`refused: ${name} does not match the manifest's sha256; remove ${root} and import again`);
    written.add(name);
  });
  if (!manifest) throw new Error("refused: the archive is empty");
  const missing = Object.keys((manifest as ArchiveManifest).files).filter((n) => !written.has(n));
  if (missing.length) throw new Error(`refused: ${missing.length} file(s) of the manifest are missing from the archive`);
  if (fs.existsSync(path.join(root, DATABASE_DIR)) && !fs.readdirSync(path.join(root, DATABASE_DIR)).length) fs.rmdirSync(path.join(root, DATABASE_DIR));
  let rows: Record<string, number> | undefined;
  if (Object.keys(tables).length) {
    if (!records) throw new Error("refused: the archive holds the records, and no database was given to import them into");
    rows = await loadStation(records.db, records.station, tables);
  }
  const check = checkDataDir(root);
  if (!check.ok) throw new Error(`${root}: restored, but the folder fails the start-up check: ${check.reason}`);
  return { files: written.size, ...(rows && { rows }), notes };
}
