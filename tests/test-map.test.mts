// #568 C3: test-map.json covers every tracked file of the seven source folders and names only tests that exist, so a
// new file runs every suite until it is mapped and a renamed or deleted test cannot leave the map pointing nowhere.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mapGaps, SOURCE_DIRS } from "../scripts/build-test-map.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));
const files: string[] = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const exists = (f: string) => fs.existsSync(path.join(ROOT, f));

test("C3: every tracked file of the seven folders is in the map, and every test it names exists", () => {
  assert.deepEqual(SOURCE_DIRS, ["controller", "scene", "simulator", "site", "schema", "prompts", "presets"]);
  assert.ok(files.filter((f) => SOURCE_DIRS.includes(f.split("/")[0])).length > 300, "the folders' files are read");
  assert.deepEqual(mapGaps(map, files, exists), []);
});

test("C3: a file of the folders missing from the map, or a test the map names that does not exist, fails it", () => {
  const without = { ...map, entries: map.entries.filter((e: { glob: string }) => e.glob !== "controller/round.ts") };
  assert.deepEqual(mapGaps(without, files, exists), ["controller/round.ts is in no entry of the map"]);
  const added = [...files, "scene/brand-new.js"];
  assert.deepEqual(mapGaps(map, added, exists), ["scene/brand-new.js is in no entry of the map"]);
  const ghost = { ...map, entries: [{ glob: "scene/vote.js", unit: ["tests/ghost.test.js"], e2e: ["e2e/ghost.spec.ts"] }, ...map.entries] };
  assert.deepEqual(mapGaps(ghost, files, exists), [
    "scene/vote.js names tests/ghost.test.js, which does not exist",
    "scene/vote.js names e2e/ghost.spec.ts, which does not exist",
  ]);
  const smoke = { ...map, smoke: { unit: ["tests/ghost.test.js"], e2e: map.smoke.e2e } };
  assert.deepEqual(mapGaps(smoke, files, exists), ["smoke names tests/ghost.test.js, which does not exist"]);
  const silent = { ...map, entries: [{ glob: "scene/fonts/x.woff2", unit: [], e2e: [] }, ...map.entries] };
  assert.match(mapGaps(silent, files, exists).join("\n"), /scene\/fonts\/x\.woff2: an entry with no test says why/);
});
