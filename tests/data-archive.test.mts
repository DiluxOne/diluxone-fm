// Moving the radio to another host (#504): `npm run data:export -- <file>` writes one archive of the data volume, with
// the station's records from PostgreSQL (#594) as database/<table>.jsonl read in one consistent view while the radio
// writes, and `npm run data:import -- <file>` restores it into an empty folder and an empty database. The archive
// never holds a secret.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { exportData, importData, readArchive, writeTar } from "../controller/data-archive.ts";
import { Library } from "../controller/library.ts";
import { SettingsStore } from "../controller/settings.ts";
import { Storage } from "../controller/storage.ts";
import { libraryTrack, mp3Bytes } from "./helpers/library-fixtures.mjs";
import { openTestDb, openTestStorage } from "./helpers/pg.mts";
import { startPgServer } from "./helpers/pg-server-child.mts";

const ROOT = path.join(import.meta.dirname, "..");
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const T0 = ar("2026-12-10T10:00:00");

type T = { after: (fn: () => unknown) => void };
function tmp(t: T) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-data-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A PostgreSQL over the wire for the CLIs, run as child processes: one per test that needs it, so each starts empty.
async function pgFor(t: T) {
  const pg = await startPgServer();
  t.after(() => pg.stop());
  return pg;
}

const records = (storage: Storage) => ({ db: storage.db, station: storage.station });
// A fresh, migrated, empty database to import into, closed with the test.
async function emptyStorage(t: T) {
  const storage = await Storage.fromDb(await openTestDb());
  t.after(() => storage.close());
  return storage;
}

const report = (i: number) => ({
  at: T0 + i * 60_000,
  round: i,
  accepted: [],
  dropped: [],
  greetings: [],
  decision: { round: i, groups: [{ request: "cumbia", votes: 2, applied: true }], scene: { waves: 0.5, estelita: "napping", time_of_day: "auto" }, music: { genre: "cumbia", vibe: "upbeat", bpm: 88 }, track_title: "Siesta en la orilla", screen: "Ganó la cumbia", chat_reply: "Ganó la cumbia" },
  brainMs: 1000,
  usage: { inputTokens: 1, cacheCreationTokens: 0, cacheReadTokens: 0, outputTokens: 1, costUsd: 0.0001 },
  mode: "normal",
});

const trackInput = (i: number) => ({
  at: T0 + i * 180_000,
  number: i + 1,
  sheet: { title: `Tema ${i + 1}`, genre: "bossa", vibe: "chill" },
  bpm: 84,
  source: "procedural" as const,
});

const LIBRARY = [
  libraryTrack("cumbia-tranqui-01", { status: "approved", rating: 5 }),
  libraryTrack("cumbia-tranqui-02", { status: "pending" }),
  libraryTrack("reggae-arriba-01", { status: "discarded", rating: 1 }),
];

// A data volume with settings, a library in each status and the daily stats, and its records (rounds and rated
// tracks) in `storage` (a fresh test database unless given, closed with the test).
async function volume(t: T, dir: string, given?: Storage) {
  fs.mkdirSync(dir, { recursive: true });
  const settings = new SettingsStore({ file: path.join(dir, "settings.json") });
  settings.update({ rounds: { repliesPerDay: 123 } });
  const storage = given ?? (await openTestStorage());
  if (!given) t.after(() => storage.close());
  for (let i = 1; i <= 5; i++) await storage.recordRound(report(i) as any);
  for (let i = 0; i < 3; i++) await storage.recordTrack(trackInput(i) as any);
  const first = (await storage.tracks({ page: 1, pageSize: 10 })).items;
  await storage.rateTrack(first[0].id, 4);
  await storage.rateTrack(first[2].id, 2);
  fs.mkdirSync(path.join(dir, "library", "cumbia-tranqui"), { recursive: true });
  fs.mkdirSync(path.join(dir, "library", "reggae-arriba"), { recursive: true });
  for (const t of LIBRARY) fs.writeFileSync(path.join(dir, "library", t.file), mp3Bytes(3));
  fs.writeFileSync(path.join(dir, "library", "library.json"), JSON.stringify({ version: 1, tracks: LIBRARY }, null, 2));
  fs.mkdirSync(path.join(dir, "stats"));
  fs.writeFileSync(path.join(dir, "stats", "2026-12-09.json"), JSON.stringify({ date: "2026-12-09", rounds: 12 }));
  fs.writeFileSync(path.join(dir, "youtube-chat.json"), JSON.stringify({ liveChatId: "abc" }));
  return { settings, storage };
}

// What the radio reads back: the volume's files in `dir` and the records in `storage`.
const readable = async (dir: string, storage: Storage) => {
  const rounds = await storage.rounds({ page: 1, pageSize: 100, from: "2026-12-01", to: "2026-12-31" } as any, T0);
  return {
    settings: new SettingsStore({ file: path.join(dir, "settings.json") }).get(),
    rounds: rounds.items.map((r) => ({ round: r.round, at: r.at })),
    tracks: (await storage.tracks({ page: 1, pageSize: 100 })).items.map((t) => ({ id: t.id, title: t.title, rating: t.rating })),
    library: new Library({ dir: path.join(dir, "library") }).tracks().map((t) => ({ id: t.id, status: t.status, rating: t.rating, file: t.file })),
    libraryFiles: LIBRARY.map((t) => fs.readFileSync(path.join(dir, "library", t.file)).length),
    stats: fs.readFileSync(path.join(dir, "stats", "2026-12-09.json"), "utf8"),
  };
};

test("C4: an export taken while the database is open and writing restores into an empty folder and database that read the same", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  const before = await readable(source, storage);
  assert.equal(before.rounds.length, 5);
  assert.deepEqual(before.tracks.map((x) => x.rating).sort(), [2, 4, null].sort());
  // The radio keeps writing during the export.
  let n = 100;
  const writes: Promise<unknown>[] = [];
  const writer = setInterval(() => writes.push(storage.recordRound(report(n++) as any)), 1);
  const archive = path.join(base, "fm.tar.gz");
  let exported;
  try {
    exported = await exportData(source, archive, {}, records(storage));
  } finally {
    clearInterval(writer);
  }
  await Promise.all(writes);
  assert.ok(fs.existsSync(archive));
  assert.ok(exported.rows!.rounds >= 5 && exported.rows!.tracks === 3, JSON.stringify(exported.rows));

  const target = path.join(base, "restored");
  const restored = await emptyStorage(t);
  const result = await importData(archive, target, records(restored));
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.rows, exported.rows, "every row the archive holds is in the new database");
  const after = await readable(target, restored);
  assert.deepEqual(after.settings, before.settings);
  assert.equal(after.settings.rounds.repliesPerDay, 123);
  assert.deepEqual(after.tracks, before.tracks);
  assert.deepEqual(after.library, before.library);
  assert.deepEqual(new Set(after.library.map((l) => l.status)), new Set(["approved", "pending", "discarded"]));
  assert.deepEqual(after.libraryFiles, before.libraryFiles);
  assert.equal(after.stats, before.stats);
  // Every round recorded before the export is there; the ones written during it may be, never a torn copy.
  for (const r of before.rounds) assert.ok(after.rounds.some((x) => x.round === r.round && x.at === r.at), `round ${r.round}`);
  // The records went into the database, never onto the restored volume.
  assert.equal(fs.existsSync(path.join(target, "database")), false);
  assert.equal(fs.existsSync(path.join(target, "diluxone.db")), false);
  // Files at 600, folders at 700.
  assert.equal(fs.statSync(path.join(target, "settings.json")).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(target, "library")).mode & 0o777, 0o700);
});

test("C4: the archive is a gzipped tar that tar lists, with its manifest first", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  // An old SQLite file and its journals left on the volume never go in: the records come from the database.
  for (const name of ["diluxone.db", "diluxone.db-wal", "diluxone.db-shm"]) fs.writeFileSync(path.join(source, name), "old");
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {}, records(storage));
  const entries = await readArchive(archive);
  assert.equal(entries[0].name, "MANIFEST.json");
  const manifest = JSON.parse(entries[0].data!.toString("utf8"));
  assert.equal(manifest.version, 1);
  assert.ok(manifest.files["database/rounds.jsonl"].sha256.match(/^[0-9a-f]{64}$/));
  const names = entries.map((e) => e.name);
  for (const name of ["settings.json", "database", "database/rounds.jsonl", "database/tracks.jsonl", "library/library.json", "library/cumbia-tranqui/cumbia-tranqui-01.mp3", "stats/2026-12-09.json", "youtube-chat.json"]) assert.ok(names.includes(name), name);
  assert.ok(!names.some((n) => /^diluxone\.db/.test(n)), "never the old SQLite file or its journals");
  // One JSON line per row of the station, ordered by key.
  const rounds = entries.find((e) => e.name === "database/rounds.jsonl")!.data!.toString("utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rounds.map((r) => r.round), [1, 2, 3, 4, 5]);
  assert.deepEqual(rounds.map((r) => r.id), [...rounds.map((r) => r.id)].sort((a, b) => a - b));
  assert.ok(rounds.every((r) => !("station_id" in r)));
  const tar = spawnSync("tar", ["tzf", archive], { encoding: "utf8" });
  if (tar.error) t.diagnostic("tar is not installed: listed by the module only");
  else {
    assert.equal(tar.status, 0, tar.stderr);
    assert.deepEqual(tar.stdout.trim().split("\n").map((l) => l.replace(/\/$/, "")), names);
  }
});

test("C4: an import into a folder that is not empty is refused, and writes nothing", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {}, records(storage));
  const target = path.join(base, "busy");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "settings.json"), "{}");
  const empty = await emptyStorage(t);
  await assert.rejects(importData(archive, target, records(empty)), /not empty/);
  assert.deepEqual(fs.readdirSync(target), ["settings.json"]);
  assert.equal(fs.readFileSync(path.join(target, "settings.json"), "utf8"), "{}");
  assert.equal((await empty.rounds({})).total, 0, "nor any row");
});

test("C4: an import into a database that holds rows is refused before anything is written", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {}, records(storage));
  const busy = await emptyStorage(t);
  await busy.recordRound(report(42) as any);
  const target = path.join(base, "restored");
  await assert.rejects(importData(archive, target, records(busy)), /target database is not empty/);
  assert.ok(!fs.existsSync(target) || fs.readdirSync(target).length === 0, "no file written");
  const kept = await busy.rounds({ from: "2026-12-01", to: "2026-12-31" } as any, T0);
  assert.deepEqual(kept.items.map((r) => r.round), [42], "its rows untouched");
});

test("C4: an old archive's diluxone.db is not restored, and the import says how to move it", async (t) => {
  const base = tmp(t);
  const archive = path.join(base, "old.tar.gz");
  const db = Buffer.from("SQLite format 3\0old records");
  const settings = Buffer.from("{}");
  const file = (data: Buffer) => ({ size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") });
  const manifest = Buffer.from(JSON.stringify({ version: 1, files: { "diluxone.db": file(db), "settings.json": file(settings) } }));
  await writeTar(archive, [{ name: "MANIFEST.json", data: manifest }, { name: "diluxone.db", data: db }, { name: "settings.json", data: settings }]);
  const target = path.join(base, "restored");
  const empty = await emptyStorage(t);
  const result = await importData(archive, target, records(empty));
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /diluxone\.db/);
  assert.match(result.notes[0], /data:migrate-sqlite/);
  assert.equal(fs.existsSync(path.join(target, "diluxone.db")), false);
  assert.equal(fs.readFileSync(path.join(target, "settings.json"), "utf8"), "{}");
  assert.equal((await empty.rounds({})).total, 0);
});

// The CLIs run as child processes: spawnSync would block the test's own event loop, so they are awaited.
function node(args: string[], options: { env: Record<string, string | undefined>; cwd?: string }) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("C4: the CLIs round-trip through npm's scripts, and the import refuses a non-empty target with exit 1", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const [from, to] = [await pgFor(t), await pgFor(t)];
  const seeded = await Storage.connect(from.env);
  await volume(t, source, seeded);
  await seeded.close();
  const archive = path.join(base, "fm.tar.gz");
  const env = { PATH: process.env.PATH };
  const out = await node([path.join(ROOT, "scripts/data-export.mjs"), archive], { env: { ...env, ...from.env, FM_DATA_DIR: source } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /rounds: 5/);
  assert.ok(!(out.stdout + out.stderr).includes(from.url), "the database URL is never printed");
  const target = path.join(base, "restored");
  const back = await node([path.join(ROOT, "scripts/data-import.mjs"), archive], { env: { ...env, ...to.env, FM_DATA_DIR: target } });
  assert.equal(back.status, 0, back.stderr);
  assert.ok(fs.existsSync(path.join(target, "settings.json")));
  assert.equal(fs.existsSync(path.join(target, "diluxone.db")), false);
  const restored = await Storage.connect(to.env);
  try {
    assert.equal((await restored.rounds({ from: "2026-12-01", to: "2026-12-31" } as any, T0)).total, 5);
    assert.equal((await restored.tracks({})).total, 3);
  } finally {
    await restored.close();
  }
  const again = await node([path.join(ROOT, "scripts/data-import.mjs"), archive], { env: { ...env, ...to.env, FM_DATA_DIR: target } });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /not empty/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["data:export"], "node scripts/data-export.mjs");
  assert.equal(pkg.scripts["data:import"], "node scripts/data-import.mjs");
});

test("C4: a crafted archive cannot write outside the target", async (t) => {
  const { writeTar } = await import("../controller/data-archive.ts");
  const base = tmp(t);
  for (const name of ["../escape.txt", "/abs.txt", "a/../../b.txt"]) {
    const archive = path.join(base, `bad-${Math.random().toString(16).slice(2)}.tar.gz`);
    const data = Buffer.from("x");
    const manifest = Buffer.from(JSON.stringify({ version: 1, files: {} }));
    await writeTar(archive, [{ name: "MANIFEST.json", data: manifest }, { name, data }]);
    const target = path.join(base, `t-${Math.random().toString(16).slice(2)}`);
    await assert.rejects(importData(archive, target), /refused/);
    assert.equal(fs.existsSync(path.join(base, "escape.txt")) || fs.existsSync("/abs.txt") || fs.existsSync(path.join(base, "b.txt")), false);
  }
  // A file whose bytes do not match the manifest is refused.
  const archive = path.join(base, "tampered.tar.gz");
  const manifest = Buffer.from(JSON.stringify({ version: 1, files: { "settings.json": { size: 2, sha256: "0".repeat(64) } } }));
  await writeTar(archive, [{ name: "MANIFEST.json", data: manifest }, { name: "settings.json", data: Buffer.from("{}") }]);
  await assert.rejects(importData(archive, path.join(base, "tampered")), /sha256/);
});

const SECRETS = {
  ANTHROPIC_API_KEY: "sk-ant-api03-fake-0123456789abcdef",
  YT_STREAM_KEY: "abcd-efgh-ijkl-mnop-qrst",
  YT_REFRESH_TOKEN: "1//fake-refresh-token-0123456789",
  FM_PUBLIC_FEED_TOKEN: "f".repeat(64),
  CUSTOM_SERVICE_SECRET: "custom-secret-value-42",
};

test("C5: the archive holds no secret file and no secret's value", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  // Secret files that should never be on the volume, but might be: none of them goes in.
  fs.writeFileSync(path.join(source, "secrets.env"), Object.entries(SECRETS).map(([k, v]) => `${k}=${v}`).join("\n"));
  fs.writeFileSync(path.join(source, ".env.local"), `ANTHROPIC_API_KEY=${SECRETS.ANTHROPIC_API_KEY}\n`);
  fs.writeFileSync(path.join(source, "tunnel.pem"), `-----BEGIN PRIVATE KEY-----\n${SECRETS.CUSTOM_SERVICE_SECRET}\n`);
  fs.mkdirSync(path.join(source, "site"));
  fs.writeFileSync(path.join(source, "site", "feed-token"), SECRETS.FM_PUBLIC_FEED_TOKEN);
  fs.writeFileSync(path.join(source, "browser-restart"), "2026-12-10T10:00:00.000Z\n");
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, { ...SECRETS, PATH: "/usr/bin", FM_DATA_DIR: source }, records(storage));
  const entries = await readArchive(archive);
  const names = entries.map((e) => e.name);
  for (const name of ["secrets.env", ".env.local", "tunnel.pem", "site", "site/feed-token", "browser-restart"]) assert.ok(!names.includes(name), name);
  for (const entry of entries) {
    for (const value of Object.values(SECRETS)) assert.ok(!entry.data?.includes(value), `${entry.name} holds a secret`);
  }
  const manifest = JSON.parse(entries[0].data!.toString("utf8"));
  assert.ok(!Object.keys(manifest.files).some((n) => /secrets|\.env|\.pem|^site\//.test(n)));
  const tar = spawnSync("tar", ["tzf", archive], { encoding: "utf8" });
  if (!tar.error) assert.doesNotMatch(tar.stdout, /secrets\.env|\.env\.local|tunnel\.pem|feed-token/);
});

test("C5: a data file holding a secret's value stops the export with no archive written, naming the file, never the value", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  fs.writeFileSync(path.join(source, "stats", "2026-12-10.json"), JSON.stringify({ note: `key ${SECRETS.YT_STREAM_KEY}` }));
  const archive = path.join(base, "fm.tar.gz");
  await assert.rejects(exportData(source, archive, SECRETS, records(storage)), (err: Error) => {
    assert.match(err.message, /stats\/2026-12-10\.json/);
    for (const value of Object.values(SECRETS)) assert.ok(!err.message.includes(value));
    return true;
  });
  assert.deepEqual(fs.readdirSync(base).sort(), ["volume"]);
  // The CLI says the same with exit 1, and never prints the value.
  const pg = await pgFor(t);
  await (await Storage.connect(pg.env)).close(); // the radio's database, migrated as the controller leaves it
  const cli = await node([path.join(ROOT, "scripts/data-export.mjs"), archive], { env: { PATH: process.env.PATH, FM_DATA_DIR: source, ...SECRETS, ...pg.env } });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /stats\/2026-12-10\.json/);
  assert.ok(!(cli.stdout + cli.stderr).includes(SECRETS.YT_STREAM_KEY));
  assert.equal(fs.existsSync(archive), false);
});

test("C5: a secret inside the database is caught too, and short or non-secret variables are not secrets", async (t) => {
  const { secretValues } = await import("../controller/data-archive.ts");
  const values = secretValues({ ...SECRETS, PATH: "/usr/bin:/bin", FM_DATA_DIR: "/var/x", YT_QUOTA_PER_DAY: "100000000", YT_CLIENT_ID: "fake-client-id-123", SHORT_KEY: "abc" }).map(String);
  assert.deepEqual(values.sort(), Object.values(SECRETS).sort());
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  await storage.audit({ actor: "admin", action: "settings.change", details: { leaked: SECRETS.ANTHROPIC_API_KEY } });
  await assert.rejects(exportData(source, path.join(base, "fm.tar.gz"), SECRETS, records(storage)), /database\/admin_audit\.jsonl: holds the value of a secret/);
  assert.equal(fs.existsSync(path.join(base, "fm.tar.gz")), false);
});

test("C5: the database URL and its password are secrets: an archive holding either is refused", async (t) => {
  const { secretValues } = await import("../controller/data-archive.ts");
  const url = "postgres://fm:s3cret-db-passw0rd@db.example.net:5432/fm";
  const env = { FM_DATABASE_URL: url };
  assert.deepEqual(secretValues(env).map(String).sort(), [url, "s3cret-db-passw0rd"].sort());
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  fs.writeFileSync(path.join(source, "stats", "2026-12-10.json"), JSON.stringify({ note: url }));
  await assert.rejects(exportData(source, path.join(base, "a.tar.gz"), env, records(storage)), (err: Error) => {
    assert.match(err.message, /stats\/2026-12-10\.json: holds the value of a secret/);
    assert.ok(!err.message.includes("s3cret-db-passw0rd"));
    return true;
  });
  fs.rmSync(path.join(source, "stats", "2026-12-10.json"));
  await storage.audit({ actor: "admin", action: "settings.change", details: { note: "s3cret-db-passw0rd" } });
  await assert.rejects(exportData(source, path.join(base, "b.tar.gz"), env, records(storage)), /database\/admin_audit\.jsonl: holds the value of a secret/);
  assert.deepEqual(fs.readdirSync(base).sort(), ["volume"], "no archive written");
});

test("C4: the CLIs read a relative archive path from where npm was run (INIT_CWD)", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const [from, to] = [await pgFor(t), await pgFor(t)];
  const seeded = await Storage.connect(from.env);
  await volume(t, source, seeded);
  await seeded.close();
  const out = await node([path.join(ROOT, "scripts/data-export.mjs"), "fm.tar.gz"], { cwd: ROOT, env: { PATH: process.env.PATH, FM_DATA_DIR: source, INIT_CWD: base, ...from.env } });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(fs.existsSync(path.join(base, "fm.tar.gz")));
  assert.equal(fs.existsSync(path.join(ROOT, "fm.tar.gz")), false);
  const target = path.join(base, "restored");
  const back = await node([path.join(ROOT, "scripts/data-import.mjs"), "fm.tar.gz"], { cwd: ROOT, env: { PATH: process.env.PATH, FM_DATA_DIR: target, INIT_CWD: base, ...to.env } });
  assert.equal(back.status, 0, back.stderr);
});

test("C4: a freshly formatted volume holding only lost+found counts as empty, and keeps its lost+found", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {}, records(storage));
  const target = path.join(base, "mounted");
  fs.mkdirSync(path.join(target, "lost+found"), { recursive: true });
  const restored = await emptyStorage(t);
  await importData(archive, target, records(restored));
  assert.deepEqual(await readable(target, restored), await readable(source, storage));
  assert.deepEqual(fs.readdirSync(path.join(target, "lost+found")), []);
  // any other name, even next to lost+found, still makes it not empty
  const busy = path.join(base, "busy");
  fs.mkdirSync(path.join(busy, "lost+found"), { recursive: true });
  fs.writeFileSync(path.join(busy, "notes.txt"), "x");
  await assert.rejects(importData(archive, busy, records(await emptyStorage(t))), /not empty/);
});

test("C4: the export leaves out the volume's lost+found and the transient files of a write in progress", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = await volume(t, source);
  fs.mkdirSync(path.join(source, "lost+found"));
  fs.writeFileSync(path.join(source, "lost+found", "#123"), "orphan");
  fs.writeFileSync(path.join(source, "library", "library.json.lock"), "");
  fs.writeFileSync(path.join(source, "library", "library.json.4242.tmp"), "{}");
  fs.writeFileSync(path.join(source, "settings.json.tmp"), "{}");
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {}, records(storage));
  const names = (await readArchive(archive)).map((e) => e.name);
  assert.ok(!names.some((n) => n.startsWith("lost+found")), "never lost+found");
  assert.ok(!names.some((n) => /\.(tmp|lock)$/.test(n)), "never a .tmp or .lock file");
  assert.ok(names.includes("library/library.json"));
});

test("C4: a missing archive is refused with its reason, never an uncaught stream error", async (t) => {
  const base = tmp(t);
  const target = path.join(base, "restored");
  await assert.rejects(importData(path.join(base, "nope.tar.gz"), target), /nope\.tar\.gz: no such archive/);
  const pg = await pgFor(t);
  const cli = await node([path.join(ROOT, "scripts/data-import.mjs"), path.join(base, "nope.tar.gz")], { env: { PATH: process.env.PATH, FM_DATA_DIR: target, ...pg.env } });
  assert.equal(cli.status, 1, cli.stderr);
  assert.match(cli.stderr, /^data:import: .*no such archive/m);
  assert.ok(!fs.existsSync(target) || fs.readdirSync(target).length === 0, "nothing written");
});
