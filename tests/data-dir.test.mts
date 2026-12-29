// The start-up check of the data volume (#504): a folder that is missing, read-only or where a file cannot be written,
// synced and read back is refused with its reason, and the check leaves nothing behind. And the records' database
// (#594): one that cannot be reached is refused naming the host only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkDataDir, checkDatabase, startDatabase } from "../controller/data-dir.ts";
import type { Storage } from "../controller/storage.ts";
import { MIGRATIONS } from "../controller/store/migrations.ts";
import { openTestDb } from "./helpers/pg.mts";

const ROOT = path.join(import.meta.dirname, "..");

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-data-dir-"));
  t.after(() => {
    fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const listing = (dir: string) => fs.readdirSync(dir).sort();

test("a writable folder passes, and the probe leaves no file", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "settings.json"), "{}");
  assert.deepEqual(checkDataDir(dir), { ok: true });
  assert.deepEqual(listing(dir), ["settings.json"]);
});

test("a missing folder is refused as missing, and is not created", (t) => {
  const dir = path.join(tmp(t), "nope");
  assert.deepEqual(checkDataDir(dir), { ok: false, reason: "missing" });
  assert.equal(fs.existsSync(dir), false);
});

test("a file in the folder's place is refused as not a directory", (t) => {
  const file = path.join(tmp(t), "file");
  fs.writeFileSync(file, "x");
  assert.deepEqual(checkDataDir(file), { ok: false, reason: "not_a_directory" });
});

test("a read-only folder is refused as not writable", { skip: process.getuid?.() === 0 ? "root writes anywhere" : false }, (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "settings.json"), "{}");
  fs.chmodSync(dir, 0o500);
  assert.deepEqual(checkDataDir(dir), { ok: false, reason: "not_writable" });
  assert.deepEqual(listing(dir), ["settings.json"]);
});

test("a probe whose write fails (a full disk) is refused with its code, and leaves no file", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "keep"), "x");
  const write = (file: string) => {
    fs.writeFileSync(file, ""); // created, as a real write would, before it fails
    throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  };
  assert.deepEqual(checkDataDir(dir, { write }), { ok: false, reason: "probe_failed: ENOSPC" });
  assert.deepEqual(listing(dir), ["keep"]);
});

test("a probe that reads back other bytes than it wrote is refused, and leaves no file", (t) => {
  const dir = tmp(t);
  const write = (file: string) => fs.writeFileSync(file, "something else");
  assert.deepEqual(checkDataDir(dir, { write }), { ok: false, reason: "probe_failed: data_mismatch" });
  assert.deepEqual(listing(dir), []);
});

// ---- the records' database (#594, C5) ----

test("C5: an unreachable database is refused with a reason naming the host only", async () => {
  const env = { FM_DATABASE_URL: "postgres://dilofm:s3cret-pass@127.0.0.1:1/dilofm" };
  const r = await checkDatabase(env);
  assert.equal(r.ok, false);
  assert.equal((r as { reason: string }).reason, "database unreachable at 127.0.0.1:1/dilofm: ECONNREFUSED");
  const line = (await startDatabase(env)).line!;
  assert.deepEqual(JSON.parse(line), { database: "refused", reason: "database unreachable at 127.0.0.1:1/dilofm: ECONNREFUSED" });
  assert.doesNotMatch(line, /s3cret|dilofm:s3/);
});

test("C5: no database configured is refused with what to set", async () => {
  const r = await checkDatabase({});
  assert.deepEqual(r, { ok: false, reason: "database unreachable at (no database configured): no database: set FM_DATABASE_URL (a postgres:// URL) in the environment" });
  const bad = await checkDatabase({ FM_DATABASE_URL: "postgres://a:b@127.0.0.1/d", FM_STATION_ID: "Not A Station" });
  assert.equal(bad.ok, false);
  assert.match((bad as { reason: string }).reason, /is not a station id/);
});

test("C5: a reachable database is migrated and gives the running station's records", async () => {
  const db = await openTestDb();
  const r = await checkDatabase({ FM_DATABASE_URL: "postgres://x@127.0.0.1/test", FM_STATION_ID: "villa-gesell" }, { open: () => db });
  assert.equal(r.ok, true);
  const storage = (r as { storage: Storage }).storage;
  assert.equal(storage.station, "villa-gesell");
  assert.equal(await storage.version(), MIGRATIONS.length);
  assert.ok(await db.one("SELECT 1 FROM stations WHERE id = 'villa-gesell'"));
});

test("C5: npm run control with an unreachable database exits 1 with the host only, and listens on nothing", (t) => {
  const base = tmp(t);
  const run = spawnSync(process.execPath, [path.join(ROOT, "controller/control.ts")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, FM_DATA_DIR: base, FM_RUN_DIR: path.join(base, "run"), FM_SPAWN_SCENE: "0", FM_CONTROL_PORT: "1", FM_WS_PORT: "1", FM_DATABASE_URL: "postgres://dilofm:s3cret-pass@127.0.0.1:1/dilofm" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(run.status, 1, run.stderr);
  const line = run.stdout.split("\n").find((l) => l.includes('"database"'));
  assert.ok(line, run.stdout);
  assert.deepEqual(JSON.parse(line!), { database: "refused", reason: "database unreachable at 127.0.0.1:1/dilofm: ECONNREFUSED" });
  assert.doesNotMatch(run.stdout + run.stderr, /s3cret/);
});

test("npm run control with a missing FM_DATA_DIR exits 1 with the reason, and creates nothing", (t) => {
  const base = tmp(t);
  const missing = path.join(base, "volume");
  const run = spawnSync(process.execPath, [path.join(ROOT, "controller/control.ts")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, FM_DATA_DIR: missing, FM_RUN_DIR: path.join(base, "run"), FM_SPAWN_SCENE: "0", FM_CONTROL_PORT: "1", FM_WS_PORT: "1" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(run.status, 1, run.stderr);
  const line = run.stdout.split("\n").find((l) => l.includes('"dataDir"'));
  assert.ok(line, run.stdout);
  assert.deepEqual(JSON.parse(line!), { dataDir: "refused", path: missing, reason: "missing" });
  assert.deepEqual(listing(base), []);
});

test("the entry points create only their repo-local default, never a folder FM_DATA_DIR names", async (t) => {
  const { startDataDir } = await import("../controller/data-dir.ts");
  const base = tmp(t);
  const fallback = path.join(base, "data", "dev");
  assert.deepEqual(startDataDir({}, fallback), { dir: fallback, check: { ok: true } });
  assert.ok(fs.statSync(fallback).isDirectory());
  const named = path.join(base, "volume");
  const refused = startDataDir({ FM_DATA_DIR: named }, fallback);
  assert.deepEqual(refused.check, { ok: false, reason: "missing" });
  assert.deepEqual(JSON.parse(refused.line!), { dataDir: "refused", path: named, reason: "missing" });
  assert.equal(fs.existsSync(named), false);
});
