// The Piloto automático table (#529, proposal 7): the autopilot's genre and vibe per hour range and its waves per
// time of day come from settings.json's `autopilot` section, sent to the scene; without one, today's schedule.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { autopilotState } from "../controller/autopilot.ts";
import { DEFAULTS, mergeSettings, SettingsStore, validateSettings } from "../controller/settings.ts";

const require = createRequire(import.meta.url);
const autopilot = require("../scene/autopilot.js");
const genres = require("../scene/genres.js");

const TABLE = {
  slots: [
    { from: "06:00", to: "20:00", genres: ["bossa", "lofi"], vibe: "chill" },
    { from: "20:00", to: "23:00", genres: ["cumbia"], vibe: "upbeat" },
    { from: "23:00", to: "06:00", genres: ["lofi"], vibe: "night" },
  ],
  waves: { dawn: 0.2, day: 0.6, dusk: 0.4, night: 0.1 },
};
const withTable = (table: unknown) => mergeSettings(DEFAULTS, { autopilot: table as never });
const errorsOf = (table: unknown) => {
  const check = validateSettings(withTable(table));
  return check.ok ? [] : check.errors;
};

test("C2: with a table that has cumbia from 20:00 to 23:00, the autopilot plays cumbia at 21 h", () => {
  const music = autopilot.musicAt(21, undefined, undefined, TABLE);
  assert.equal(music.genre, "cumbia");
  assert.equal(music.vibe, "upbeat");
  assert.equal(music.bpm, genres.get("cumbia").vibes.upbeat.bpm);
  // A slot that wraps past midnight, and the waves of the time of day.
  assert.equal(autopilot.musicAt(2, undefined, undefined, TABLE).genre, "lofi");
  assert.equal(autopilot.musicAt(23.5, undefined, undefined, TABLE).vibe, "night");
  assert.equal(autopilot.proposal(21, 0, undefined, undefined, TABLE).scene.waves, 0.1);
  assert.equal(autopilot.proposal(12, 0, undefined, undefined, TABLE).scene.waves, 0.6);
});

test("C2: without a table, or with an invalid one, it is today's schedule", () => {
  assert.deepEqual(autopilot.DEFAULT_TABLE.waves, { dawn: 0.35, day: 0.55, dusk: 0.45, night: 0.3 });
  for (const table of [undefined, null, { slots: [], waves: TABLE.waves }, { ...TABLE, slots: [{ ...TABLE.slots[1], genres: ["tango"] }] }]) {
    assert.deepEqual(autopilot.musicAt(21, undefined, undefined, table), { genre: "electronic", vibe: "night", bpm: genres.get("electronic").vibes.night.bpm });
    assert.deepEqual(autopilot.musicAt(12, undefined, undefined, table), { genre: "cumbia", vibe: "upbeat", bpm: genres.get("cumbia").vibes.upbeat.bpm });
    assert.deepEqual(autopilot.musicAt(19, undefined, undefined, table).genre, "bossa");
    assert.deepEqual(autopilot.musicAt(7, undefined, undefined, table).genre, "lofi");
    assert.deepEqual(autopilot.musicAt(3, undefined, undefined, table).genre, "electronic");
    assert.equal(autopilot.proposal(12, 0, undefined, undefined, table).scene.waves, 0.55);
  }
});

test("C2: the settings default to today's table, and the controller's autopilot reads the saved one", () => {
  assert.deepEqual(DEFAULTS.autopilot, autopilot.DEFAULT_TABLE);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, {})).ok, true);
  const store = new SettingsStore();
  store.update({ autopilot: TABLE });
  const at21 = Date.parse("2026-12-18T21:00:00-03:00");
  assert.equal(autopilotState(at21, undefined, undefined, undefined, store.get().autopilot).music.genre, "cumbia");
  assert.equal(autopilotState(at21).music.genre, "electronic");
});

test("C2: validateSettings refuses a genre outside the catalog, a style, a gap and an overlap", () => {
  assert.deepEqual(errorsOf(TABLE), []);
  const slot = (i: number, change: object) => ({ ...TABLE, slots: TABLE.slots.map((s, j) => (j === i ? { ...s, ...change } : s)) });
  assert.match(errorsOf(slot(1, { genres: ["tango"] })).join("; "), /autopilot\.slots\[1\]\.genres/);
  assert.match(errorsOf(slot(1, { genres: ["cumbia/villera"] })).join("; "), /autopilot\.slots\[1\]\.genres/);
  assert.match(errorsOf(slot(1, { genres: [] })).join("; "), /autopilot\.slots\[1\]\.genres/);
  assert.match(errorsOf(slot(1, { genres: ["cumbia", "rock", "pop", "jazz"] })).join("; "), /autopilot\.slots\[1\]\.genres/);
  assert.match(errorsOf(slot(1, { vibe: "loud" })).join("; "), /autopilot\.slots\[1\]\.vibe/);
  assert.match(errorsOf(slot(1, { from: "25:00" })).join("; "), /autopilot\.slots\[1\]\.from/);
  // A gap from 22:00 to 23:00, and an overlap from 19:00 to 20:00.
  assert.match(errorsOf(slot(1, { to: "22:00" })).join("; "), /gap at 22:00/);
  assert.match(errorsOf(slot(1, { from: "19:00" })).join("; "), /overlap at 19:00/);
  assert.match(errorsOf({ ...TABLE, slots: [] }).join("; "), /autopilot\.slots: 1 to 12/);
  assert.match(errorsOf({ ...TABLE, waves: { ...TABLE.waves, day: 1.5 } }).join("; "), /autopilot\.waves\.day: a number from 0 to 1/);
  // A whole day in one slot.
  assert.deepEqual(errorsOf({ ...TABLE, slots: [{ from: "00:00", to: "24:00", genres: ["jazz"], vibe: "chill" }] }), []);
  // The store refuses it whole and keeps the stored table.
  const store = new SettingsStore();
  assert.throws(() => store.update({ autopilot: slot(1, { genres: ["tango"] }) }), /genres/);
  assert.deepEqual(store.get().autopilot, autopilot.DEFAULT_TABLE);
});

test("C2: the scene takes a valid table from the controller's socket and drops an invalid one whole", () => {
  const messages = require("../scene/messages.js");
  assert.deepEqual(messages.validate({ type: "autopilot", table: TABLE }), { type: "autopilot", table: TABLE });
  assert.equal(messages.validate({ type: "autopilot", table: { ...TABLE, slots: [{ ...TABLE.slots[1], genres: ["tango"] }] } }), null);
  assert.equal(messages.validate({ type: "autopilot" }), null);
});

test("C2: a saved table that no longer fits the catalog loads as the default, never losing the whole file", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-autopilot-"));
  const file = path.join(dir, "settings.json");
  const lines: string[] = [];
  fs.writeFileSync(file, JSON.stringify({ ...DEFAULTS, budget: { ...DEFAULTS.budget, dailyUsd: 3 }, autopilot: { ...TABLE, slots: TABLE.slots.map((s, i) => (i === 1 ? { ...s, genres: ["tango"] } : s)) } }));
  const store = new SettingsStore({ file, log: (line) => lines.push(line) });
  assert.deepEqual(store.get().autopilot, autopilot.DEFAULT_TABLE);
  assert.equal(store.get().budget.dailyUsd, 3, "the rest of the file stays");
  assert.ok(lines.some((l) => /autopilot table/.test(l)));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).autopilot, autopilot.DEFAULT_TABLE);
  fs.rmSync(dir, { recursive: true, force: true });
});
