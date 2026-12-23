// The start-up checks (#504, #594): FM_DATA_DIR must exist and be a writable folder where a file can be written,
// synced, renamed and read back (the library, the settings and the backups live there), and the records' PostgreSQL
// must answer and take its migrations. The folder probe works on its own temp file and always removes it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir, dataDirIsExplicit } from "./paths.ts";
import { Storage } from "./storage.ts";
import { databaseTarget, describeTarget, openDatabase, type OpenOptions } from "./store/connect.ts";
import { stationId, type Db } from "./store/db.ts";

export type DataDirCheck = { ok: true } | { ok: false; reason: string };

// What the probe needs of the file system, so a test can inject one that fails.
export type ProbeFs = Pick<typeof fs, "openSync" | "writeSync" | "fsyncSync" | "closeSync" | "renameSync" | "readFileSync">;
export type CheckOptions = { fs?: ProbeFs };

// The probe's own files start with this, so the export skips them and nothing mistakes them for data.
export const PROBE_PREFIX = ".fm-probe-";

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
  const io = options.fs ?? fs;
  const base = path.join(dir, `${PROBE_PREFIX}${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
  const text = crypto.randomBytes(16).toString("hex");
  try {
    const fd = io.openSync(`${base}.tmp`, "wx");
    try {
      io.writeSync(fd, text);
      io.fsyncSync(fd);
    } finally {
      io.closeSync(fd);
    }
    io.renameSync(`${base}.tmp`, base);
    if (String(io.readFileSync(base, "utf8")) !== text) return { ok: false, reason: "write_probe_failed: content" };
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    return { ok: false, reason: `write_probe_failed: ${typeof code === "string" && code ? code : "error"}` };
  } finally {
    for (const f of [base, `${base}.tmp`]) fs.rmSync(f, { force: true });
  }
}

export type DatabaseCheck = { ok: true; storage: Storage; host: string } | { ok: false; reason: string; line: string };
export type DatabaseCheckOptions = OpenOptions & { connect?: (env: Record<string, string | undefined>) => Promise<Db>; backupsDir?: string | null };

// The records' database, checked before the radio starts: it connects, answers SELECT 1 and takes its migrations.
// A refusal names the host and the error's code, never the URL, the user, a password or a token.
export async function checkDatabase(env: Record<string, string | undefined>, o: DatabaseCheckOptions = {}): Promise<DatabaseCheck> {
  const refuse = (reason: string): DatabaseCheck => ({ ok: false, reason, line: JSON.stringify({ database: "refused", reason }) });
  let host = "unknown";
  let station: string;
  try {
    station = stationId(env);
    if (!o.connect) host = describeTarget((await databaseTarget(env, o)).host);
  } catch (err) {
    return refuse(`database not configured: ${(err as Error).message}`);
  }
  let db: Db | undefined;
  try {
    db = o.connect ? await o.connect(env) : await openDatabase(env, o);
    host = db.target || host;
    await db.query("SELECT 1");
    const storage = await Storage.fromDb(db, station, { backupsDir: o.backupsDir ?? null });
    return { ok: true, storage, host };
  } catch (err) {
    await db?.close().catch(() => {});
    const code = (err as { code?: unknown }).code;
    return refuse(`database unreachable at ${describeTarget(host)}: ${typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "error"}`);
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
