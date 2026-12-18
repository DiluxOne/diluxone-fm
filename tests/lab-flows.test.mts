// Every Laboratorio control has its E2E in a real browser (#461): the controls of the emulation view (its chat and
// status bar, and the Audiencia, Estelita y visitas, Playa y vida, Hora y clima and Música tabs, the composer's and
// the engine's controls left for a later issue) are out of e2e/flows-missing.json, listed in e2e/flows.json, and
// each criterion's controls point at a title of its own (`C<n>: …`) in e2e/lab-*.spec.ts or e2e/development.spec.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareFlows, repoInventory, repoTitles, testTitles, titleMatches, type Flow, type FlowsFile, type MissingFile } from "./helpers/flows-inventory.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const flows = (): FlowsFile => readJson("e2e/flows.json");
const missing = (): MissingFile => readJson("e2e/flows-missing.json");

// The Laboratorio's sections in simulator/index.html, and the controls lab.js builds (ui.action is lab.js's alone).
const LAB_PLACES = new Set(["index.html#lab", "index.html#tp-audience", "index.html#tp-estelita", "index.html#tp-beach", "index.html#tp-time", "index.html#tp-music"]);
const isLab = (f: Flow) => LAB_PLACES.has(f.where) || f.where.startsWith("lab.js:") || f.key === "control:ui.js:action:button";

// Each criterion's controls; C1 holds the rest of the buttons with a busy state and the other controls.
const KEYS: Record<number, { keys: string[]; files: string[] }> = {
  1: {
    files: ["lab-estelita.spec.ts", "lab-audience.spec.ts", "lab-time-music.spec.ts"],
    keys: [
      "control:ui.js:action:button",
      "control:density",
      "control:waves",
      "control:clear",
      "control:author",
      "control:random-author",
      "control:text",
      'control:index.html#lab:"Enviar"',
      "control:brain-down",
      "control:index.html#tp-time:[data-mode=manual]",
      "control:hour",
      "control:speed",
      "control:clock-apply",
      "control:temperature",
      "control:w-cloud",
      "control:w-rain",
      "control:w-wind",
      "control:w-dir",
      "control:w-vis",
      "control:w-moon",
      "control:w-storm",
      "control:w-sunrise",
      "control:w-sunset",
    ],
  },
  2: {
    files: ["lab-estelita.spec.ts"],
    keys: ["control:index.html#tp-estelita:[data-mode=auto]", "control:index.html#tp-estelita:[data-mode=manual]", "control:lab.js:setupEstelita:[data-value]"],
  },
  3: {
    files: ["lab-time-music.spec.ts"],
    keys: [
      "control:index.html#tp-music:[data-mode=auto]",
      "control:index.html#tp-music:[data-mode=manual]",
      "control:lab.js:setupMusic:[data-value]",
      "control:lab.js:setupMusic:[data-style]",
      "control:bpm",
      "control:mute",
    ],
  },
  4: {
    files: ["lab-audience.spec.ts"],
    keys: [
      "control:lab.js:setupAudience:button",
      "control:crowd-toggle",
      "control:viewers",
      "control:index.html#tp-audience:[name=mode][value=once]",
      "control:index.html#tp-audience:[name=mode][value=stream]",
      "control:per-minute",
      "control:minutes",
      "control:index.html#tp-audience:[name=opinion][value=agree]",
      "control:index.html#tp-audience:[name=opinion][value=split]",
      "control:index.html#tp-audience:[name=opinion][value=tie]",
    ],
  },
  5: { files: ["lab-audience.spec.ts"], keys: ["control:lab.js:sliders:input"] },
  6: { files: ["lab-estelita.spec.ts"], keys: ["control:visit-name", "control:ui.js:action:button"] },
  7: { files: ["development.spec.ts"], keys: ["control:reset"] },
};

const specTitles = (file: string): string[] => {
  const all = readdirSync(join(ROOT, "e2e"));
  return all.includes(file) ? testTitles(readFileSync(join(ROOT, "e2e", file), "utf8")) : [];
};

// What keeps a criterion's controls from being covered, one line each: empty when all is true.
function problemsFor(n: number): string[] {
  const { keys, files } = KEYS[n];
  const inventory = new Map(repoInventory(ROOT).map((f) => [f.key, f]));
  const covered = flows().flows;
  const baseline = new Set(missing().missing);
  const titles = files.flatMap(specTitles);
  const problems: string[] = [];
  for (const key of keys) {
    const flow = inventory.get(key);
    if (!flow) problems.push(`${key} is not a control of the sources`);
    else if (!isLab(flow)) problems.push(`${key} is not a Laboratorio control (in ${flow.where})`);
    if (baseline.has(key)) problems.push(`${key} is still in e2e/flows-missing.json`);
    const list = covered[key] ?? [];
    if (!list.length) problems.push(`${key} has no entry in e2e/flows.json`);
    else if (!list.some((t) => t.startsWith(`C${n}:`) && titleMatches(t, titles))) problems.push(`${key} names no "C${n}: …" title of ${files.join(", ")}`);
  }
  return problems;
}

test("C1: the Laboratorio buttons with a busy state, and the other controls, are in flows.json with C1 titles, and none is left in flows-missing.json", () => {
  assert.deepEqual(problemsFor(1), []);
  // Every Laboratorio control is covered: listed in flows.json (by this issue or before it), or one of the other
  // criteria's, which their own tests check. The titles flows.json names exist.
  const others = new Set(Object.entries(KEYS).flatMap(([n, k]) => (n === "1" ? [] : k.keys)));
  const lab = repoInventory(ROOT).filter(isLab);
  assert.ok(lab.length > 40, "the inventory finds the Laboratorio's controls");
  const covered = flows().flows;
  const left = lab.filter((f) => !covered[f.key] && !others.has(f.key)).map((f) => f.key);
  assert.deepEqual(left, [], "every Laboratorio control has its E2E");
  const problems = compareFlows(repoInventory(ROOT), flows(), missing(), repoTitles(ROOT)).filter((p) => lab.some((f) => p.includes(` ${f.key} `)));
  assert.deepEqual(problems, []);
});

test("C2: Estelita's states, A mano and Automático map to a C2 title in e2e/lab-estelita.spec.ts", () => {
  assert.deepEqual(problemsFor(2), []);
});

test("C3: the music controls, the style chips included, map to a C3 title in e2e/lab-time-music.spec.ts", () => {
  assert.deepEqual(problemsFor(3), []);
});

test("C4: the audience controls and the spam wave map to a C4 title in e2e/lab-audience.spec.ts", () => {
  assert.deepEqual(problemsFor(4), []);
});

test("C5: the language sliders map to a C5 title in e2e/lab-audience.spec.ts", () => {
  assert.deepEqual(problemsFor(5), []);
});

test("C6: the visit kinds and the visitor's name map to a C6 title in e2e/lab-estelita.spec.ts", () => {
  assert.deepEqual(problemsFor(6), []);
});

test("C7: Empezar transmisión nueva maps to a C7 title in e2e/development.spec.ts and has left flows-missing.json", () => {
  assert.deepEqual(problemsFor(7), []);
});
