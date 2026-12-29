// Library track names (#501, C1): each track may carry a `name`, a short original title of 1 to 40 characters, unique
// in the library (case and accents ignored), that passes the screen line's checks (`screenTextProblem`, which runs
// `artistNamedIn`) and is not the title of a known song. The old manifest's schema (read by library:migrate), the
// database's constraints (#596), every write (`add`, `nameUnnamed`) and `rename()` refuse anything else.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/library.schema.json" with { type: "json" };
import { namesSong } from "../controller/artists.ts";
import { trackNameProblem } from "../controller/library.ts";
import { LibraryRepo } from "../controller/store/repos.ts";
import { openTestLibrary, reopen } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";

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

test("C1 (#596): the library reads valid names from the database, and no write stores a long, duplicate, artist, link, promotion or song name", async (t) => {
  const library = await openTestLibrary(tmp(t), [named("pop-tranqui-01", "Brisa en la rambla"), named("pop-tranqui-02"), named("rock-arriba-01", "x".repeat(40))]);
  assert.equal(library.get("pop-tranqui-01")?.name, "Brisa en la rambla");
  assert.equal(library.get("pop-tranqui-02")?.name, undefined);

  const cases: [string, string, RegExp][] = [
    ["long", "x".repeat(41), /40/],
    ["duplicate", "brisa en la rámbla", /already/],
    ["artist", "Una de Soda Stereo", /names/],
    ["link", "olas.com", /link/],
    ["promotion", "Suscribite a la ola", /promotes/],
    ["song", "Persiana americana", /song/],
  ];
  for (const [label, name, reason] of cases) {
    await assert.rejects(library.rename("pop-tranqui-02", name), reason, label);
    const r = await library.nameUnnamed([["pop-tranqui-02", name]]);
    assert.deepEqual(r.named, [], label);
    assert.match(r.refused.get("pop-tranqui-02") ?? "", reason, label);
    const added = library.add({ ...libraryTrack("jazz-tranqui-01"), sizeBytes: 10, name } as never);
    if (label === "duplicate") {
      // A name another track holds is left for Claude: the track goes in unnamed.
      assert.equal(await added, true);
      assert.equal(library.get("jazz-tranqui-01")?.name, undefined);
    } else await assert.rejects(added, RangeError, label);
  }
  assert.equal((await reopen(library)).get("pop-tranqui-02")?.name, undefined);
  // The database itself refuses a duplicate folded name or a padded one (its constraints).
  const repo = new LibraryRepo(library.db);
  await assert.rejects(repo.rename("pop-tranqui-02", "Brisa en la rambla", "brisa en la rambla"));
  await assert.rejects(repo.rename("pop-tranqui-02", " Brisa", "brisa"));
});

test("C1: rename checks, saves and never clears", async (t) => {
  const library = await openTestLibrary(tmp(t), [named("pop-tranqui-01", "Brisa en la rambla"), named("pop-tranqui-02")]);
  await assert.rejects(library.rename("pop-tranqui-02", "Brisa en la rambla"), (e: Error) => e instanceof RangeError && /already/.test(e.message));
  await assert.rejects(library.rename("pop-tranqui-02", "x".repeat(41)), RangeError);
  await assert.rejects(library.rename("pop-tranqui-02", ""), RangeError);
  await assert.rejects(library.rename("pop-tranqui-01", null), RangeError, "a name is never cleared");
  assert.equal((await reopen(library)).get("pop-tranqui-02")?.name, undefined);

  assert.equal(await library.rename("pop-tranqui-09", "Médanos"), null);
  const r = await library.rename("pop-tranqui-02", "  Médanos al sol  ");
  assert.equal(r?.old, null);
  assert.equal(r?.track.name, "Médanos al sol");
  // Its own name again (or its case changed) is not a duplicate of itself.
  assert.equal((await library.rename("pop-tranqui-01", "brisa en la rambla"))?.old, "Brisa en la rambla");
  assert.equal((await reopen(library)).get("pop-tranqui-01")?.name, "brisa en la rambla");
});
