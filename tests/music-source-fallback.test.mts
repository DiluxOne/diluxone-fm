// Never silence (#569, C7): with "Temas ya creados" and no track the library can play, a track is composed as today,
// and the status Administración reads says why: "no_approved" (No hay temas aprobados), "files_missing" (Faltan los
// archivos de los temas) or "library_error" (La biblioteca no se pudo leer).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Library, libraryHealth } from "../controller/library.ts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTracks, sourceRadio } from "./helpers/music-source-radio.mts";
import { openTestDb } from "./helpers/pg.mts";

// The library's files gone (#596: <sha256>.mp3 in the flat folder), the rows still there.
const removeFiles = (dir: string) => {
  for (const entry of fs.readdirSync(dir)) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
};

test("C7: libraryHealth names why nothing can play, and null when one approved track has its file", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fm-source-health-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  assert.equal(libraryHealth(undefined), "library_error");
  const none = await openTestLibrary(path.join(tmp, "a"), [libraryTrack("pop-arriba-01", { status: "pending" }), libraryTrack("pop-arriba-02", { status: "discarded" })]);
  assert.equal(libraryHealth(none), "no_approved");
  const dir = path.join(tmp, "b");
  const library = await openTestLibrary(dir, libraryTracks(["pop"], ["arriba"], 2));
  assert.equal(libraryHealth(library), null);
  removeFiles(dir);
  assert.equal(libraryHealth(library), "files_missing");
  // A database whose library cannot be read (no library tables) is refused: no track until it answers.
  const broken = await Library.open({ dir, db: await openTestDb(), station: "mar-de-ajo" });
  assert.equal(libraryHealth(broken), "library_error");
});

const cases: [string, Parameters<typeof sourceRadio>[1]][] = [
  ["no_approved", { tracks: libraryTracks(["cumbia", "rock", "pop"], ["arriba", "tranqui"], 6, { status: "pending" }) }],
  [
    "files_missing",
    {
      library: async (dir, tracks) => {
        const library = await openTestLibrary(dir, tracks);
        removeFiles(dir);
        return library;
      },
    },
  ],
  ["library_error", { library: async () => undefined }],
];

for (const [reason, options] of cases) {
  test(`C7: with Temas ya creados and ${reason}, a track is composed and the status says why`, async (t) => {
    const radio = await sourceRadio(t, options);
    assert.ok(radio.calls.length >= 1, "the composer wrote the track");
    assert.ok(radio.of("track_sheet").length >= 1, "a composed sheet went on air: never silence");
    assert.equal(radio.of("library_track").length, 0);
    const source = radio.controller.musicSource();
    assert.deepEqual(source, { setting: "library", playing: "composed", title: radio.of("track").at(-1).title, reason });
  });
}

// An approval counts from the next hour or block (#561's cache of what the library plays), as before.
test("C7: once a track can be played again, the next block plays the library and the reason goes", async (t) => {
  const radio = await sourceRadio(t, { tracks: libraryTracks(["pop"], ["arriba", "tranqui"], 3, { status: "pending" }) });
  assert.equal(radio.controller.musicSource().reason, "no_approved");
  await radio.library!.setStatusMany(radio.library!.tracks().map((x) => x.id), "approved");
  await radio.clock.advance(30 * 60_000);
  assert.match(radio.of("library_track").at(-1)?.id ?? "", /^pop-/);
  assert.deepEqual([radio.controller.musicSource().playing, radio.controller.musicSource().reason], ["library", null]);
});
