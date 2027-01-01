import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, SettingsStore, brainStatus, expireBlocked, factoryDefaults, mergeSettings, validateSettings, youtubeLive } from "../controller/settings.ts";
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

test("music: the admin's controls and model, each bad value refused with a reason (C2)", () => {
  assert.deepEqual(DEFAULTS.music, {
    creativity: 0.55,
    repetition: 0.5,
    complexity: 0.5,
    surprises: 0.35,
    trackMinutes: 5,
    model: "haiku",
    composerTimeoutSeconds: 60,
    maxCompositionsPerHour: 20,
    claudeOnlyWithChat: true,
    chatWindowMinutes: 15,
    repertoire: { mode: "off", share: 0, minRating: 4, windowHours: 6 },
  });
  const reasons = (music: unknown) => {
    const r = validateSettings(mergeSettings(DEFAULTS, { music } as any));
    assert.equal(r.ok, false, JSON.stringify(music));
    return (r as { errors: string[] }).errors.join("; ");
  };
  assert.match(reasons({ creativity: 2 }), /music\.creativity: a number from 0 to 1/);
  assert.match(reasons({ model: "opus" }), /music\.model: one of haiku, sonnet/);
  assert.match(reasons({ complexity: "0.7" }), /music\.complexity: a number from 0 to 1/);
  assert.match(reasons({ repetition: -0.1 }), /music\.repetition/);
  // Only what Administración tunes (#529 added the composer's settings): who composes stays at its default in production.
  assert.match(reasons({ composer: "procedural" }), /music\.composer: not a setting/);
  assert.match(reasons({ claudeOnlyWithChat: "yes" }), /music\.claudeOnlyWithChat: true or false/);
  assert.deepEqual(validateSettings({ ...DEFAULTS, music: "loud" }), { ok: false, errors: ["music: an object"] });
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { music: { creativity: 0, complexity: 1, model: "sonnet" } })).ok, true);
});

test("music: a settings file without the section loads with the defaults (C2)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-music-"));
  const file = path.join(dir, "settings.json");
  const { music, ...older } = DEFAULTS;
  fs.writeFileSync(file, JSON.stringify({ ...older, budget: { dailyUsd: 3, monthlyUsd: 30, stopAtMonthly: true } }));
  const store = new SettingsStore({ file });
  assert.deepEqual(store.get().music, music);
  assert.equal(store.get().budget.dailyUsd, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("music.repertoire: validated, merged key by key, and filled into older files (#333)", () => {
  const reasons = (repertoire: unknown) => {
    const r = validateSettings(mergeSettings(DEFAULTS, { music: { repertoire } } as any));
    assert.equal(r.ok, false, JSON.stringify(repertoire));
    return r.ok ? "" : r.errors.join(" | ");
  };
  assert.match(reasons({ mode: "always" }), /music\.repertoire\.mode: one of off, unavailable, share/);
  assert.match(reasons({ share: 101 }), /music\.repertoire\.share: an integer from 0 to 100/);
  assert.match(reasons({ share: 12.5 }), /music\.repertoire\.share/);
  assert.match(reasons({ minRating: 0 }), /music\.repertoire\.minRating: an integer from 1 to 5/);
  assert.match(reasons({ windowHours: 73 }), /music\.repertoire\.windowHours: an integer from 1 to 72/);
  assert.match(reasons({ windowHours: "6" }), /music\.repertoire\.windowHours/);
  assert.match(reasons({ loud: true }), /music\.repertoire\.loud: not a setting/);
  assert.match(reasons("share"), /music\.repertoire: an object/);
  // A partial change merges into the saved section.
  const merged = mergeSettings(DEFAULTS, { music: { repertoire: { mode: "share", share: 25 } } } as any);
  assert.deepEqual(merged.music.repertoire, { mode: "share", share: 25, minRating: 4, windowHours: 6 });
  assert.equal(validateSettings(merged).ok, true);
  assert.deepEqual(mergeSettings(merged, { music: { creativity: 0.7 } }).music.repertoire, merged.music.repertoire);
  // An older file whose music section has no repertoire loads with the default (off).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-repertoire-"));
  const file = path.join(dir, "settings.json");
  const { repertoire, ...older } = DEFAULTS.music;
  fs.writeFileSync(file, JSON.stringify({ ...DEFAULTS, music: { ...older, creativity: 0.8 } }));
  const store = new SettingsStore({ file });
  assert.deepEqual(store.get().music.repertoire, repertoire);
  assert.equal(store.get().music.creativity, 0.8);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a patch only changes what it names", () => {
  const next = mergeSettings(DEFAULTS, { blocks: { passMinutes: 3 }, onScreen: { dedications: true } } as any);
  assert.equal(next.blocks.passMinutes, 3);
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
  store.on("change", (s) => seen.push(s.blocks.blockMinutes));
  store.update({ blocks: { blockMinutes: 45 } });
  assert.deepEqual(seen, [45]);
  assert.throws(() => store.update({ blocks: { blockMinutes: 5 } }));
  assert.equal(store.get().blocks.blockMinutes, 45);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).blocks.blockMinutes, 45);

  // A new store reads it back; a broken file falls back to the defaults instead of crashing.
  assert.equal(new SettingsStore({ file }).get().blocks.blockMinutes, 45);
  fs.writeFileSync(file, "{ not json");
  assert.deepEqual(new SettingsStore({ file }).get(), DEFAULTS);
});

test("a store without a file lives in memory, with its own defaults", () => {
  const store = new SettingsStore({ defaults: { blocks: { passMinutes: 1 } } });
  assert.equal(store.get().blocks.passMinutes, 1);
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

const DAY = 86_400_000;
const blocked = (names: string[], since: Record<string, number>) =>
  mergeSettings(DEFAULTS, { moderation: { blockedAuthors: names, blockedSince: since } });

test("expireBlocked: an author blocked more than 30 days ago goes; a newer or renewed one stays", () => {
  const now = ar("2026-10-28T10:00");
  const s = blocked(["@Old", "@new", "@renewed"], { "@old": now - 31 * DAY, "@new": now - 29 * DAY, "@renewed": now - DAY });
  const next = expireBlocked(s, now);
  assert.deepEqual(next.moderation.blockedAuthors, ["@new", "@renewed"]);
  assert.deepEqual(next.moderation.blockedSince, { "@new": now - 29 * DAY, "@renewed": now - DAY });
  assert.equal(validateSettings(next).ok, true);
  // Pure: the settings it was given are untouched.
  assert.deepEqual(s.moderation.blockedAuthors, ["@Old", "@new", "@renewed"]);
  assert.deepEqual(expireBlocked(next, now), next);
});

test("blocked names like Object.prototype members get their own date and save", () => {
  const t = ar("2026-10-28T10:00");
  const store = new SettingsStore({ now: () => t });
  store.update({ moderation: { blockedAuthors: ["Constructor", "__proto__", "toString"] } });
  const since = store.get().moderation.blockedSince;
  assert.deepEqual(Object.keys(since).sort(), ["__proto__", "constructor", "tostring"]);
  for (const key of Object.keys(since)) assert.equal(since[key], t);
  // The daily expiry reads those dates, not Object.prototype.
  const later = t + 31 * DAY;
  assert.deepEqual(expireBlocked(store.get(), t + DAY).moderation.blockedAuthors, ["Constructor", "__proto__", "toString"]);
  assert.deepEqual(expireBlocked(store.get(), later).moderation.blockedAuthors, []);
});

test("blocked authors get a date: now when added or found without one, dropped when removed, never in the future", () => {
  let t = ar("2026-10-28T10:00");
  const store = new SettingsStore({ now: () => t });
  store.update({ moderation: { blockedAuthors: ["@Troll"] } });
  assert.deepEqual(store.get().moderation.blockedSince, { "@troll": t });
  const added = t;
  t += DAY;
  store.update({ moderation: { blockedAuthors: ["@Troll", "@spam"] } });
  assert.deepEqual(store.get().moderation.blockedSince, { "@troll": added, "@spam": t });
  // A renewal resets one author's date; the others keep theirs. A date in the future is brought back to now.
  t += DAY;
  store.update({ moderation: { blockedSince: { "@troll": t + 365 * DAY } } });
  assert.deepEqual(store.get().moderation.blockedSince, { "@troll": t, "@spam": t - DAY });
  store.update({ moderation: { blockedAuthors: ["@spam"] } });
  assert.deepEqual(store.get().moderation.blockedSince, { "@spam": t - DAY });
  assert.throws(() => store.update({ moderation: { blockedSince: { "@spam": "ayer" as any } } }), /blockedSince/);

  // Settings saved before the dates: every blocked author starts its 30 days when the settings load.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-blocked-")), "settings.json");
  fs.writeFileSync(file, JSON.stringify({ ...DEFAULTS, moderation: { blockedAuthors: ["@viejo"], blockedWords: [] } }));
  assert.deepEqual(new SettingsStore({ file, now: () => t }).get().moderation.blockedSince, { "@viejo": t });
});

test("blocked channels: their own list, dated by id as it is, validated as ids, expiring after 30 days", () => {
  let t = ar("2026-10-28T10:00");
  const store = new SettingsStore({ now: () => t });
  store.update({ moderation: { blockedChannels: ["UCAbc0000000000000000000"] } });
  assert.deepEqual(store.get().moderation.blockedChannelsSince, { UCAbc0000000000000000000: t }, "ids are case-sensitive: never lowercased");
  assert.deepEqual(store.get().moderation.blockedAuthors, [], "a channel block never lands among the names");
  t += DAY;
  store.update({ moderation: { blockedChannels: ["UCAbc0000000000000000000", "sim-ana"] } });
  store.update({ moderation: { blockedChannelsSince: { UCAbc0000000000000000000: t } } }); // "Renovar 30 días"
  assert.deepEqual(store.get().moderation.blockedChannelsSince, { UCAbc0000000000000000000: t, "sim-ana": t });
  assert.deepEqual(expireBlocked(store.get(), t + 31 * DAY).moderation.blockedChannels, []);
  assert.deepEqual(expireBlocked(store.get(), t + 29 * DAY).moderation.blockedChannels, ["UCAbc0000000000000000000", "sim-ana"]);
  assert.throws(() => store.update({ moderation: { blockedChannels: [" UCx"] } }), /blockedChannels/);
  assert.throws(() => store.update({ moderation: { blockedChannels: ["x".repeat(65)] } }), /blockedChannels/);
  assert.throws(() => store.update({ moderation: { blockedChannelsSince: { "sim-ana": "ayer" as any } } }), /blockedChannelsSince/);
});

test("settings saved with more than 29 backups kept load with 29, the rest as saved", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-backups-")), "settings.json");
  fs.writeFileSync(file, JSON.stringify({ ...DEFAULTS, rounds: { ...DEFAULTS.rounds, repliesPerDay: 7 }, storage: { warnMb: 900, backupsKept: 60 } }));
  const loaded = new SettingsStore({ file }).get();
  assert.deepEqual(loaded.storage, { warnMb: 900, backupsKept: 29 });
  assert.equal(loaded.rounds.repliesPerDay, 7);
});

test("blocks: 30-minute blocks, a pass every 5 and the vote closing 5 before the end by default (C6)", () => {
  assert.deepEqual(DEFAULTS.blocks, { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 });
});

test("blocks: ranges and the cross-field checks, each with a reason (C6)", () => {
  const errors = (blocks: Record<string, unknown>) => {
    const r = validateSettings(mergeSettings(DEFAULTS, { blocks } as any));
    return r.ok ? [] : r.errors;
  };
  for (const blocks of [{ blockMinutes: 10 }, { blockMinutes: 120 }, { passMinutes: 1 }, { passMinutes: 30 }, { closeMinutes: 1 }, { blockMinutes: 60, closeMinutes: 59 }, { blockMinutes: 10, passMinutes: 10, closeMinutes: 9 }]) {
    assert.deepEqual(errors(blocks), [], JSON.stringify(blocks));
  }
  assert.match(errors({ blockMinutes: 9 }).join(), /blocks\.blockMinutes: whole minutes from 10 to 120/);
  assert.match(errors({ blockMinutes: 121 }).join(), /blocks\.blockMinutes/);
  assert.match(errors({ blockMinutes: 30.5 }).join(), /blocks\.blockMinutes/);
  assert.match(errors({ passMinutes: 0 }).join(), /blocks\.passMinutes: whole minutes from 1 to 30/);
  assert.match(errors({ passMinutes: 31 }).join(), /blocks\.passMinutes/);
  assert.match(errors({ closeMinutes: 0 }).join(), /blocks\.closeMinutes/);
  assert.match(errors({ passMinutes: "5" }).join(), /blocks\.passMinutes/);
  // A pass never less often than a block; the vote closes before the block ends.
  assert.deepEqual(errors({ blockMinutes: 15, passMinutes: 20 }), ["blocks.passMinutes: not more than blocks.blockMinutes"]);
  assert.deepEqual(errors({ blockMinutes: 15, closeMinutes: 15 }), ["blocks.closeMinutes: less than blocks.blockMinutes"]);
  assert.deepEqual(errors({ blockMinutes: 15, closeMinutes: 20 }), ["blocks.closeMinutes: less than blocks.blockMinutes"]);
  // The store refuses them whole: nothing changes.
  const store = new SettingsStore();
  assert.throws(() => store.update({ blocks: { blockMinutes: 15, closeMinutes: 20 } }), /closeMinutes/);
  assert.deepEqual(store.get().blocks, DEFAULTS.blocks);
});

test("blocks: a settings file from before blocks still loads; its round timing keys are dropped (C6)", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-old-")), "settings.json");
  const old = { ...DEFAULTS, rounds: { roundSeconds: 120, minSeconds: 60, adaptive: true, earlyRound: false, maxPerHour: 20, repliesPerDay: 150 }, unknown: { x: 1 } } as any;
  delete old.blocks;
  fs.writeFileSync(file, JSON.stringify(old));
  const store = new SettingsStore({ file });
  const loaded = store.get();
  assert.deepEqual(loaded.rounds, { repliesPerDay: 150 });
  assert.deepEqual(loaded.blocks, DEFAULTS.blocks);
  assert.equal((loaded as any).unknown, undefined);
  // The next save writes the new shape.
  store.update({ blocks: { passMinutes: 2 } });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.rounds, { repliesPerDay: 150 });
  assert.deepEqual(saved.blocks, { blockMinutes: 30, passMinutes: 2, closeMinutes: 5 });
  // A patch with retired keys only keeps what is known.
  assert.deepEqual(mergeSettings(DEFAULTS, { rounds: { roundSeconds: 60, repliesPerDay: 9 }, blocks: { passMinutes: 3, extra: 1 } } as any).blocks, { blockMinutes: 30, passMinutes: 3, closeMinutes: 5 });
});

// #437: the weather left the strip for a fixed line under the pill. A file saved with #435's weather item still loads:
// the item is dropped, never the whole file, and the file is saved once without it.
test("C5 (#437): a settings file saved with the strip's weather item loads without it, the rest kept", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-")), "settings.json");
  const saved = JSON.parse(JSON.stringify(DEFAULTS));
  saved.rounds.repliesPerDay = 42;
  saved.screenMessages.items[0].texts = ["Música hecha con IA, al instante"];
  saved.screenMessages.items.splice(2, 0, { id: "weather", kind: "weather", enabled: true, texts: [], everySec: 240, showSec: 8 });
  saved.screenMessages.items.push({ id: "c1", kind: "custom", enabled: true, texts: ["Gracias por escuchar"], everySec: 600, showSec: 8 });
  fs.writeFileSync(file, JSON.stringify(saved));
  const logs: string[] = [];
  const got = new SettingsStore({ file, log: (l: string) => logs.push(l) }).get();
  const ids = DEFAULTS.screenMessages.items.map((m) => m.id);
  assert.deepEqual(got.screenMessages.items.map((m) => m.id), [...ids, "c1"]);
  assert.ok(!got.screenMessages.items.some((m) => (m.kind as string) === "weather"), "no weather item");
  assert.equal(got.screenMessages.items[0].texts[0], "Música hecha con IA, al instante", "the other items stay");
  assert.equal(got.rounds.repliesPerDay, 42, "the other settings stay");
  assert.ok(logs.some((l) => /screen message\(s\) dropped: weather/.test(l)), logs.join("\n"));
  assert.ok(!logs.some((l) => /ignored/.test(l)), logs.join("\n"));
  const onDisk = fs.readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(onDisk).screenMessages.items.map((m: { id: string }) => m.id), [...ids, "c1"], "saved without the item");
  // Saved once: loading the saved file again drops nothing and leaves it as it is.
  const again: string[] = [];
  new SettingsStore({ file, log: (l: string) => again.push(l) });
  assert.ok(!again.some((l) => /dropped/.test(l)), again.join("\n"));
  assert.equal(fs.readFileSync(file, "utf8"), onDisk);
});

test("C3 (#486): the how-to default says to write 1, 2 or 3; a file holding the old default gets it, an admin's text stays", () => {
  const howto = (s: any) => s.screenMessages.items.find((m: any) => m.id === "howto").texts;
  assert.equal(howto(DEFAULTS)[0], "Escribí 1, 2 o 3 para elegir la música que sigue");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-howto-"));
  const save = (texts: string[]) => {
    const file = path.join(dir, `${texts.length}-${texts[0].length}.json`);
    const items = DEFAULTS.screenMessages.items.map((m: any) => (m.id === "howto" ? { ...m, texts } : m));
    fs.writeFileSync(file, JSON.stringify({ screenMessages: { ...DEFAULTS.screenMessages, items } }));
    return new SettingsStore({ file }).get();
  };
  const old = ["Escribí un género: cumbia, jazz, lofi…", "Pedí una onda: tranqui, arriba, de noche", 'Escribí "más rápido" o "más lento"', "Saludá a Estelita y salís en pantalla"];
  // Only the first line is replaced; the rest stays as it was saved, the speed's line included (#697).
  assert.deepEqual(howto(save(old)), [howto(DEFAULTS)[0], ...old.slice(1)]);
  assert.deepEqual(howto(save(["Pedí lo que quieras, che"])), ["Pedí lo que quieras, che"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("C5 (#486): vote.mode is closed by default, takes only closed or open, and merges on its own", () => {
  assert.deepEqual(DEFAULTS.vote, { mode: "closed" });
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { vote: { mode: "open" } })).ok, true);
  assert.deepEqual(mergeSettings(DEFAULTS, { vote: { mode: "open" } }).vote, { mode: "open" });
  for (const mode of ["", "OPEN", "abierta", 1, null]) {
    const check = validateSettings(mergeSettings(DEFAULTS, { vote: { mode } } as any));
    assert.equal(check.ok, false, String(mode));
    assert.ok(check.errors.some((e: string) => e.startsWith("vote.mode")));
  }
  // An unknown key in it is not kept.
  assert.deepEqual(mergeSettings(DEFAULTS, { vote: { mode: "open", extra: 1 } } as any).vote, { mode: "open" });
});

test("C5 (#486): with vote.mode open the next vote that opens is today's open vote; closed again brings the options back", async (t) => {
  const { radioWith } = await import("./helpers/vote-radio.mts");
  const { lastVote, clock, settings } = await radioWith(t, ["cumbia", "reggae", "rock", "pop"]);
  assert.equal(lastVote().options.length, 3, "closed by default");
  settings.update({ vote: { mode: "open" } });
  await clock.advance(1_500);
  assert.equal(lastVote().options.length, 3, "the vote already open keeps its options");
  await clock.advance(25 * 60_000 + 2_000); // the vote closes: the next one opens, open
  assert.equal(lastVote().options, null);
  settings.update({ vote: { mode: "closed" } });
  await clock.advance(30 * 60_000 + 2_000); // the next close
  assert.equal(lastVote().options.length, 3);
});

test("#531 C3: youtube.silentWarnHours is 2 by default, from 0.5 to 24, saved and kept, and a file without it takes the default", () => {
  assert.equal(DEFAULTS.youtube.silentWarnHours, 2);
  for (const hours of [0.5, 1.5, 24]) assert.equal(validateSettings(mergeSettings(DEFAULTS, { youtube: { silentWarnHours: hours } })).ok, true, String(hours));
  for (const hours of [0, 0.25, 25, -1, "2", null, Number.NaN]) {
    const check = validateSettings(mergeSettings(DEFAULTS, { youtube: { silentWarnHours: hours } } as any));
    assert.equal(check.ok, false, String(hours));
    assert.ok(check.errors.some((e: string) => e.startsWith("youtube.silentWarnHours")));
  }
  assert.deepEqual(mergeSettings(DEFAULTS, { youtube: { silentWarnHours: 3, extra: 1 } } as any).youtube, { ...DEFAULTS.youtube, silentWarnHours: 3 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-"));
  const file = path.join(dir, "settings.json");
  const old = JSON.parse(JSON.stringify(DEFAULTS));
  delete old.youtube;
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(new SettingsStore({ file }).get().youtube, DEFAULTS.youtube);
  const store = new SettingsStore({ file });
  store.update({ youtube: { silentWarnHours: 4 } });
  assert.equal(store.get().youtube.silentWarnHours, 4, "applies live");
  assert.equal(new SettingsStore({ file }).get().youtube.silentWarnHours, 4, "kept");
  assert.throws(() => store.update({ youtube: { silentWarnHours: 48 } }));
  fs.rmSync(dir, { recursive: true, force: true });
});

// #530 C4: "Estelita y la playa" — defaults are today's beach, and each out-of-range value is refused with its reason.
test("C4 (#530): the beach settings default to today's beach and refuse out-of-range values with a reason", async () => {
  assert.deepEqual(DEFAULTS.beach, { estelitaEverySec: 150, lifeDensity: 1, peopleMax: 3, friends: true, friendPauseMin: 6 });
  const reasons = (beach: unknown) => {
    const r = validateSettings(mergeSettings(DEFAULTS, { beach } as any));
    assert.equal(r.ok, false, JSON.stringify(beach));
    return (r as { errors: string[] }).errors.join("; ");
  };
  assert.match(reasons({ peopleMax: 5 }), /beach\.peopleMax: an integer from 1 to 4/);
  assert.match(reasons({ peopleMax: 0 }), /beach\.peopleMax/);
  assert.match(reasons({ peopleMax: 2.5 }), /beach\.peopleMax/);
  assert.match(reasons({ lifeDensity: 2.5 }), /beach\.lifeDensity: from 0 to 2, in steps of 0\.25/);
  assert.match(reasons({ lifeDensity: -0.25 }), /beach\.lifeDensity/);
  assert.match(reasons({ lifeDensity: 0.3 }), /beach\.lifeDensity/);
  assert.match(reasons({ estelitaEverySec: 59 }), /beach\.estelitaEverySec: whole seconds from 60 to 900/);
  assert.match(reasons({ estelitaEverySec: 901 }), /beach\.estelitaEverySec/);
  assert.match(reasons({ friendPauseMin: 2 }), /beach\.friendPauseMin: whole minutes from 3 to 60/);
  assert.match(reasons({ friendPauseMin: 61 }), /beach\.friendPauseMin/);
  assert.match(reasons({ friends: "yes" }), /beach\.friends: true or false/);
  // In range, every value is taken.
  const ok = validateSettings(mergeSettings(DEFAULTS, { beach: { estelitaEverySec: 900, lifeDensity: 0.5, peopleMax: 3, friends: false, friendPauseMin: 60 } }));
  assert.equal(ok.ok, true);
  // A file from before the section loads with the defaults; a patch merges only the known keys.
  const old = JSON.parse(JSON.stringify(DEFAULTS));
  delete old.beach;
  assert.deepEqual(mergeSettings(DEFAULTS, old).beach, DEFAULTS.beach);
  assert.deepEqual(mergeSettings(DEFAULTS, { beach: { peopleMax: 4, extra: 1 } } as any).beach, { ...DEFAULTS.beach, peopleMax: 4 });

  // The store refuses the whole patch with the reason and keeps what it had.
  const store = new SettingsStore({});
  assert.throws(() => store.update({ beach: { peopleMax: 9 } }), /beach\.peopleMax/);
  assert.deepEqual(store.get().beach, DEFAULTS.beach);
  store.update({ beach: { peopleMax: 2, lifeDensity: 0.5 } });
  assert.deepEqual(store.get().beach, { ...DEFAULTS.beach, peopleMax: 2, lifeDensity: 0.5 });

  // The scene re-checks what reaches it: the same ranges, a bad message dropped whole.
  const { default: messages } = await import("../scene/messages.js");
  const good = { type: "beach", ...DEFAULTS.beach };
  assert.deepEqual(messages.validate(good), good);
  for (const bad of [{ peopleMax: 5 }, { lifeDensity: 3 }, { estelitaEverySec: 30 }, { friendPauseMin: 61 }, { friends: 1 }]) assert.equal(messages.validate({ ...good, ...bad }), null, JSON.stringify(bad));
});

// #527 C3: the defaults Administración shows next to a changed setting and fills with "Valores de fábrica" come from
// DEFAULTS, the one source, with the home target's zero infra rates; never the engine, the months entered or
// moderation's dates.
test("C3 (#527): factoryDefaults are DEFAULTS an admin can restore, with the home target's zero rates", () => {
  const vm = factoryDefaults("vm");
  const { engine, ...rest } = structuredClone(DEFAULTS) as any;
  assert.equal(engine, null);
  delete rest.moderation.blockedSince;
  delete rest.moderation.blockedChannelsSince;
  delete rest.infra.monthly;
  assert.deepEqual(vm, rest);
  assert.equal("engine" in vm, false);
  assert.deepEqual(factoryDefaults(), vm, "the VM is the default target");
  const home = factoryDefaults("home") as any;
  assert.deepEqual(home.infra.rates, { vmPerHour: 0, egressGbPerHour: 0, egressPerGb: 0, diskIpPerMonth: 0 });
  assert.deepEqual({ ...home, infra: null }, { ...vm, infra: null }, "only the rates differ");
  // A copy: changing it never changes DEFAULTS.
  (vm as any).blocks.blockMinutes = 99;
  assert.equal(DEFAULTS.blocks.blockMinutes, 30);
  // The store knows its target, so the control center sends the defaults that count there.
  assert.equal(new SettingsStore({ target: "home" }).target, "home");
  assert.equal(new SettingsStore().target, "vm");
});

// The YouTube quota's split and reading's paces (#513), in Administración > Chat.
test("C5 (#513): the quota split is validated: over 10,000 or a negative share is refused, a valid one applies live", () => {
  assert.deepEqual(DEFAULTS.youtube, {
    silentWarnHours: 2,
    marginUnits: 1_000, messagesUnits: 3_000, activeSeconds: 20, quietSeconds: 90, emptySeconds: 300,
    // #597: Al aire > YouTube, today's behaviour by default.
    channelId: "", privacy: "copy", quotaPerDay: null, recoverAfterMin: 6, recoverCheckMin: 2, recoverIdleMaxMin: 30, recreateMinIntervalMin: 60,
  });
  const check = (youtube: Record<string, unknown>) => validateSettings(mergeSettings(DEFAULTS, { youtube } as any));
  const refused = (youtube: Record<string, unknown>, reason: RegExp) => {
    const r = check(youtube);
    assert.equal(r.ok, false, JSON.stringify(youtube));
    if (!r.ok) assert.match(r.errors.join("; "), reason);
  };
  refused({ marginUnits: 5_000, messagesUnits: 5_001 }, /youtube: the margin and the messages' share add up to 10,000 units at most/);
  refused({ marginUnits: -1 }, /youtube\.marginUnits/);
  refused({ messagesUnits: -20 }, /youtube\.messagesUnits/);
  refused({ messagesUnits: 1.5 }, /youtube\.messagesUnits/);
  refused({ activeSeconds: 0 }, /youtube\.activeSeconds/);
  refused({ emptySeconds: 3_601 }, /youtube\.emptySeconds/);
  assert.equal(check({ marginUnits: 5_000, messagesUnits: 5_000 }).ok, true, "exactly 10,000: reading gets nothing, but it is a split");
  assert.equal(check({ marginUnits: 0, messagesUnits: 0 }).ok, true);
  // A patch merges key by key, and only the section's keys.
  assert.deepEqual(mergeSettings(DEFAULTS, { youtube: { marginUnits: 1_500, other: 1 } } as any).youtube, { ...DEFAULTS.youtube, marginUnits: 1_500 });

  // Applied live: the store announces it, and a refused one changes nothing.
  const store = new SettingsStore();
  const seen: number[] = [];
  store.on("change", (s) => seen.push(s.youtube.messagesUnits));
  store.update({ youtube: { marginUnits: 1_500, messagesUnits: 2_500 } });
  assert.deepEqual(seen, [2_500]);
  assert.equal(store.get().youtube.marginUnits, 1_500);
  assert.throws(() => store.update({ youtube: { messagesUnits: 9_000 } }), /10,000 units at most/);
  assert.equal(store.get().youtube.messagesUnits, 2_500);
  assert.deepEqual(seen, [2_500]);
});

test("C5 (#513): a settings file from before the split loads with its defaults", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-yt-"));
  try {
    const file = path.join(dir, "settings.json");
    const { youtube: _gone, ...older } = DEFAULTS as any;
    fs.writeFileSync(file, JSON.stringify({ ...older, rounds: { repliesPerDay: 120 } }));
    const store = new SettingsStore({ file });
    assert.equal(store.get().rounds.repliesPerDay, 120, "the file was read");
    assert.deepEqual(store.get().youtube, DEFAULTS.youtube);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("C3: blockDays 7 keeps a blocked channel and name for 7 days and drops them after; 0 and 31 are refused, 30 kept", () => {
  const DAY = 86_400_000;
  const t = Date.parse("2026-12-01T12:00:00Z");
  const store = new SettingsStore({ now: () => t });
  store.update({ moderation: { blockDays: 7, blockedChannels: ["UC-troll"], blockedAuthors: ["@viejo"] } });
  assert.deepEqual(expireBlocked(store.get(), t + 7 * DAY).moderation.blockedChannels, ["UC-troll"]);
  assert.deepEqual(expireBlocked(store.get(), t + 7 * DAY).moderation.blockedAuthors, ["@viejo"]);
  assert.deepEqual(expireBlocked(store.get(), t + 7 * DAY + 1).moderation.blockedChannels, []);
  assert.deepEqual(expireBlocked(store.get(), t + 7 * DAY + 1).moderation.blockedAuthors, []);
  assert.throws(() => store.update({ moderation: { blockDays: 31 } }), /moderation\.blockDays: whole days from 1 to 30/);
  assert.throws(() => store.update({ moderation: { blockDays: 0 } }), /moderation\.blockDays/);
  assert.equal(store.get().moderation.blockDays, 7);
  assert.equal(store.update({ moderation: { blockDays: 30 } }).moderation.blockDays, 30);
  assert.throws(() => store.update({ moderation: { strikesToBlock: 0 } }), /moderation\.strikesToBlock: an integer from 1 to 10/);
  assert.throws(() => store.update({ moderation: { strikesToBlock: 11 } }), /moderation\.strikesToBlock/);
  assert.equal(store.update({ moderation: { strikesToBlock: 2 } }).moderation.strikesToBlock, 2);
  assert.deepEqual([DEFAULTS.moderation.strikesToBlock, DEFAULTS.moderation.blockDays], [3, 30]);
});

// ---- #515 C7: the bottom's timings are settings: the vote panel's moments and the band's order ----------------------

test("#515 C7: the defaults carry the panel's moments and the band's order, the values of the issue", () => {
  assert.deepEqual(DEFAULTS.screenMessages.panel, {
    open: { enabled: true, sec: 15 },
    moved: { enabled: true, sec: 20 },
    beforeClose: { enabled: true, sec: 60 },
    result: { enabled: true, sec: 15 },
  });
  assert.deepEqual(DEFAULTS.screenMessages.order, ["playing", "vote", "howto"]);
  const vote = DEFAULTS.screenMessages.items.find((m) => m.id === "vote")!;
  assert.deepEqual([vote.everySec, vote.showSec], [30, 8], "how often the band shows the vote, and how long");
});

test("#515 C7: a moment's seconds, the vote line's frequency and a band line's duration apply through the store; a bad value is refused with its reason and changes nothing", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-")), "settings.json");
  const store = new SettingsStore({ file });
  const changes: any[] = [];
  store.on("change", (s: any) => changes.push(s));
  const sm = store.get().screenMessages;
  // Only the moments: the items and the order stay as they are.
  const next = store.update({ screenMessages: { panel: { ...sm.panel, moved: { enabled: true, sec: 45 } } } } as any);
  assert.equal(next.screenMessages.panel.moved.sec, 45);
  assert.deepEqual(next.screenMessages.items, sm.items);
  assert.deepEqual(next.screenMessages.order, sm.order);
  // Only the items (what Mensajes en pantalla saved before #515): the moments stay.
  const items = sm.items.map((m) => (m.id === "vote" ? { ...m, everySec: 90 } : m.id === "playing" ? { ...m, showSec: 12 } : m));
  const after = store.update({ screenMessages: { items } } as any);
  assert.equal(after.screenMessages.items.find((m) => m.id === "vote")!.everySec, 90);
  assert.equal(after.screenMessages.items.find((m) => m.id === "playing")!.showSec, 12);
  assert.equal(after.screenMessages.panel.moved.sec, 45);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).screenMessages.panel.moved.sec, 45, "saved");
  assert.ok(changes.length >= 2, "each change is announced, so the scene gets it live");
  // Refused with its reason; nothing changes.
  const refused = (patch: unknown, reason: RegExp) => {
    assert.throws(() => store.update({ screenMessages: patch } as any), reason, JSON.stringify(patch));
    assert.equal(store.get().screenMessages.panel.moved.sec, 45);
  };
  refused({ panel: { ...sm.panel, moved: { enabled: true, sec: 4 } } }, /screenMessages\.panel\.moved\.sec: whole seconds from 5 to 300/);
  refused({ panel: { ...sm.panel, moved: { enabled: true, sec: 301 } } }, /screenMessages\.panel\.moved\.sec: whole seconds from 5 to 300/);
  refused({ panel: { ...sm.panel, open: { enabled: true, sec: 7.5 } } }, /screenMessages\.panel\.open\.sec/);
  refused({ panel: { ...sm.panel, beforeClose: { enabled: true, sec: 9 } } }, /screenMessages\.panel\.beforeClose\.sec: whole seconds from 10 to 300/);
  refused({ panel: { ...sm.panel, result: { enabled: "yes", sec: 15 } } }, /screenMessages\.panel\.result\.enabled: true or false/);
  refused({ panel: { ...sm.panel, extra: { enabled: true, sec: 15 } } }, /screenMessages\.panel: open, moved, beforeClose and result/);
  refused({ panel: { open: sm.panel.open } }, /screenMessages\.panel: open, moved, beforeClose and result/);
  refused({ order: ["vote", "playing"] }, /screenMessages\.order: playing, vote and howto, each once/);
  refused({ order: ["vote", "vote", "howto"] }, /screenMessages\.order/);
  refused({ order: ["vote", "playing", "tips"] }, /screenMessages\.order/);
  refused({ items: items.map((m) => (m.id === "vote" ? { ...m, everySec: 5 } : m)) }, /everySec: whole seconds from 10/);
  refused({ items: items.map((m) => (m.id === "playing" ? { ...m, showSec: 2 } : m)) }, /showSec: whole seconds from 3/);
  // The order applies whole.
  assert.deepEqual(store.update({ screenMessages: { order: ["howto", "vote", "playing"] } } as any).screenMessages.order, ["howto", "vote", "playing"]);
});

test("#515 C7: a settings file saved before the panel's moments loads with their defaults, the rest kept, and is saved once with them", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-settings-")), "settings.json");
  const saved = JSON.parse(JSON.stringify(DEFAULTS));
  delete saved.screenMessages.panel;
  delete saved.screenMessages.order;
  saved.screenMessages.items[0].texts = ["Música hecha con IA, al instante"];
  fs.writeFileSync(file, JSON.stringify(saved));
  const logs: string[] = [];
  const got = new SettingsStore({ file, log: (l: string) => logs.push(l) }).get();
  assert.deepEqual(got.screenMessages.panel, DEFAULTS.screenMessages.panel);
  assert.deepEqual(got.screenMessages.order, DEFAULTS.screenMessages.order);
  assert.equal(got.screenMessages.items[0].texts[0], "Música hecha con IA, al instante");
  assert.ok(!logs.some((l) => /ignored/.test(l)), logs.join("\n"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).screenMessages.panel, DEFAULTS.screenMessages.panel, "saved with them");
});

test("#597: Al aire > YouTube's values are checked against their bounds, and reach the client in ms", () => {
  const check = (youtube: Record<string, unknown>) => validateSettings(mergeSettings(DEFAULTS, { youtube } as any));
  const refused = (youtube: Record<string, unknown>, reason: RegExp) => {
    const r = check(youtube);
    assert.equal(r.ok, false, JSON.stringify(youtube));
    if (!r.ok) assert.match(r.errors.join("; "), reason);
  };
  for (const [key, [min, max]] of Object.entries({ recoverAfterMin: [2, 30], recoverCheckMin: [1, 10], recoverIdleMaxMin: [5, 120], recreateMinIntervalMin: [30, 240] })) {
    refused({ [key]: min - 1 }, new RegExp(`youtube\\.${key}`));
    refused({ [key]: max + 1 }, new RegExp(`youtube\\.${key}`));
    assert.equal(check({ [key]: min }).ok, true);
    assert.equal(check({ [key]: max }).ok, true);
  }
  refused({ quotaPerDay: 999 }, /youtube\.quotaPerDay/);
  refused({ quotaPerDay: 1_000_001 }, /youtube\.quotaPerDay/);
  assert.equal(check({ quotaPerDay: 1_000 }).ok, true);
  assert.equal(check({ quotaPerDay: null }).ok, true);
  refused({ privacy: "secret" }, /youtube\.privacy/);
  for (const privacy of ["copy", "public", "unlisted", "private"]) assert.equal(check({ privacy }).ok, true);
  refused({ channelId: "UCshort" }, /youtube\.channelId/);
  refused({ channelId: " UCabcdefghijklmnopqrstuv" }, /youtube\.channelId/);
  assert.equal(check({ channelId: "UCabcdefghijklmnopqrstuv" }).ok, true);
  assert.deepEqual(youtubeLive(mergeSettings(DEFAULTS, { youtube: { recoverAfterMin: 12, quotaPerDay: 50_000, privacy: "unlisted" } })), {
    quotaPerDay: 50_000, recoverAfterMs: 12 * 60_000, recoverCheckMs: 2 * 60_000, recoverIdleMaxMs: 30 * 60_000, recreateMinIntervalMs: 60 * 60_000, privacy: "unlisted", channelId: "", streamKey: "live",
  });
  // The chosen stream key reaches the client too: the broadcast recovery stays off while it is the test key.
  assert.equal(youtubeLive(mergeSettings(DEFAULTS, { transmission: { streamKey: "test" } })).streamKey, "test");
});

test("#518: announcements merge kind by kind and a refused template keeps the stored settings", () => {
  const store = new SettingsStore();
  store.update({ announcements: { reminder: { everyMinutes: 20 } } });
  assert.equal(store.get().announcements.reminder.everyMinutes, 20);
  assert.equal(store.get().announcements.reminder.text, DEFAULTS.announcements.reminder.text, "the rest of the kind stays");
  assert.throws(() => store.update({ announcements: { result: { text: "Ganó {genero}, seguinos en www.x.com" } } }), /announcements\.result\.text: contains a link/);
  assert.equal(store.get().announcements.result.text, DEFAULTS.announcements.result.text);
});
