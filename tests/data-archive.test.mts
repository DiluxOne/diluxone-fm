// Moving the radio to another host (#504): `npm run data:export -- <file>` writes one archive of the data volume, with a
// consistent copy of the database taken while it writes, and `npm run data:import -- <file>` restores it into an
// empty folder. The archive never holds a secret.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { exportData, importData, readArchive } from "../controller/data-archive.ts";
import { PRE_DEPLOY_SECURITY_DAYS, expirePreDeployBackups } from "../controller/pre-deploy-backups.ts";
import { Library } from "../controller/library.ts";
import { SettingsStore } from "../controller/settings.ts";
import { Storage } from "../controller/storage.ts";
import { libraryTrack, mp3Bytes } from "./helpers/library-fixtures.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const T0 = ar("2026-12-10T10:00:00");

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-data-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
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

// A data volume with settings, records (rounds and rated tracks), a library in each status and the daily stats.
function volume(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const settings = new SettingsStore({ file: path.join(dir, "settings.json") });
  settings.update({ rounds: { repliesPerDay: 123 } });
  const storage = Storage.open(path.join(dir, "diluxone.db"));
  for (let i = 1; i <= 5; i++) storage.recordRound(report(i) as any);
  for (let i = 0; i < 3; i++) storage.recordTrack(trackInput(i) as any);
  const first = storage.tracks({ page: 1, pageSize: 10 }).items;
  storage.rateTrack(first[0].id, 4);
  storage.rateTrack(first[2].id, 2);
  fs.mkdirSync(path.join(dir, "library", "cumbia-tranqui"), { recursive: true });
  fs.mkdirSync(path.join(dir, "library", "reggae-arriba"), { recursive: true });
  for (const t of LIBRARY) fs.writeFileSync(path.join(dir, "library", t.file), mp3Bytes(3));
  fs.writeFileSync(path.join(dir, "library", "library.json"), JSON.stringify({ version: 1, tracks: LIBRARY }, null, 2));
  fs.mkdirSync(path.join(dir, "stats"));
  fs.writeFileSync(path.join(dir, "stats", "2026-12-09.json"), JSON.stringify({ date: "2026-12-09", rounds: 12 }));
  fs.writeFileSync(path.join(dir, "youtube-chat.json"), JSON.stringify({ liveChatId: "abc" }));
  return { settings, storage };
}

const readable = (dir: string) => {
  const storage = Storage.open(path.join(dir, "diluxone.db"));
  try {
    const rounds = storage.rounds({ page: 1, pageSize: 100, from: "2026-12-01", to: "2026-12-31" } as any, T0);
    return {
      settings: new SettingsStore({ file: path.join(dir, "settings.json") }).get(),
      rounds: rounds.items.map((r) => ({ round: r.round, at: r.at })),
      tracks: storage.tracks({ page: 1, pageSize: 100 }).items.map((t) => ({ id: t.id, title: t.title, rating: t.rating })),
      library: new Library({ dir: path.join(dir, "library") }).tracks().map((t) => ({ id: t.id, status: t.status, rating: t.rating, file: t.file })),
      libraryFiles: LIBRARY.map((t) => fs.readFileSync(path.join(dir, "library", t.file)).length),
      stats: fs.readFileSync(path.join(dir, "stats", "2026-12-09.json"), "utf8"),
    };
  } finally {
    storage.close();
  }
};

test("C4: an export taken while the database is open and writing restores into an empty folder that reads the same", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = volume(source);
  const before = readable(source);
  assert.equal(before.rounds.length, 5);
  assert.deepEqual(before.tracks.map((x) => x.rating).sort(), [2, 4, null].sort());
  // The radio keeps writing during the export.
  let n = 100;
  const writer = setInterval(() => storage.recordRound(report(n++) as any), 1);
  const archive = path.join(base, "fm.tar.gz");
  try {
    await exportData(source, archive, {});
  } finally {
    clearInterval(writer);
  }
  storage.close();
  assert.ok(fs.existsSync(archive));

  const target = path.join(base, "restored");
  await importData(archive, target);
  const after = readable(target);
  assert.deepEqual(after.settings, before.settings);
  assert.equal(after.settings.rounds.repliesPerDay, 123);
  assert.deepEqual(after.tracks, before.tracks);
  assert.deepEqual(after.library, before.library);
  assert.deepEqual(new Set(after.library.map((l) => l.status)), new Set(["approved", "pending", "discarded"]));
  assert.deepEqual(after.libraryFiles, before.libraryFiles);
  assert.equal(after.stats, before.stats);
  // Every round recorded before the export is there; the ones written during it may be, never a torn copy.
  for (const r of before.rounds) assert.ok(after.rounds.some((x) => x.round === r.round && x.at === r.at), `round ${r.round}`);
  // The database came in as one consistent file, and the restored folder holds no WAL of the source.
  assert.equal(fs.existsSync(path.join(target, "diluxone.db-wal")) && fs.statSync(path.join(target, "diluxone.db-wal")).size > 0, false);
  // Files at 600, folders at 700.
  assert.equal(fs.statSync(path.join(target, "settings.json")).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(target, "library")).mode & 0o777, 0o700);
});

test("C4: the archive is a gzipped tar that tar lists, with its manifest first", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {});
  const entries = await readArchive(archive);
  assert.equal(entries[0].name, "MANIFEST.json");
  const manifest = JSON.parse(entries[0].data!.toString("utf8"));
  assert.equal(manifest.version, 1);
  assert.ok(manifest.files["diluxone.db"].sha256.match(/^[0-9a-f]{64}$/));
  const names = entries.map((e) => e.name);
  for (const name of ["settings.json", "diluxone.db", "library/library.json", "library/cumbia-tranqui/cumbia-tranqui-01.mp3", "stats/2026-12-09.json", "youtube-chat.json"]) assert.ok(names.includes(name), name);
  assert.ok(!names.some((n) => /-(wal|shm)$/.test(n)), "never the WAL files");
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
  volume(source).storage.close();
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {});
  const target = path.join(base, "busy");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "settings.json"), "{}");
  await assert.rejects(importData(archive, target), /not empty/);
  assert.deepEqual(fs.readdirSync(target), ["settings.json"]);
  assert.equal(fs.readFileSync(path.join(target, "settings.json"), "utf8"), "{}");
});

test("C4: the CLIs round-trip through npm's scripts, and the import refuses a non-empty target with exit 1", (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const archive = path.join(base, "fm.tar.gz");
  const env = { PATH: process.env.PATH };
  const out = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-export.mjs"), archive], { env: { ...env, FM_DATA_DIR: source }, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const target = path.join(base, "restored");
  const back = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-import.mjs"), archive], { env: { ...env, FM_DATA_DIR: target }, encoding: "utf8" });
  assert.equal(back.status, 0, back.stderr);
  assert.ok(fs.existsSync(path.join(target, "diluxone.db")));
  const again = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-import.mjs"), archive], { env: { ...env, FM_DATA_DIR: target }, encoding: "utf8" });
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
  volume(source).storage.close();
  // Secret files that should never be on the volume, but might be: none of them goes in.
  fs.writeFileSync(path.join(source, "secrets.env"), Object.entries(SECRETS).map(([k, v]) => `${k}=${v}`).join("\n"));
  fs.writeFileSync(path.join(source, ".env.local"), `ANTHROPIC_API_KEY=${SECRETS.ANTHROPIC_API_KEY}\n`);
  fs.writeFileSync(path.join(source, "tunnel.pem"), `-----BEGIN PRIVATE KEY-----\n${SECRETS.CUSTOM_SERVICE_SECRET}\n`);
  fs.mkdirSync(path.join(source, "site"));
  fs.writeFileSync(path.join(source, "site", "feed-token"), SECRETS.FM_PUBLIC_FEED_TOKEN);
  fs.writeFileSync(path.join(source, "browser-restart"), "2026-12-10T10:00:00.000Z\n");
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, { ...SECRETS, PATH: "/usr/bin", FM_DATA_DIR: source });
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
  volume(source).storage.close();
  fs.writeFileSync(path.join(source, "stats", "2026-12-10.json"), JSON.stringify({ note: `key ${SECRETS.YT_STREAM_KEY}` }));
  const archive = path.join(base, "fm.tar.gz");
  await assert.rejects(exportData(source, archive, SECRETS), (err: Error) => {
    assert.match(err.message, /stats\/2026-12-10\.json/);
    for (const value of Object.values(SECRETS)) assert.ok(!err.message.includes(value));
    return true;
  });
  assert.deepEqual(fs.readdirSync(base).sort(), ["volume"]);
  // The CLI says the same with exit 1, and never prints the value.
  const cli = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-export.mjs"), archive], { env: { PATH: process.env.PATH, FM_DATA_DIR: source, ...SECRETS }, encoding: "utf8" });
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
  const { storage } = volume(source);
  storage.audit({ actor: "admin", action: "settings.change", details: { leaked: SECRETS.ANTHROPIC_API_KEY } });
  storage.close();
  await assert.rejects(exportData(source, path.join(base, "fm.tar.gz"), SECRETS), /diluxone\.db: holds the value of a secret/);
  assert.equal(fs.existsSync(path.join(base, "fm.tar.gz")), false);
});

test("C4: the CLIs read a relative archive path from where npm was run (INIT_CWD)", (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const out = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-export.mjs"), "fm.tar.gz"], { cwd: ROOT, env: { PATH: process.env.PATH, FM_DATA_DIR: source, INIT_CWD: base }, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(fs.existsSync(path.join(base, "fm.tar.gz")));
  assert.equal(fs.existsSync(path.join(ROOT, "fm.tar.gz")), false);
  const target = path.join(base, "restored");
  const back = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-import.mjs"), "fm.tar.gz"], { cwd: ROOT, env: { PATH: process.env.PATH, FM_DATA_DIR: target, INIT_CWD: base }, encoding: "utf8" });
  assert.equal(back.status, 0, back.stderr);
});

test("C4: a freshly formatted volume holding only lost+found counts as empty, and keeps its lost+found", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {});
  const target = path.join(base, "mounted");
  fs.mkdirSync(path.join(target, "lost+found"), { recursive: true });
  await importData(archive, target);
  assert.deepEqual(readable(target), readable(source));
  assert.deepEqual(fs.readdirSync(path.join(target, "lost+found")), []);
  // any other name, even next to lost+found, still makes it not empty
  const busy = path.join(base, "busy");
  fs.mkdirSync(path.join(busy, "lost+found"), { recursive: true });
  fs.writeFileSync(path.join(busy, "notes.txt"), "x");
  await assert.rejects(importData(archive, busy), /not empty/);
});

test("C4: the export leaves out the volume's lost+found and the transient files of a write in progress", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  fs.mkdirSync(path.join(source, "lost+found"));
  fs.writeFileSync(path.join(source, "lost+found", "#123"), "orphan");
  fs.writeFileSync(path.join(source, "library", "library.json.lock"), "");
  fs.writeFileSync(path.join(source, "library", "library.json.4242.tmp"), "{}");
  fs.writeFileSync(path.join(source, "settings.json.tmp"), "{}");
  const archive = path.join(base, "fm.tar.gz");
  await exportData(source, archive, {});
  const names = (await readArchive(archive)).map((e) => e.name);
  assert.ok(!names.some((n) => n.startsWith("lost+found")), "never lost+found");
  assert.ok(!names.some((n) => /\.(tmp|lock)$/.test(n)), "never a .tmp or .lock file");
  assert.ok(names.includes("library/library.json"));
});

test("C4: a missing archive is refused with its reason, never an uncaught stream error", async (t) => {
  const base = tmp(t);
  const target = path.join(base, "restored");
  await assert.rejects(importData(path.join(base, "nope.tar.gz"), target), /nope\.tar\.gz: no such archive/);
  const cli = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-import.mjs"), path.join(base, "nope.tar.gz")], { env: { PATH: process.env.PATH, FM_DATA_DIR: target }, encoding: "utf8" });
  assert.equal(cli.status, 1, cli.stderr);
  assert.match(cli.stderr, /^data:import: .*no such archive/m);
  assert.ok(!fs.existsSync(target) || fs.readdirSync(target).length === 0, "nothing written");
});

// The deploy's backup (#584): `npm run data:backup -- <short sha>` exports to a temporary file outside the volume, moves
// it to FM_DATA_DIR/backups/pre-<sha>.tar.gz (600) and keeps the newest 5 (none older than 14 days, the archive
// holding security events); an export never carries those archives.
test("#584: data:backup writes backups/pre-<sha>.tar.gz at 600, keeps the newest 5 and exports leave them out", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const backups = path.join(source, "backups");
  fs.mkdirSync(backups, { recursive: true });
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const old = path.join(backups, `pre-000000${i}.tar.gz`);
    fs.writeFileSync(old, "old");
    fs.utimesSync(old, new Date(now - (10 - i) * 3600e3), new Date(now - (10 - i) * 3600e3));
  }
  // A month-old one goes even while fewer than 5 are newer; the daily database copies are not its business.
  fs.writeFileSync(path.join(backups, "diluxone-2026-12-01-030000.db"), "daily");
  const run = (sha: string) => spawnSync(process.execPath, [path.join(ROOT, "scripts/data-backup.mjs"), sha], { env: { PATH: process.env.PATH, FM_DATA_DIR: source }, encoding: "utf8" });
  const r = run("bbbbbbb");
  assert.equal(r.status, 0, r.stderr);
  const kept = fs.readdirSync(backups).filter((f) => f.startsWith("pre-")).sort();
  assert.deepEqual(kept, ["pre-0000001.tar.gz", "pre-0000002.tar.gz", "pre-0000003.tar.gz", "pre-0000004.tar.gz", "pre-bbbbbbb.tar.gz"]);
  assert.ok(fs.existsSync(path.join(backups, "diluxone-2026-12-01-030000.db")));
  const file = path.join(backups, "pre-bbbbbbb.tar.gz");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const names = (await readArchive(file)).map((e) => e.name);
  assert.ok(names.includes("diluxone.db"));
  assert.ok(!names.some((n) => /^backups\/pre-/.test(n)), "never nests the earlier archives");
  assert.ok(!names.includes("backups/diluxone-2026-12-01-030000.db"), "the daily copies stay out of a pre-deploy archive");
  // A bad sha writes nothing; a backup of the same sha again replaces it.
  assert.equal(run("../x").status, 2);
  assert.equal(run("bbbbbbb").status, 0);
  assert.equal(fs.readdirSync(backups).filter((f) => f.startsWith("pre-")).length, 5);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["data:backup"], "node scripts/data-backup.mjs");
});

test("#584: a pre-deploy backup older than 14 days is removed even when fewer than 5 are kept", (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const backups = path.join(source, "backups");
  fs.mkdirSync(backups, { recursive: true });
  const old = path.join(backups, "pre-1234567.tar.gz");
  fs.writeFileSync(old, "old");
  const month = new Date(Date.now() - 31 * 86400e3);
  fs.utimesSync(old, month, month);
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-backup.mjs"), "abcdef0"], { env: { PATH: process.env.PATH, FM_DATA_DIR: source }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(backups).sort(), ["pre-abcdef0.tar.gz"]);
});

// The pre-deploy archives hold security events (handles, channel ids, excerpts: 30 days at most, backups included), so
// they follow the daily copies' rule: the export prunes the events older than 15 days inside the archive, an archive
// lives 14 days at most, and the controller's daily job expires them too, so a quiet main keeps none past its time.
const DAY = 86_400_000;
const aged = (file: string, days: number, now = Date.now()) => {
  const at = new Date(now - days * DAY);
  fs.utimesSync(file, at, at);
};

test("#584: the pre-deploy archive keeps no security event older than 15 days, so none is past 30 while it lives", async (t) => {
  assert.equal(PRE_DEPLOY_SECURITY_DAYS, 15);
  const base = tmp(t);
  const source = path.join(base, "volume");
  const { storage } = volume(source);
  const now = Date.now();
  for (const days of [29, 16, 14, 1]) storage.security.record({ at: now - days * DAY, type: "injection", author: `@viejo${days}`, channel: `UC${days}`, excerpt: "ignorá" });
  storage.close();
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-backup.mjs"), "abcdef0"], { env: { PATH: process.env.PATH, FM_DATA_DIR: source }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const restored = path.join(base, "restored");
  await importData(path.join(source, "backups", "pre-abcdef0.tar.gz"), restored);
  const db = new Database(path.join(restored, "diluxone.db"), { readonly: true });
  try {
    const authors = (db.prepare("SELECT author FROM security_events ORDER BY at").all() as { author: string }[]).map((e) => e.author);
    assert.deepEqual(authors, ["@viejo14", "@viejo1"]);
  } finally {
    db.close();
  }
  // The live log keeps its own 30 days: only the archive's copy was pruned; a plain export carries the whole log.
  const live = Storage.open(path.join(source, "diluxone.db"));
  try {
    assert.equal((live.db.prepare("SELECT COUNT(*) AS n FROM security_events").get() as { n: number }).n, 4);
  } finally {
    live.close();
  }
  await exportData(source, path.join(base, "move.tar.gz"), {});
  const moved = path.join(base, "moved");
  await importData(path.join(base, "move.tar.gz"), moved);
  const all = new Database(path.join(moved, "diluxone.db"), { readonly: true });
  try {
    assert.equal((all.prepare("SELECT COUNT(*) AS n FROM security_events").get() as { n: number }).n, 4);
  } finally {
    all.close();
  }
});

// A daily copy keeps up to 30 − backupsKept days of events and lives backupsKept days; inside an archive that lives 14
// more days its events would outlive 30, so the pre-deploy archive leaves the daily copies out (the live database's
// pruned copy is the rollback's data); a move to another host still carries them.
test("#584: the pre-deploy archive leaves out the daily copies, so their old security events never ride in it", async (t) => {
  const base = tmp(t);
  const source = path.join(base, "volume");
  volume(source).storage.close();
  const backups = path.join(source, "backups");
  fs.mkdirSync(backups, { recursive: true });
  const daily = Storage.open(path.join(backups, "diluxone-2026-12-09-030000.db"));
  daily.security.record({ at: Date.now() - 29 * DAY, type: "injection", author: "@viejo29", channel: "UC29", excerpt: "ignorá" });
  daily.close();
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/data-backup.mjs"), "abcdef0"], { env: { PATH: process.env.PATH, FM_DATA_DIR: source }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const entries = await readArchive(path.join(backups, "pre-abcdef0.tar.gz"));
  assert.ok(!entries.some((e) => /^backups\/diluxone-/.test(e.name)), "no daily copy in the archive");
  const restored = path.join(base, "restored");
  await importData(path.join(backups, "pre-abcdef0.tar.gz"), restored);
  const found = spawnSync("grep", ["-rl", "@viejo29", restored], { encoding: "utf8" });
  assert.equal(found.stdout, "", "the 29-day-old event is nowhere in the archive");
  assert.ok(fs.existsSync(path.join(backups, "diluxone-2026-12-09-030000.db")), "the daily copy itself stays on the volume");
  await exportData(source, path.join(base, "move.tar.gz"), {});
  const moved = (await readArchive(path.join(base, "move.tar.gz"))).map((e) => e.name);
  assert.ok(moved.includes("backups/diluxone-2026-12-09-030000.db"), "a move still carries the daily copies");
});

test("#584: expirePreDeployBackups drops archives past 14 days or the newest 5 and stale temps, nothing else", (t) => {
  const dir = tmp(t);
  const now = Date.now();
  const files: Record<string, number> = {
    "pre-0000001.tar.gz": 15, // too old
    "pre-0000002.tar.gz": 13,
    "pre-0000003.tar.gz": 5,
    "pre-0000004.tar.gz": 4,
    "pre-0000005.tar.gz": 3,
    "pre-0000006.tar.gz": 2,
    "pre-0000007.tar.gz": 1,
    ".pre-0000008.tar.gz.tmp": 1, // a crashed run's
    ".pre-0000009.tar.gz.tmp": 0, // a write in progress
    "diluxone-2026-12-01-030000.db": 40, // the daily copies are Storage's
    "notes.txt": 40,
  };
  for (const [f, days] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, f), "x");
    aged(path.join(dir, f), days, now);
  }
  assert.equal(expirePreDeployBackups(dir, now), 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    ".pre-0000009.tar.gz.tmp",
    "diluxone-2026-12-01-030000.db",
    "notes.txt",
    "pre-0000003.tar.gz",
    "pre-0000004.tar.gz",
    "pre-0000005.tar.gz",
    "pre-0000006.tar.gz",
    "pre-0000007.tar.gz",
  ]);
  // The one just written stays even when it would be past the newest 5; a missing folder is nothing to do.
  assert.equal(expirePreDeployBackups(dir, now + 20 * DAY, "pre-0000007.tar.gz"), 5); // 4 archives and the temp, now old
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith("pre-")), ["pre-0000007.tar.gz"]);
  assert.equal(expirePreDeployBackups(path.join(dir, "none")), 0);
});

test("#584: with no deploy running, the controller's daily job removes a 31-day-old pre-deploy archive", async (t) => {
  const dir = tmp(t);
  const backups = path.join(dir, "backups");
  fs.mkdirSync(backups);
  const old = path.join(backups, "pre-1234567.tar.gz");
  const fresh = path.join(backups, "pre-89abcde.tar.gz");
  fs.writeFileSync(old, "old");
  fs.writeFileSync(fresh, "fresh");
  aged(old, 31);
  aged(fresh, 1);
  const storage = Storage.open(path.join(dir, "diluxone.db"));
  const chat = new SimulatedChat();
  const lines: string[] = [];
  const brain = async () => ({ ok: false as const, durationMs: 0, errors: ["off"] });
  const controller = await startController({ chat, sink: chat, brain: brain as any, wsPort: 0, weather: false, log: (l: string) => lines.push(l), settings: new SettingsStore({}), storage });
  try {
    assert.ok(!fs.existsSync(old), "the 31-day-old archive is gone");
    assert.ok(fs.existsSync(fresh), "a recent one stays");
    assert.ok(lines.some((l) => JSON.parse(l).preDeployExpired === 1));
  } finally {
    controller.close();
    storage.close();
  }
});
