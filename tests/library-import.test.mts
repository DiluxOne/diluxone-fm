// The library's import (#485, C1): `npm run library:import -- <folder>` copies every `<genre>-<vibe>-NN.mp3` (with
// its optional sidecar) into FM_DATA_DIR/library as pending, with its duration, sha256, loudness and provenance;
// a second import of the same folder changes nothing, and a file whose genre or vibe is not in the catalog, whose
// prompt names an artist, or that is not an MP3 is refused with the reason. It never deletes anything.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { memoryBlobStore } from "../controller/blob-store.ts";
import { mp3Info, parseTrackName } from "../controller/library.ts";
import { Storage } from "../controller/storage.ts";
import { LibraryRepo } from "../controller/store/repos.ts";
import { fakeFfmpeg, mp3Bytes } from "./helpers/library-fixtures.mjs";
import { openTestLibrary } from "./helpers/library-db.mts";
import { startTestDatabaseServer, type TestDatabaseServer } from "./helpers/pg-server.mts";

const run = promisify(execFile);
const ROOT = path.join(import.meta.dirname, "..");

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-import-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The records the CLI opens (#594, #596: the library's rows too): one throwaway PostgreSQL per data folder, served
// from this process.
const servers = new Map<string, Promise<TestDatabaseServer>>();
after(async () => {
  for (const s of servers.values()) await (await s).close();
});
function serverFor(dataDir: string): Promise<TestDatabaseServer> {
  if (!servers.has(dataDir)) servers.set(dataDir, startTestDatabaseServer());
  return servers.get(dataDir)!;
}

// The library's rows as the station sees them, in the database the CLI wrote.
async function rowsOf(dataDir: string) {
  const storage = await Storage.connect((await serverFor(dataDir)).env);
  try {
    return await new LibraryRepo(storage.db).view(storage.station);
  } finally {
    await storage.close();
  }
}

// Runs the CLI as `npm run library:import -- <folder>` does, with a fake ffmpeg first on the PATH.
async function importCli(folder: string, dataDir: string, bin: string) {
  const database = (await serverFor(dataDir)).env;
  try {
    const r = await run(process.execPath, [path.join(ROOT, "scripts/library-import.mjs"), folder], {
      env: { ...process.env, ...database, FM_DATA_DIR: dataDir, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

test("the package runs the import as library:import", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["library:import"], "node scripts/library-import.mjs");
});

test("a track's name gives its genre, vibe, bucket and id; anything else is refused with the reason", () => {
  assert.deepEqual(parseTrackName("cumbia-tranqui-01.mp3"), { ok: true, id: "cumbia-tranqui-01", genre: "cumbia", vibe: "tranqui", bucket: "cumbia-tranqui" });
  assert.deepEqual(parseTrackName("jazz-de-noche-12.mp3"), { ok: true, id: "jazz-de-noche-12", genre: "jazz", vibe: "de noche", bucket: "jazz-de-noche" });
  assert.deepEqual(parseTrackName("cumbia-villera-arriba-03.mp3"), { ok: true, id: "cumbia-villera-arriba-03", genre: "cumbia/villera", vibe: "arriba", bucket: "cumbia-villera-arriba" });
  assert.match((parseTrackName("polka-tranqui-01.mp3") as { reason: string }).reason, /genre "polka" is not in the catalog/);
  assert.match((parseTrackName("cumbia-triste-01.mp3") as { reason: string }).reason, /vibe/);
  assert.match((parseTrackName("cumbia-tranqui.mp3") as { reason: string }).reason, /<genre>-<vibe>-NN\.mp3/);
  assert.match((parseTrackName("cumbia-tranqui-01.wav") as { reason: string }).reason, /<genre>-<vibe>-NN\.mp3/);
});

test("the MP3 parser reads the duration from the frames, and refuses what is not an MP3", () => {
  const info = mp3Info(mp3Bytes(200));
  assert.equal(info.ok, true);
  assert.ok(Math.abs((info as { durationSeconds: number }).durationSeconds - (200 * 1152) / 44100) < 0.01);
  // An ID3 tag before the frames is skipped.
  const tagged = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 10]), Buffer.alloc(10), mp3Bytes(100)]);
  assert.ok(Math.abs((mp3Info(tagged) as { durationSeconds: number }).durationSeconds - (100 * 1152) / 44100) < 0.01);
  assert.equal(mp3Info(Buffer.from("RIFF....WAVEfmt not an mp3 at all")).ok, false);
  assert.equal(mp3Info(Buffer.alloc(0)).ok, false);
});

test("C1: an import adds the track as pending with duration, sha256, loudness and provenance; a second changes nothing", async (t) => {
  const dir = tmp(t);
  const src = path.join(dir, "handed");
  const data = path.join(dir, "data");
  const bin = fakeFfmpeg(path.join(dir, "bin"), -20.5);
  fs.mkdirSync(src);
  const mp3 = mp3Bytes(300);
  fs.writeFileSync(path.join(src, "cumbia-tranqui-01.mp3"), mp3);
  fs.writeFileSync(
    path.join(src, "cumbia-tranqui-01.json"),
    JSON.stringify({ prompt: "relaxed instrumental cumbia, accordion and guiro, warm bass", bpm: 92, key: "A minor", seed: 4242, tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14" }),
  );

  const first = await importCli(src, data, bin);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /cumbia-tranqui-01\.mp3: added/);

  const rows = await rowsOf(data);
  assert.equal(rows.length, 1);
  const track = rows[0];
  assert.equal(track.id, "cumbia-tranqui-01");
  assert.equal(track.genre, "cumbia");
  assert.equal(track.vibe, "tranqui");
  assert.equal(track.status, "pending");
  assert.equal(track.rating, null);
  assert.equal(track.sizeBytes, mp3.length);
  assert.ok(Math.abs(track.durationSeconds - (300 * 1152) / 44100) < 0.01);
  assert.equal(track.sha256, crypto.createHash("sha256").update(mp3).digest("hex"));
  assert.equal(track.loudnessLufs, -20.5);
  assert.equal(track.gainDb, 4.5); // −16 − (−20.5): applied at playback, the file stays as handed in
  assert.equal(track.bpm, 92);
  assert.equal(track.key, "A minor");
  assert.deepEqual(track.provenance, { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: "relaxed instrumental cumbia, accordion and guiro, warm bass", seed: 4242 });
  // The stored file is byte-identical to what was handed in, named by its content in the flat folder (#596).
  assert.deepEqual(fs.readdirSync(path.join(data, "library")), [`${track.sha256}.mp3`]);
  assert.deepEqual(fs.readFileSync(path.join(data, "library", `${track.sha256}.mp3`)), mp3);

  const before = JSON.stringify(await rowsOf(data));
  const second = await importCli(src, data, bin);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /cumbia-tranqui-01\.mp3: already in the library/);
  assert.equal(JSON.stringify(await rowsOf(data)), before);
  assert.equal(fs.readdirSync(path.join(data, "library")).length, 1);
  // Nothing handed in was deleted.
  assert.deepEqual(fs.readdirSync(src).sort(), ["cumbia-tranqui-01.json", "cumbia-tranqui-01.mp3"]);
});

test("C1: a genre outside the catalog, an artist in the prompt or a file that is not an MP3 is refused with the reason", async (t) => {
  const dir = tmp(t);
  const src = path.join(dir, "handed");
  const data = path.join(dir, "data");
  const bin = fakeFfmpeg(path.join(dir, "bin"), -14);
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "polka-tranqui-01.mp3"), mp3Bytes(50));
  fs.writeFileSync(path.join(src, "rock-arriba-01.mp3"), mp3Bytes(50));
  fs.writeFileSync(path.join(src, "rock-arriba-01.json"), JSON.stringify({ prompt: "rock nacional in the style of Calamaro" }));
  fs.writeFileSync(path.join(src, "jazz-tranqui-01.mp3"), Buffer.from("this is a text file, not audio"));
  fs.writeFileSync(path.join(src, "pop-arriba-01.mp3"), mp3Bytes(80));

  const r = await importCli(src, data, bin);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /polka-tranqui-01\.mp3: refused: genre "polka" is not in the catalog/);
  assert.match(r.stderr, /rock-arriba-01\.mp3: refused: the prompt names an artist/);
  assert.match(r.stderr, /jazz-tranqui-01\.mp3: refused: not an MP3/);
  // The prompt itself is never printed, nor the artist it names.
  assert.doesNotMatch(r.stdout + r.stderr, /Calamaro/i);
  // The good one still goes in; the refused ones do not.
  const rows = await rowsOf(data);
  assert.deepEqual(rows.map((x) => x.id), ["pop-arriba-01"]);
  assert.equal(rows[0].loudnessLufs, -14);
  assert.equal(rows[0].gainDb, -2);
  assert.deepEqual(fs.readdirSync(path.join(data, "library")), [`${rows[0].sha256}.mp3`]);
});

test("C1 (#575): one MP3 of each library-only genre goes in as pending in its own bucket, none refused", async (t) => {
  const dir = tmp(t);
  const src = path.join(dir, "handed");
  const data = path.join(dir, "data");
  const bin = fakeFfmpeg(path.join(dir, "bin"), -16);
  fs.mkdirSync(src);
  const NEW = ["reggaeton", "salsa", "bachata", "disco"];
  // Each its own bytes: the same file twice is one track.
  NEW.forEach((g, i) => fs.writeFileSync(path.join(src, `${g}-arriba-01.mp3`), mp3Bytes(60 + i * 10)));

  const r = await importCli(src, data, bin);
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /refused/);
  for (const g of NEW) assert.match(r.stdout, new RegExp(`${g}-arriba-01\\.mp3: added`));
  const byId = new Map((await rowsOf(data)).map((x) => [x.id, x]));
  for (const g of NEW) {
    const track = byId.get(`${g}-arriba-01`)!;
    assert.ok(track, g);
    assert.equal(track.genre, g);
    assert.equal(track.vibe, "arriba");
    assert.equal(track.status, "pending");
    assert.ok(fs.existsSync(path.join(data, "library", `${track.sha256}.mp3`)), g);
    assert.deepEqual(parseTrackName(`${g}-arriba-01.mp3`), { ok: true, id: `${g}-arriba-01`, genre: g, vibe: "arriba", bucket: `${g}-arriba` });
  }
});

test("the database refuses a track that breaks the old manifest's rules (#596: its constraints)", async (t) => {
  const dir = tmp(t);
  const lib = await openTestLibrary(path.join(dir, "library"));
  const repo = new LibraryRepo(lib.db);
  const good = (await import("./helpers/library-fixtures.mjs")).libraryTrack("cumbia-tranqui-01", { status: "pending" });
  const { file: _, ...row } = { ...good, sizeBytes: 100 };
  for (const [label, bad] of [
    ["a path as id", { ...row, id: "../../etc/passwd" }],
    ["a sha256 that is not one", { ...row, sha256: "x".repeat(64) }],
    ["a vibe outside the catalog", { ...row, vibe: "triste" }],
    ["a rating over 5", { ...row, rating: 6 }],
    ["a duration of 0", { ...row, durationSeconds: 0 }],
  ] as const) {
    await assert.rejects(repo.insert(bad as never, null), undefined, label);
  }
  assert.equal(await repo.count(), 0);
});

test("an empty library loads with no tracks, and the same file under a new name is a no-op", async (t) => {
  const dir = tmp(t);
  const lib = await openTestLibrary(path.join(dir, "library"));
  assert.deepEqual(lib.tracks(), []);
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  const mp3 = mp3Bytes(40);
  fs.writeFileSync(path.join(src, "lofi-tranqui-01.mp3"), mp3);
  fs.writeFileSync(path.join(src, "lofi-tranqui-02.mp3"), mp3);
  const { importFolder } = await import("../controller/library.ts");
  const result = await importFolder(src, lib, { measureLoudness: async () => -16, now: () => Date.parse("2026-12-16T12:00:00Z") });
  assert.deepEqual(result.added, ["lofi-tranqui-01.mp3"]);
  assert.deepEqual(result.skipped, ["lofi-tranqui-02.mp3"]);
  assert.deepEqual(result.refused, []);
  assert.equal(lib.get("lofi-tranqui-01")?.gainDb, 0);
  assert.equal(lib.get("lofi-tranqui-01")?.importedAt, "2026-12-16T12:00:00.000Z");
});

test("a loudness ffmpeg cannot measure refuses the file with the reason", async (t) => {
  const dir = tmp(t);
  const lib = await openTestLibrary(path.join(dir, "library"));
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "reggae-arriba-01.mp3"), mp3Bytes(40));
  const { importFolder } = await import("../controller/library.ts");
  const result = await importFolder(src, lib, { measureLoudness: async () => { throw new Error("ffmpeg not found"); } });
  assert.deepEqual(result.refused, [{ file: "reggae-arriba-01.mp3", reason: "loudness not measured (ffmpeg not found)" }]);
  assert.deepEqual(lib.tracks(), []);
});

test("#596: the import uploads each new file to the library container before its row, and skips a blob already there", async (t) => {
  const dir = tmp(t);
  const lib = await openTestLibrary(path.join(dir, "library"));
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "pop-tranqui-01.mp3"), mp3Bytes(40));
  fs.writeFileSync(path.join(src, "pop-tranqui-02.mp3"), mp3Bytes(41));
  const blobs = memoryBlobStore();
  const sha2 = crypto.createHash("sha256").update(mp3Bytes(41)).digest("hex");
  await blobs.upload("library", `${sha2}.mp3`, Buffer.from("already there"));
  const { importFolder } = await import("../controller/library.ts");
  const result = await importFolder(src, lib, { measureLoudness: async () => -16, blobs });
  assert.deepEqual(result.added, ["pop-tranqui-01.mp3", "pop-tranqui-02.mp3"]);
  const sha1 = lib.get("pop-tranqui-01")!.sha256;
  assert.deepEqual(blobs.containers.get("library")!.get(`${sha1}.mp3`), mp3Bytes(40));
  assert.equal(blobs.containers.get("library")!.get(`${sha2}.mp3`)!.toString(), "already there", "a blob of that name is not uploaded again");
  // Storage that refuses the file: the track is refused, no row.
  fs.writeFileSync(path.join(src, "pop-tranqui-03.mp3"), mp3Bytes(42));
  const down = { ...memoryBlobStore(), exists: async () => false, upload: async () => { throw new Error("down"); } };
  const r = await importFolder(src, lib, { measureLoudness: async () => -16, blobs: down });
  assert.deepEqual(r.refused.map((x) => x.file), ["pop-tranqui-03.mp3"]);
  assert.equal(lib.get("pop-tranqui-03"), null);
});
