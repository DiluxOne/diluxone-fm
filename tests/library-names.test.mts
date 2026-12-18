// Library track names (#501, C1): each manifest entry may carry a `name`, a short original title of 1 to 40
// characters, unique in the library (case and accents ignored), that passes the screen line's checks
// (`screenTextProblem`, which runs `artistNamedIn`) and is not the title of a known song. The schema, the loader
// (`Library#read`), every write (`update()`) and `rename()` refuse anything else.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/library.schema.json" with { type: "json" };
import { namesSong } from "../controller/artists.ts";
import { Library, openLibrary, trackNameProblem } from "../controller/library.ts";
import { libraryTrack, writeLibrary } from "./helpers/library-fixtures.mjs";

const checkManifest = new Ajv2020({ allErrors: false }).compile(schema);

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-names-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const named = (id: string, name?: string) => ({ ...libraryTrack(id), ...(name !== undefined && { name }) });
const manifest = (...tracks: object[]) => ({ version: 1, tracks });

test("C1: the schema takes a name of 1 to 40 characters and refuses an empty, longer, padded or control one", () => {
  assert.equal(checkManifest(manifest(named("pop-tranqui-01", "Brisa en la rambla"))), true);
  assert.equal(checkManifest(manifest(named("pop-tranqui-01", "B"))), true);
  assert.equal(checkManifest(manifest(named("pop-tranqui-01", "x".repeat(40)))), true);
  assert.equal(checkManifest(manifest(named("pop-tranqui-01"))), true, "the name is optional");
  for (const bad of ["", "x".repeat(41), " Brisa", "Brisa ", "Brisa\nen la rambla", "Brisa\u0007"]) {
    assert.equal(checkManifest(manifest(named("pop-tranqui-01", bad))), false, JSON.stringify(bad));
  }
});

test("C1: trackNameProblem accepts an original name and gives the reason for each kind of bad one", () => {
  assert.equal(trackNameProblem("Brisa en la rambla", []), null);
  assert.equal(trackNameProblem("Médanos al atardecer", ["Brisa en la rambla"]), null);
  assert.match(trackNameProblem("", []) as string, /empty/);
  assert.match(trackNameProblem("   ", []) as string, /empty/);
  assert.match(trackNameProblem("x".repeat(41), []) as string, /40/);
  assert.match(trackNameProblem(" Brisa", []) as string, /spaces|control/);
  assert.match(trackNameProblem("Brisa\tsur", []) as string, /control/);
  assert.match(trackNameProblem(42 as unknown as string, []) as string, /text/);
  // A duplicate, case and accents ignored.
  assert.match(trackNameProblem("BRISA EN LA RAMBLÁ", ["Brisa en la rambla"]) as string, /already/);
  // The screen line's checks: a link, an artist (artistNamedIn), a promotion.
  assert.match(trackNameProblem("Ola punto com", []) as string, /link/);
  assert.match(trackNameProblem("brisa.com", []) as string, /link/);
  assert.match(trackNameProblem("Atardecer con Soda Stereo", []) as string, /names/);
  assert.match(trackNameProblem("Suscribite a la ola", []) as string, /promotes/);
  // A known song: equal to a title, or holding one of two words or more.
  assert.match(trackNameProblem("Paisaje", []) as string, /song/);
  assert.match(trackNameProblem("Amor amarillo en la costa", []) as string, /song/);
  assert.equal(trackNameProblem("Paisaje de médanos", []), null, "a one-word title only counts as the whole name");
});

test("C1: namesSong finds a known song's title, folded, and nothing in an original name", () => {
  assert.equal(namesSong("Té para tres"), true);
  assert.equal(namesSong("te para tres en la costa"), true);
  assert.equal(namesSong("FLACA"), true);
  assert.equal(namesSong("Brisa en la rambla"), false);
  assert.equal(namesSong(""), false);
});

test("C1: the loader reads valid names and refuses a manifest with a long, duplicate, artist or link name", (t) => {
  const ok = writeLibrary(path.join(tmp(t), "ok"), [named("pop-tranqui-01", "Brisa en la rambla"), named("pop-tranqui-02"), named("rock-arriba-01", "x".repeat(40))]);
  const library = new Library({ dir: ok });
  assert.equal(library.get("pop-tranqui-01")?.name, "Brisa en la rambla");
  assert.equal(library.get("pop-tranqui-02")?.name, undefined);

  const cases: [string, object[], RegExp][] = [
    ["long", [named("pop-tranqui-01", "x".repeat(41))], /name/],
    ["duplicate", [named("pop-tranqui-01", "Brisa en la rambla"), named("rock-arriba-01", "brisa en la rámbla")], /already/],
    ["artist", [named("pop-tranqui-01", "Una de Soda Stereo")], /names/],
    ["link", [named("pop-tranqui-01", "olas.com")], /link/],
    ["promotion", [named("pop-tranqui-01", "Suscribite a la ola")], /promotes/],
    ["song", [named("pop-tranqui-01", "Persiana americana")], /song/],
  ];
  for (const [label, tracks, reason] of cases) {
    const dir = writeLibrary(path.join(tmp(t), label), tracks);
    assert.throws(() => new Library({ dir }), reason, label);
    const lines: string[] = [];
    assert.equal(openLibrary(dir, (l) => lines.push(l)), undefined, label);
    assert.match(lines.join("\n"), /refused/);
  }
});

test("C1: no write can store a bad or duplicate name, and rename checks, saves and never clears", (t) => {
  const dir = writeLibrary(tmp(t), [named("pop-tranqui-01", "Brisa en la rambla"), named("pop-tranqui-02")]);
  const library = new Library({ dir });
  const before = fs.readFileSync(path.join(dir, "library.json"), "utf8");
  assert.throws(() => library.update((m) => void ((m.tracks[1] as { name?: string }).name = "BRISA en la rambla")), RangeError);
  assert.throws(() => library.update((m) => void ((m.tracks[1] as { name?: string }).name = "Una de Soda Stereo")), RangeError);
  assert.equal(fs.readFileSync(path.join(dir, "library.json"), "utf8"), before);

  assert.throws(() => library.rename("pop-tranqui-02", "Brisa en la rambla"), (e: Error) => e instanceof RangeError && /already/.test(e.message));
  assert.throws(() => library.rename("pop-tranqui-02", "x".repeat(41)), RangeError);
  assert.throws(() => library.rename("pop-tranqui-02", ""), RangeError);
  assert.throws(() => library.rename("pop-tranqui-01", null), RangeError, "a name is never cleared");
  assert.equal(fs.readFileSync(path.join(dir, "library.json"), "utf8"), before);

  assert.equal(library.rename("pop-tranqui-09", "Médanos"), null);
  const r = library.rename("pop-tranqui-02", "  Médanos al sol  ");
  assert.equal(r?.old, null);
  assert.equal(r?.track.name, "Médanos al sol");
  // Its own name again (or its case changed) is not a duplicate of itself.
  assert.equal(library.rename("pop-tranqui-01", "brisa en la rambla")?.old, "Brisa en la rambla");
  assert.equal(new Library({ dir }).get("pop-tranqui-01")?.name, "brisa en la rambla");
});
