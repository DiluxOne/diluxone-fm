// Moving the radio to another host (#504): `npm run data:export -- <file>` writes one archive of the data volume, with a
// consistent copy of the database taken while it writes, and `npm run data:import -- <file>` restores it into an
// empty folder. The archive never holds a secret.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportData, importData, readArchive } from "../controller/data-archive.ts";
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
