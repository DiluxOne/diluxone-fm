// The start-up check of the data volume (#504): a folder that is missing, read-only or where SQLite cannot lock and
// write its WAL is refused with its reason, and the check leaves nothing behind.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { checkDataDir, type ProbeDb } from "../controller/data-dir.ts";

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

test("a writable folder where SQLite locks passes, and the probe leaves no file", (t) => {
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

test("a probe whose SQLite open fails with SQLITE_BUSY is refused with its code, and leaves no file", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "keep"), "x");
  const open = (file: string): ProbeDb => {
    fs.writeFileSync(file, ""); // as SQLite would, before it fails
    throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
  };
  assert.deepEqual(checkDataDir(dir, { open }), { ok: false, reason: "sqlite_probe_failed: SQLITE_BUSY" });
  assert.deepEqual(listing(dir), ["keep"]);
});

test("a share whose lock does not hold (a second writer gets in) is refused, and leaves no file", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "keep"), "x");
  // Each connection is real, but the second one's BEGIN IMMEDIATE is swallowed, as on a share with fake locks.
  let opened = 0;
  const open = (file: string): ProbeDb => {
    const db = new Database(file);
    opened += 1;
    if (opened === 1) return db;
    return {
      pragma: (s: string, o?: { simple?: boolean }) => db.pragma(s, o),
      exec: (sql: string) => (/BEGIN IMMEDIATE/i.test(sql) ? undefined : db.exec(sql)),
      prepare: (sql: string) => db.prepare(sql),
      close: () => db.close(),
    } as unknown as ProbeDb;
  };
  assert.deepEqual(checkDataDir(dir, { open }), { ok: false, reason: "sqlite_probe_failed: lock_not_held" });
  assert.deepEqual(listing(dir), ["keep"]);
});

test("a journal that will not go WAL is refused, and leaves no file", (t) => {
  const dir = tmp(t);
  const open = (file: string): ProbeDb => {
    const db = new Database(file);
    return {
      pragma: (s: string, o?: { simple?: boolean }) => (/journal_mode/.test(s) ? "delete" : db.pragma(s, o)),
      exec: (sql: string) => db.exec(sql),
      prepare: (sql: string) => db.prepare(sql),
      close: () => db.close(),
    } as unknown as ProbeDb;
  };
  assert.deepEqual(checkDataDir(dir, { open }), { ok: false, reason: "sqlite_probe_failed: no_wal" });
  assert.deepEqual(listing(dir), []);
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
