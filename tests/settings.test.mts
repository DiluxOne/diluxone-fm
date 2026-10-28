import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, SettingsStore, brainStatus, mergeSettings, validateSettings } from "../controller/settings.ts";
import { ENGINE_DEFAULTS } from "../controller/engine-settings.ts";

// Argentina is UTC−3: 2026-10-24 is a Saturday (day 6).
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const withBrain = (brain: Record<string, unknown>) => mergeSettings(DEFAULTS, { brain } as any);

test("the defaults are valid", () => {
  assert.equal(validateSettings(DEFAULTS).ok, true);
});

test("rejects bad values with a reason", () => {
  const bad = (patch: unknown) => {
    const r = validateSettings(mergeSettings(DEFAULTS, patch as any));
    assert.equal(r.ok, false, JSON.stringify(patch));
  };
  bad({ rounds: { repliesPerDay: -1 } });
  bad({ brain: { schedule: { windows: [{ days: [7], from: "10:00", to: "12:00" }] } } });
  bad({ brain: { schedule: { windows: [{ days: [], from: "10:00", to: "12:00" }] } } });
  bad({ brain: { schedule: { windows: [{ days: [1], from: "25:00", to: "12:00" }] } } });
  bad({ brain: { schedule: { windows: [{ days: [1], from: "24:00", to: "12:00" }] } } });
  bad({ brain: { enabled: "yes" } });
  bad({ onScreen: { greetings: 1 } });
  bad({ moderation: { blockedWords: ["x".repeat(61)] } });
});

test("C6: blocks, passes and the close have their ranges and cross checks", () => {
  assert.deepEqual(DEFAULTS.blocks, { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 });
  const check = (blocks: Record<string, unknown>) => validateSettings(mergeSettings(DEFAULTS, { blocks } as any));
  for (const blocks of [{ blockMinutes: 10, passMinutes: 1, closeMinutes: 1 }, { blockMinutes: 120, passMinutes: 30, closeMinutes: 119 }, { blockMinutes: 10, passMinutes: 10, closeMinutes: 9 }]) {
    assert.equal(check(blocks).ok, true, JSON.stringify(blocks));
  }
  const errors = (blocks: Record<string, unknown>) => {
    const r = check(blocks);
    assert.equal(r.ok, false, JSON.stringify(blocks));
    return (r as { errors: string[] }).errors.join("; ");
  };
  assert.match(errors({ blockMinutes: 9 }), /blocks.blockMinutes: whole minutes from 10 to 120/);
  assert.match(errors({ blockMinutes: 121 }), /blocks.blockMinutes/);
  assert.match(errors({ blockMinutes: 30.5 }), /blocks.blockMinutes/);
  assert.match(errors({ passMinutes: 0 }), /blocks.passMinutes: whole minutes from 1 to 30/);
  assert.match(errors({ passMinutes: 31 }), /blocks.passMinutes/);
  assert.match(errors({ closeMinutes: 0 }), /blocks.closeMinutes: whole minutes from 1 to 119/);
  assert.match(errors({ blockMinutes: 10, passMinutes: 15 }), /blocks.passMinutes: not more than blocks.blockMinutes/);
  assert.match(errors({ blockMinutes: 10, closeMinutes: 10 }), /blocks.closeMinutes: less than blocks.blockMinutes/);
  assert.match(errors({ passMinutes: "5" }), /blocks.passMinutes/);
});

test("C6: an older settings file loads: the round pace is left out and the blocks take their defaults", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-old-"));
  const file = path.join(dir, "settings.json");
  const old: any = JSON.parse(JSON.stringify(DEFAULTS));
  delete old.blocks;
  old.rounds = { roundSeconds: 120, minSeconds: 60, adaptive: true, earlyRound: false, maxPerHour: null, repliesPerDay: 42 };
  old.onScreen.dedications = true;
  fs.writeFileSync(file, JSON.stringify(old));
  const store = new SettingsStore({ file, log: (line) => assert.fail(line) });
  const s = store.get();
  assert.deepEqual(s.rounds, { repliesPerDay: 42 });
  assert.deepEqual(s.blocks, DEFAULTS.blocks);
  assert.equal(s.onScreen.dedications, true);
  // Saving writes the new shape; a patch with a retired key changes nothing else.
  store.update({ blocks: { blockMinutes: 45 }, rounds: { maxPerHour: 3 } as any });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.rounds, { repliesPerDay: 42 });
  assert.equal(saved.blocks.blockMinutes, 45);
  assert.equal(new SettingsStore({ file }).get().blocks.blockMinutes, 45);
});

test("a patch only changes what it names", () => {
  const next = mergeSettings(DEFAULTS, { blocks: { passMinutes: 10 }, onScreen: { dedications: true } } as any);
  assert.equal(next.blocks.passMinutes, 10);
  assert.equal(next.blocks.blockMinutes, DEFAULTS.blocks.blockMinutes);
  assert.equal(next.onScreen.dedications, true);
  assert.equal(next.onScreen.greetings, DEFAULTS.onScreen.greetings);
  assert.deepEqual(next.brain, DEFAULTS.brain);
});

test("Claude off by hand wins over everything", () => {
  const s = withBrain({ enabled: false, override: { on: true, until: ar("2026-10-24T23:00") } });
  assert.deepEqual(brainStatus(s, ar("2026-10-24T20:00")), { on: false, reason: "manual" });
});

test("without a schedule, Claude is always on", () => {
  assert.equal(brainStatus(DEFAULTS, ar("2026-10-24T04:00")).on, true);
  assert.equal(brainStatus(DEFAULTS, ar("2026-10-24T04:00")).reason, "always");
});

test("schedule windows in Argentina time, including the end of the day", () => {
  const s = withBrain({ schedule: { enabled: true, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] } });
  const at = (t: string) => brainStatus(s, ar(t));
  assert.equal(at("2026-10-24T17:59").on, false);
  assert.equal(at("2026-10-24T18:00").on, true);
  assert.equal(at("2026-10-24T23:59").on, true);
  assert.equal(at("2026-10-25T00:00").on, false);
  assert.equal(at("2026-10-24T17:00").reason, "schedule");
  // When it changes next: on at 18:00, off at midnight.
  assert.equal(at("2026-10-24T17:00").until, ar("2026-10-24T18:00"));
  assert.equal(at("2026-10-24T20:00").until, ar("2026-10-25T00:00"));
});

test("a window that crosses midnight belongs to the day it starts", () => {
  // Fridays 22:00 to 02:00: on Friday night and the first two hours of Saturday, not Saturday night.
  const s = withBrain({ schedule: { enabled: true, windows: [{ days: [5], from: "22:00", to: "02:00" }] } });
  const at = (t: string) => brainStatus(s, ar(t)).on;
  assert.equal(at("2026-10-23T21:59"), false);
  assert.equal(at("2026-10-23T22:30"), true);
  assert.equal(at("2026-10-24T01:59"), true);
  assert.equal(at("2026-10-24T02:00"), false);
  assert.equal(at("2026-10-24T23:00"), false);
});

test("an override lasts until its time and then the schedule takes back", () => {
  const schedule = { enabled: true, windows: [{ days: [6], from: "18:00", to: "24:00" }] };
  const on = withBrain({ schedule, override: { on: true, until: ar("2026-10-24T12:00") } });
  assert.deepEqual(brainStatus(on, ar("2026-10-24T10:00")), { on: true, reason: "override", until: ar("2026-10-24T12:00") });
  assert.equal(brainStatus(on, ar("2026-10-24T12:00")).on, false);
  assert.equal(brainStatus(on, ar("2026-10-24T12:00")).reason, "schedule");

  const off = withBrain({ schedule, override: { on: false, until: ar("2026-10-24T21:00") } });
  assert.equal(brainStatus(off, ar("2026-10-24T19:00")).on, false);
  assert.equal(brainStatus(off, ar("2026-10-24T19:00")).reason, "override");
  assert.equal(brainStatus(off, ar("2026-10-24T21:00")).on, true);
});

test("the store saves to its file, validates and announces changes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-"));
  const file = path.join(dir, "settings.json");
  const store = new SettingsStore({ file });
  const seen: number[] = [];
  store.on("change", (s) => seen.push(s.blocks.passMinutes));
  store.update({ blocks: { passMinutes: 3 } });
  assert.deepEqual(seen, [3]);
  assert.throws(() => store.update({ blocks: { passMinutes: 0 } }));
  assert.equal(store.get().blocks.passMinutes, 3);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).blocks.passMinutes, 3);

  // A new store reads it back; a broken file falls back to the defaults instead of crashing.
  assert.equal(new SettingsStore({ file }).get().blocks.passMinutes, 3);
  fs.writeFileSync(file, "{ not json");
  assert.deepEqual(new SettingsStore({ file }).get(), DEFAULTS);
});

test("a store without a file lives in memory, with its own defaults", () => {
  const store = new SettingsStore({ defaults: { blocks: { passMinutes: 2 } } });
  assert.equal(store.get().blocks.passMinutes, 2);
  store.update({ brain: { enabled: false } });
  assert.equal(store.get().brain.enabled, false);
});

test("the engine chosen by hand in development survives a restart; an invalid one is ignored", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-engine-")), "settings.json");
  assert.equal(new SettingsStore({ file }).get().engine, null);
  new SettingsStore({ file }).update({ engine: { ...ENGINE_DEFAULTS, engine: "api", billing: "api" } });
  assert.deepEqual(new SettingsStore({ file }).get().engine, { ...ENGINE_DEFAULTS, engine: "api", billing: "api" });
  assert.throws(() => new SettingsStore({ file }).update({ engine: { ...ENGINE_DEFAULTS, engine: "gpt" as any } }), /engine/);
  new SettingsStore({ file }).update({ engine: null });
  assert.equal(new SettingsStore({ file }).get().engine, null);
});
