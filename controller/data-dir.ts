// The start-up check of the data volume (#504): FM_DATA_DIR must exist, be a writable folder, and let SQLite take
// its locks and write its WAL there. A network share whose locking is fake would corrupt the records later; the probe
// catches it on the first start. The probe works on its own temp database and always removes it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { dataDir, dataDirIsExplicit } from "./paths.ts";
import { Storage } from "./storage.ts";
import type { Db } from "./store/db.ts";
import { describeTarget, openDatabase, stationId, type ConnectOptions } from "./store/connect.ts";

export type DataDirCheck = { ok: true } | { ok: false; reason: string };

// What the probe needs of a connection (better-sqlite3's Database), so a test can inject one that fails.
export type ProbeDb = {
  pragma(source: string, options?: { simple?: boolean }): unknown;
  exec(sql: string): unknown;
  prepare(sql: string): { get(...params: unknown[]): unknown; run(...params: unknown[]): unknown };
  close(): unknown;
};

export type CheckOptions = { open?: (file: string) => ProbeDb };

// The probe's own files start with this, so the export skips them and nothing mistakes them for data.
export const PROBE_PREFIX = ".fm-probe-";

class ProbeError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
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
  const open = options.open ?? ((file: string) => new Database(file) as unknown as ProbeDb);
  const file = path.join(dir, `${PROBE_PREFIX}${process.pid}-${crypto.randomBytes(6).toString("hex")}.db`);
  let first: ProbeDb | undefined;
  let second: ProbeDb | undefined;
  try {
    first = open(file);
    if (String(first.pragma("journal_mode = WAL", { simple: true })).toLowerCase() !== "wal") throw new ProbeError("no_wal");
    first.exec("CREATE TABLE probe (n INTEGER)");
    first.exec("BEGIN IMMEDIATE");
    first.prepare("INSERT INTO probe (n) VALUES (?)").run(1);
    first.exec("COMMIT");
    second = open(file);
    second.pragma("busy_timeout = 0");
    const row = second.prepare("SELECT COUNT(*) AS n FROM probe").get() as { n?: number } | undefined;
    if (row?.n !== 1) throw new ProbeError("row_not_seen");
    // While the first connection holds the write lock, a second writer must be turned away.
    first.exec("BEGIN IMMEDIATE");
    let held = false;
    try {
      second.exec("BEGIN IMMEDIATE");
    } catch (err) {
      if ((err as { code?: string }).code !== "SQLITE_BUSY") throw err;
      held = true;
    }
    first.exec("ROLLBACK");
    if (!held) throw new ProbeError("lock_not_held");
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    return { ok: false, reason: `sqlite_probe_failed: ${typeof code === "string" && code ? code : "error"}` };
  } finally {
    for (const db of [second, first]) {
      try {
        db?.close();
      } catch {
        // closing a connection that failed: nothing more to do
      }
    }
    for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + suffix, { force: true });
  }
}

// The entry points' data folder, checked before anything opens the settings, the store or the library. The repo-local
// default (FM_DATA_DIR unset: data/ or data/dev/ in a checkout) is created first, so a fresh checkout still starts; a
// folder the environment names is never created, only checked. A refusal is one log line with the folder and the
// reason, never a secret.
export function startDataDir(env: Record<string, string | undefined>, fallback: string, options: CheckOptions = {}): { dir: string; check: DataDirCheck; line?: string } {
  const dir = dataDir(env, fallback);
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
