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
import { Library, mp3Info, parseTrackName } from "../controller/library.ts";
import { fakeFfmpeg, mp3Bytes } from "./helpers/library-fixtures.mjs";
import { startTestDatabaseServer, type TestDatabaseServer } from "./helpers/pg-server.mts";

const run = promisify(execFile);
const ROOT = path.join(import.meta.dirname, "..");

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-import-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The records the CLI opens (#594): one throwaway PostgreSQL for the file, served from this process.
let dbServer: Promise<TestDatabaseServer> | null = null;
after(async () => {
  if (dbServer) await (await dbServer).close();
});

// Runs the CLI as `npm run library:import -- <folder>` does, with a fake ffmpeg first on the PATH.
async function importCli(folder: string, dataDir: string, bin: string) {
  dbServer ??= startTestDatabaseServer();
  const database = (await dbServer).env;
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

  const manifestFile = path.join(data, "library", "library.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  assert.equal(manifest.tracks.length, 1);
  const track = manifest.tracks[0];
  assert.equal(track.id, "cumbia-tranqui-01");
  assert.equal(track.genre, "cumbia");
  assert.equal(track.vibe, "tranqui");
  assert.equal(track.status, "pending");
  assert.equal(track.rating, null);
  assert.equal(track.file, "cumbia-tranqui/cumbia-tranqui-01.mp3");
  assert.ok(Math.abs(track.durationSeconds - (300 * 1152) / 44100) < 0.01);
  assert.equal(track.sha256, crypto.createHash("sha256").update(mp3).digest("hex"));
  assert.equal(track.loudnessLufs, -20.5);
  assert.equal(track.gainDb, 4.5); // −16 − (−20.5): applied at playback, the file stays as handed in
  assert.equal(track.bpm, 92);
  assert.equal(track.key, "A minor");
  assert.deepEqual(track.provenance, { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: "relaxed instrumental cumbia, accordion and guiro, warm bass", seed: 4242 });
  // The stored file is byte-identical to what was handed in.
  assert.deepEqual(fs.readFileSync(path.join(data, "library", track.file)), mp3);
  // The manifest passes its own schema when loaded.
  assert.equal(new Library({ dir: path.join(data, "library") }).get("cumbia-tranqui-01")?.status, "pending");

  const before = fs.readFileSync(manifestFile, "utf8");
  const second = await importCli(src, data, bin);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /cumbia-tranqui-01\.mp3: already in the library/);
  assert.equal(fs.readFileSync(manifestFile, "utf8"), before);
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
  const manifest = JSON.parse(fs.readFileSync(path.join(data, "library", "library.json"), "utf8"));
  assert.deepEqual(manifest.tracks.map((x: { id: string }) => x.id), ["pop-arriba-01"]);
  assert.equal(manifest.tracks[0].loudnessLufs, -14);
  assert.equal(manifest.tracks[0].gainDb, -2);
  assert.equal(fs.existsSync(path.join(data, "library", "rock-arriba")), false);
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
  const manifest = JSON.parse(fs.readFileSync(path.join(data, "library", "library.json"), "utf8"));
  const byId = new Map(manifest.tracks.map((x: { id: string }) => [x.id, x]));
  for (const g of NEW) {
    const track = byId.get(`${g}-arriba-01`) as { genre: string; vibe: string; status: string; file: string };
    assert.ok(track, g);
    assert.equal(track.genre, g);
    assert.equal(track.vibe, "arriba");
    assert.equal(track.status, "pending");
    assert.equal(track.file, `${g}-arriba/${g}-arriba-01.mp3`);
    assert.deepEqual(parseTrackName(`${g}-arriba-01.mp3`), { ok: true, id: `${g}-arriba-01`, genre: g, vibe: "arriba", bucket: `${g}-arriba` });
  }
});

test("the controller refuses a manifest that fails its schema", (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks: [{ id: "../../etc/passwd", status: "approved" }] }));
  assert.throws(() => new Library({ dir }), /library\.json/);
  fs.writeFileSync(path.join(dir, "library.json"), "{ not json");
  assert.throws(() => new Library({ dir }), /library\.json/);
});

test("an empty library loads with no tracks, and the same file under a new name is a no-op", async (t) => {
  const dir = tmp(t);
  const lib = new Library({ dir: path.join(dir, "library") });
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
  const lib = new Library({ dir: path.join(dir, "library") });
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "reggae-arriba-01.mp3"), mp3Bytes(40));
  const { importFolder } = await import("../controller/library.ts");
  const result = await importFolder(src, lib, { measureLoudness: async () => { throw new Error("ffmpeg not found"); } });
  assert.deepEqual(result.refused, [{ file: "reggae-arriba-01.mp3", reason: "loudness not measured (ffmpeg not found)" }]);
  assert.deepEqual(lib.tracks(), []);
});
