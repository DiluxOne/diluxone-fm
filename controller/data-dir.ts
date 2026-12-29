// The start-up check of the data volume (#504): FM_DATA_DIR must exist and be a writable folder where a file can be
// created, written, synced to disk, read back and renamed (the settings and the library write that way). The probe
// works on its own temp files and always removes them. The records are not on the volume (#594): checkDatabase checks
// their database.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir, dataDirIsExplicit, stationDataDir } from "./paths.ts";
import { Storage } from "./storage.ts";
import type { Db } from "./store/db.ts";
import { describeTarget, openDatabase, stationId, type ConnectOptions } from "./store/connect.ts";

export type DataDirCheck = { ok: true } | { ok: false; reason: string };

// `write` replaces the probe's write (created exclusively, written and synced), so a test can make it fail.
export type CheckOptions = { write?: (file: string, data: Buffer) => void };

// The probe's own files start with this, so the export skips them and nothing mistakes them for data.
export const PROBE_PREFIX = ".fm-probe-";

function writeSynced(file: string, data: Buffer): void {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function checkDataDir(dir: string, options: CheckOptions = {}): DataDirCheck {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dir);
  } catch {
    return { ok: false, reason: "missing" };
  }
  if (!stat.isDirectory()) return { ok: false, reason: "not_a_directory" };
  try {
    fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    return { ok: false, reason: "not_writable" };
  }
  const base = path.join(dir, `${PROBE_PREFIX}${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
  const [file, moved] = [`${base}.tmp`, `${base}.done`];
  const data = crypto.randomBytes(64);
  try {
    (options.write ?? writeSynced)(file, data);
    fs.renameSync(file, moved);
    if (!fs.readFileSync(moved).equals(data)) return { ok: false, reason: "probe_failed: data_mismatch" };
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    return { ok: false, reason: `probe_failed: ${typeof code === "string" && code ? code : "error"}` };
  } finally {
    for (const f of [file, moved]) fs.rmSync(f, { force: true });
  }
}

// The entry points' data folder, checked before anything opens the settings, the store or the library. The repo-local
// default (FM_DATA_DIR unset: data/ or data/dev/ in a checkout) is created first, so a fresh checkout still starts; a
// folder the environment names is never created, only checked. A refusal is one log line with the folder and the
// reason, never a secret.
// The folder is the station's own (#599, stationDataDir): the volume itself for mar-de-ajo, FM_DATA_DIR/stations/<id>/
// for another, so the write probe runs where the station writes. An FM_STATION_ID that is not an id is refused here.
export function startDataDir(env: Record<string, string | undefined>, fallback: string, options: CheckOptions = {}): { dir: string; check: DataDirCheck; line?: string } {
  let dir: string;
  try {
    dir = stationDataDir(env, fallback);
  } catch (err) {
    const where = dataDir(env, fallback);
    const check: DataDirCheck = { ok: false, reason: (err as Error).message };
    return { dir: where, check, line: JSON.stringify({ dataDir: "refused", path: where, reason: (err as Error).message }) };
  }
  if (!dataDirIsExplicit(env)) fs.mkdirSync(dir, { recursive: true });
  const check = checkDataDir(dir, options);
  return check.ok ? { dir, check } : { dir, check, line: JSON.stringify({ dataDir: "refused", path: dir, reason: check.reason }) };
}

// ---- the records' database (#594) ----

export type DatabaseCheck = { ok: true; storage: Storage } | { ok: false; reason: string };
type DbOptions = { open?: (env: Record<string, string | undefined>) => Db } & ConnectOptions;

// Connects to the records' database, runs SELECT 1 and applies the migrations, with the station on record. A refusal
// says "database unreachable at <host>: <code>", the host only: never the URL, the user, the password or a token.
export async function checkDatabase(env: Record<string, string | undefined>, options: DbOptions = {}): Promise<DatabaseCheck> {
  const where = describeTarget(env);
  let db: Db | undefined;
  try {
    stationId(env);
    db = options.open ? options.open(env) : openDatabase(env, options);
    await db.query("SELECT 1");
  } catch (err) {
    await db?.close().catch(() => {});
    return { ok: false, reason: `database unreachable at ${where}: ${errorCode(err)}` };
  }
  try {
    return { ok: true, storage: await Storage.connect(env, { open: () => db! }) };
  } catch (err) {
    return { ok: false, reason: `database at ${where} could not be migrated: ${errorCode(err)}` };
  }
}

// A driver's error code (ECONNREFUSED, 28P01, ENOTFOUND, …) or the error's kind: never its message, which may hold
// the connection string.
function errorCode(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown };
  if (typeof e?.code === "string" && /^[A-Z0-9_]{1,40}$/i.test(e.code)) return e.code;
  if (err instanceof RangeError || (err instanceof Error && /^no database|^FM_DATABASE_URL/.test(err.message))) return (err as Error).message.slice(0, 120);
  return typeof e?.name === "string" ? e.name : "error";
}

// The entry points' records: one log line with the reason when the database is refused.
export async function startDatabase(env: Record<string, string | undefined>, options: DbOptions = {}): Promise<{ storage?: Storage; line?: string }> {
  const check = await checkDatabase(env, options);
  return check.ok ? { storage: check.storage } : { line: JSON.stringify({ database: "refused", reason: check.reason }) };
}
