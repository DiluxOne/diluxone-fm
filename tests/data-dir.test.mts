// The start-up checks (#504, #594): a data folder that is missing, read-only or where a file cannot be written, synced
// and renamed is refused with its reason, and the check leaves nothing behind; a records database that cannot be
// reached is refused naming its host only (C5).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkDataDir, checkDatabase } from "../controller/data-dir.ts";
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

test("a share whose sync fails is refused with its code, and leaves no file", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "keep"), "x");
  const failing = { ...fs, fsyncSync: () => { throw Object.assign(new Error("I/O error"), { code: "EIO" }); } };
  assert.deepEqual(checkDataDir(dir, { fs: failing as any }), { ok: false, reason: "write_probe_failed: EIO" });
  assert.deepEqual(listing(dir), ["keep"]);
});

test("a share that reads back other bytes than it wrote is refused, and leaves no file", (t) => {
  const dir = tmp(t);
  const lying = { ...fs, readFileSync: () => "something else" };
  assert.deepEqual(checkDataDir(dir, { fs: lying as any }), { ok: false, reason: "write_probe_failed: content" });
  assert.deepEqual(listing(dir), []);
});

test("C5: an unreachable database is refused naming its host only, never the URL, user or password", async () => {
  const url = "postgres://dilo:hunter2pass@127.0.0.1:1/dilofm?application_name=x";
  const r = await checkDatabase({ FM_DATABASE_URL: url }, { log: () => {} });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.match(r.reason, /^database unreachable at 127\.0\.0\.1: [A-Za-z0-9_]+$/);
  assert.deepEqual(JSON.parse(r.line), { database: "refused", reason: r.reason });
  for (const text of [r.reason, r.line]) assert.ok(!/hunter2pass|dilo:|dilofm|application_name/.test(text), text);
});

test("C5: a database that fails on its first query is refused with the error's code", async () => {
  const failing = async () => ({ target: "db.example.com", query: async () => { throw Object.assign(new Error("password authentication failed for user dilo"), { code: "28P01" }); }, close: async () => {} }) as any;
  const r = await checkDatabase({ FM_DATABASE_URL: "postgres://dilo:pw@db.example.com/dilofm" }, { connect: failing });
  assert.deepEqual(r.ok ? null : r.reason, "database unreachable at db.example.com: 28P01");
});

test("C5: no database configured is refused by name; a reachable one is migrated and opened for the station", async () => {
  const none = await checkDatabase({});
  assert.equal(none.ok, false);
  if (!none.ok) assert.match(none.reason, /^database not configured: FM_DATABASE_URL is not set/);
  const db = await openTestDb();
  const r = await checkDatabase({ FM_DATABASE_URL: "postgres://u@127.0.0.1/x", FM_STATION_ID: "villa-gesell" }, { connect: async () => db });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.storage.station, "villa-gesell");
  assert.ok(await db.one("SELECT 1 FROM stations WHERE id = 'villa-gesell'"));
  await r.storage.close();
});

test("npm run control with an unreachable database exits 1 with its host, and starts nothing", (t) => {
  const base = tmp(t);
  const data = path.join(base, "volume");
  fs.mkdirSync(data);
  const run = spawnSync(process.execPath, [path.join(ROOT, "controller/control.ts")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, FM_DATA_DIR: data, FM_RUN_DIR: path.join(base, "run"), FM_SPAWN_SCENE: "0", FM_CONTROL_PORT: "1", FM_WS_PORT: "1", FM_DATABASE_URL: "postgres://dilo:hunter2pass@127.0.0.1:1/dilofm" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(run.status, 1, run.stderr);
  const line = run.stdout.split("\n").find((l) => l.includes('"database"'));
  assert.ok(line, run.stdout + run.stderr);
  assert.match(JSON.parse(line!).reason, /^database unreachable at 127\.0\.0\.1: /);
  assert.ok(!(run.stdout + run.stderr).includes("hunter2pass"));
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
