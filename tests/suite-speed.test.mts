// #407: CI's `test` job ran against its 30-minute limit, the unit step alone at about 20 minutes, because a few long
// beach simulations sat in one file each (tests/life.test.js, tests/stuck.test.js) and ran one after another on a
// single worker while the others sat idle. The unit runner's concurrency is set explicitly, and each long simulation
// lives in its own file, so the workers share them. The 20-minute bound itself is read from the pull request's own
// CI run.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const TESTS = path.join(ROOT, "tests");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");
const testFiles = () => fs.readdirSync(TESTS).filter((f) => /\.test\.(js|mts)$/.test(f) && f !== "suite-speed.test.mts");

// The long beach simulations: each family's test title as it was at the base, the seeds it runs, and how many of
// those seeds one file may hold. A file holding a family declares its seeds as `const SEEDS = [...]`.
const LONG = [
  { title: "a leash never stretches past 1.9 m, seeds 1 to 20 at max density", seeds: Array.from({ length: 20 }, (_, i) => i + 1), perFile: 5 },
  { title: "C1: six hours of the live beach (visits, friends' dogs, fetch, day into night): the watchdog resets twice at most", seeds: [3, 7, 9], perFile: 1 },
  { title: "C1: six hours of visits, friends' dogs and fetch: nobody stands still a minute while walking or playing", seeds: [5, 10], perFile: 1 },
];

test("C1: the unit runner's concurrency is set explicitly, at least 4", async () => {
  assert.equal(JSON.parse(read("package.json")).scripts.test, "node scripts/unit-tests.mjs");
  const { plan } = await import("../scripts/unit-tests.mjs");
  const [run] = plan(testFiles().map((f) => `tests/${f}`));
  assert.ok(run.concurrency >= 4, `${run.concurrency} files at once`);
});

test("C1: no test file holds more than one long beach simulation, and every seed is still run", () => {
  const held = new Map<string, number[]>(LONG.map((l) => [l.title, []]));
  for (const file of testFiles()) {
    const src = fs.readFileSync(path.join(TESTS, file), "utf8");
    const families = LONG.filter((l) => src.includes(l.title));
    assert.ok(families.length <= 1, `${file} holds ${families.length} long simulations`);
    if (!families.length) continue;
    const [family] = families;
    const m = /const SEEDS = \[([\d,\s]+)\]/.exec(src);
    assert.ok(m, `${file} runs "${family.title}" without its SEEDS`);
    const seeds = m[1].split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
    assert.ok(seeds.length <= family.perFile, `${file} runs ${seeds.length} seeds of "${family.title}" (at most ${family.perFile})`);
    held.get(family.title)!.push(...seeds);
  }
  for (const l of LONG) assert.deepEqual(held.get(l.title)!.sort((a, b) => a - b), l.seeds, `the seeds of "${l.title}"`);
});

// The slowest 10 tests of the unit and end-to-end suites at the base (their times before and after are in the
// pull request of #407): each is still there, by the pieces its title is written from in its file.
const SLOWEST = [
  { file: "tests", parts: [LONG[1].title] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"development"', "laptop 1366×768", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "tests", parts: [LONG[0].title] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"development"', "desktop 1920×1080", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "e2e/development.spec.ts", parts: ["Hora y clima: every weather preset switches to Simulado at once and reaches the scene, until Real"] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"production"', "desktop 1920×1080", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"development"', "phone 390×844", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"production"', "laptop 1366×768", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "e2e/ux.spec.ts", parts: ["control center UX · ${mode}", '"production"', "phone 390×844", "${size.name}: layout, scrolling and accessibility of every page"] },
  { file: "e2e/production.spec.ts", parts: ["20 beach events in 10 s: the frame rate holds over 30 s and the site shows a grouped line (C3)"] },
];

test("C2: each of the base's slowest 10 tests is still there by name", () => {
  const unit = testFiles().map((f) => fs.readFileSync(path.join(TESTS, f), "utf8")).join("\n");
  for (const s of SLOWEST) {
    const src = s.file === "tests" ? unit : read(s.file);
    for (const part of s.parts) assert.ok(src.includes(part), `${s.file}: "${part}" is gone`);
  }
});

// Made faster, never less covered: the coverage gate keeps its target and still fails CI under it. The total itself
// is CI's `coverage` job (`npm run coverage`).
test("C3: the coverage gate keeps lines 90%, branches 87%, enforced", () => {
  const config = JSON.parse(read("coverage.config.json"));
  assert.ok(config.target.lines >= 90, `lines target ${config.target.lines}`);
  assert.ok(config.target.branches >= 87, `branches target ${config.target.branches}`);
  assert.equal(config.enforce, true);
});
