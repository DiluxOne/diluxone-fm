// #568 C3: test-map.json covers every tracked file of the seven source folders and names only tests that exist, so a
// new file runs every suite until it is mapped and a renamed or deleted test cannot leave the map pointing nowhere.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { deriveEntries, mapGaps, SOURCE_DIRS, testReach } from "../scripts/build-test-map.mjs";
import { isDoc, selectTests, UNIT_TEST } from "../scripts/test-select.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "test-map.json"), "utf8"));
const files: string[] = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const exists = (f: string) => fs.existsSync(path.join(ROOT, f));

test("C3: every tracked file of the seven folders is in the map, and every test it names exists", () => {
  assert.deepEqual(SOURCE_DIRS, ["controller", "scene", "admin", "site", "schema", "prompts", "presets"]);
  for (const d of SOURCE_DIRS) assert.ok(files.some((f) => f.startsWith(`${d}/`)), `${d}/ is a folder of the repository`);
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

test("a document runs every unit test that reads it: those that name it and those that scan every document", () => {
  const docs = files.filter(isDoc);
  assert.ok(docs.length > 10 && docs.includes("AGENTS.md"), "the documents are read");
  const missing: string[] = [];
  const reach = [...testReach(files)].filter(([t]) => UNIT_TEST.test(t));
  for (const d of docs) {
    const { unit, e2e } = selectTests([d], map);
    for (const [t, loaded] of reach) if (loaded.has(d) && !unit.includes(t)) missing.push(`${d}: ${t} reads it (npm run test:map)`);
    if (d.startsWith("scene/samples/") || d.startsWith("scene/vendor/") || d.startsWith("site/public/fonts/")) continue; // its folder's hand entry
    assert.deepEqual(e2e, [], `${d} runs no E2E spec`);
  }
  assert.deepEqual(missing, []);
  for (const [d, tests] of Object.entries({
    "AGENTS.md": ["tests/beach-log.test.mts", "tests/docs-radio-name.test.js", "tests/e2e-flows.test.mts", "tests/infra.test.mts", "tests/overlay-styles.test.js", "tests/public-feed.test.mts", "tests/type-scale.test.js", "tests/validation.test.mts"],
    "README.md": ["tests/docs-radio-name.test.js", "tests/test-prerequisites.test.mts"],
    "docs/SPEC.md": ["tests/bench.test.mts", "tests/docs-radio-name.test.js", "tests/privacy-urls.test.js"],
    "infra/README.md": ["tests/docs-radio-name.test.js", "tests/infra.test.mts", "tests/tunnel.test.js"],
    "docs/security/audit-2026-10.md": ["tests/security-audit.test.js"],
    "docs/brand-new.md": ["tests/admin-folder.test.mts", "tests/docs-radio-name.test.js", "tests/privacy-urls.test.js"],
  })) {
    const { unit } = selectTests([d], map);
    for (const t of tests) assert.ok(unit.includes(t), `${d} runs ${t}`);
  }
  assert.ok(map.smoke.unit.includes("tests/test-map.test.mts"), "a change to a test that starts reading a document runs this check");
});

test("a document gets a derived entry beside the hand entries that match it, and a bare name reaches the folder named next to it", () => {
  const sources: Record<string, string> = {
    "tests/rules.test.js": 'read("AGENTS.md");\nread(path.join(ROOT, "fonts", "README.md"));\n',
    "AGENTS.md": "",
    "README.md": "",
    "docs/quiet.md": "",
    "site/fonts/README.md": "",
    "infra/README.md": "",
  };
  const hand = [
    { glob: "**/*.md", unit: ["tests/scan.test.js"], e2e: [], hand: true },
    { glob: "site/fonts/**", unit: ["tests/fonts.test.js"], e2e: [], hand: true },
  ];
  const readers = (glob: string) => ({ glob, unit: ["tests/rules.test.js"], e2e: [] });
  assert.deepEqual(deriveEntries(Object.keys(sources), hand, { readFile: (f: string) => sources[f] ?? "" }), [
    readers("AGENTS.md"),
    readers("README.md"),
    readers("site/fonts/README.md"),
  ]);
});

test("a test that names another test file in a string reads it as text, and does not load what that test loads", () => {
  const sources: Record<string, string> = {
    "tests/meta.test.mts": 'const spec = "e2e/a.spec.ts";\nimport "../scripts/run.mjs";\n',
    "e2e/a.spec.ts": 'import "./helpers/page.ts";\n',
    "e2e/helpers/page.ts": 'const css = "../../scene/a.css";\n',
    "scripts/run.mjs": "",
    "scene/a.css": "",
  };
  const reach = testReach(Object.keys(sources), { readFile: (f: string) => sources[f] });
  assert.deepEqual([...reach.get("tests/meta.test.mts")!].sort(), ["scripts/run.mjs"]);
  assert.deepEqual([...reach.get("e2e/a.spec.ts")!].sort(), ["e2e/helpers/page.ts", "scene/a.css"]);
});

test("a hand entry with unit tests owns its files, and one with E2E specs only adds them to what is derived", () => {
  const sources: Record<string, string> = {
    "tests/dog.test.js": 'require("../scene/dog.js");\nconst css = "../scene/a.css";\n',
    "scene/dog.js": "",
    "scene/a.css": "",
  };
  const opts = { readFile: (f: string) => sources[f] ?? "" };
  const adds = { glob: "scene/dog.js", unit: [], e2e: ["e2e/dog.spec.ts"], hand: true };
  const owns = { glob: "scene/*.css", unit: ["tests/type.test.js"], e2e: [], hand: true };
  assert.deepEqual(deriveEntries(Object.keys(sources), [adds, owns], opts), [{ glob: "scene/dog.js", unit: ["tests/dog.test.js"], e2e: [] }]);
});

test("a change to what the scene draws runs the specs that watch it draw", () => {
  const plays = ["scene/music.js", "scene/music-report.js", "scene/main.js", "scene/sheet.js", "controller/scene-report.ts", "controller/audio-quality.ts"];
  for (const [file, spec] of [
    ...plays.map((f) => [f, "e2e/music.spec.ts"]),
    ["scene/estelita.js", "e2e/lab-estelita.spec.ts"],
    ["scene/estelita.js", "e2e/repro/issue-703.spec.ts"],
    ["scene/families.js", "e2e/families-bodies.spec.ts"],
    ["scene/pier-crowd.js", "e2e/pier.spec.ts"],
    ["scene/music.js", "e2e/listening.spec.ts"],
    ["controller/weather-check.ts", "e2e/weather-check.spec.ts"],
    ["site/live.mjs", "e2e/site-live.spec.ts"],
    ["scene/holiday-banner.js", "e2e/holiday-banner.spec.ts"],
    ["controller/holiday-banner.ts", "e2e/holiday-banner.spec.ts"],
  ]) {
    const sel = selectTests([file], map);
    assert.ok(sel.e2e.includes(spec), `${file} runs ${spec}`);
    assert.ok(sel.unit.length > map.smoke.unit.length, `${file} keeps its derived unit tests`);
  }
  for (const file of ["presets/genres/jazz.json", "scene/samples/INVENTORY.json", "scene/vendor/Tone.js"]) {
    assert.ok(files.includes(file), `${file} exists`);
    assert.ok(selectTests([file], map).e2e.includes("e2e/music.spec.ts"), `${file} runs the music engine's spec`);
  }
});

test("a change to the admin on its own or to the station's link runs the specs that start that process", () => {
  for (const file of ["admin-app", "admin-server", "link-protocol", "remote-radio", "station-auth", "station-hub", "station-link"]) {
    const sel = selectTests([`controller/${file}.ts`], map);
    for (const spec of ["e2e/admin-app.spec.ts", "e2e/station-link.spec.ts"]) assert.ok(sel.e2e.includes(spec), `controller/${file}.ts runs ${spec}`);
  }
});

test("the look and the fonts of the scene run the holiday banner's spec, and a preset the tests that came with it", () => {
  for (const file of ["scene/styles.css", files.find((f) => /^scene\/fonts\/.+\.woff2$/.test(f))!]) {
    assert.ok(selectTests([file], map).e2e.includes("e2e/holiday-banner.spec.ts"), `${file} runs the banner's spec`);
  }
  const { unit } = selectTests(["presets/genres/jazz.json"], map);
  for (const t of ["tests/suggestions.test.mts", "tests/remote-radio.test.mts", "tests/station-listening.test.mts"]) assert.ok(unit.includes(t), `a preset runs ${t}`);
});
