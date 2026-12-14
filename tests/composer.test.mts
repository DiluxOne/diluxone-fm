import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MUSIC_DEFAULTS, validateMusicSettings } from "../controller/music-settings.ts";
import { createComposer, composerInput, genreRules } from "../controller/composer.ts";
import type { BrainResult } from "../controller/brain.ts";

const require = createRequire(import.meta.url);
const sheet = require("../scene/sheet.js");
const trackSchema = require("../schema/track.schema.json");
const genres = require("../scene/genres.js");

const context = { genre: "cumbia", vibe: "upbeat", bpm: 94 };
const good = (input: any) => sheet.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 42 });
const usage = { inputTokens: 300, cacheCreationTokens: 1800, cacheReadTokens: 0, outputTokens: 900, costUsd: 0.004 };

test("music settings: defaults, ranges and validation", () => {
  assert.equal(validateMusicSettings({}).ok, true);
  const ok = validateMusicSettings({ creativity: 0.9, trackMinutes: 6, model: "sonnet" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.settings.creativity, 0.9);
    assert.equal(ok.settings.repetition, MUSIC_DEFAULTS.repetition);
    assert.equal(ok.settings.model, "sonnet");
  }
  for (const bad of [{ creativity: 2 }, { complexity: -1 }, { trackMinutes: 0.2 }, { trackMinutes: 60 }, { composer: "gpt" }, { model: "opus-max" }, { surprises: "lots" }]) {
    assert.equal(validateMusicSettings(bad).ok, false, JSON.stringify(bad));
  }
});

test("the composer's input carries the controls, the palette, the genre's rules and what not to repeat", () => {
  const previous = sheet.summary(good(context));
  const input = composerInput(context, { ...MUSIC_DEFAULTS, creativity: 0.8 }, [previous], "Cumbia de la espuma");
  assert.equal(input.genre, "cumbia");
  assert.equal(input.vibe, "upbeat");
  assert.equal(input.controls.creativity, 0.8);
  assert.deepEqual(input.palette, sheet.PALETTES.cumbia);
  // The preset's rules: grooves by id and name, the defining lanes, modes, the bible's progressions, cells.
  assert.equal(input.rules.grooves.length, sheet.GROOVES.cumbia);
  assert.deepEqual(input.rules.grooves[0], { id: 0, name: "clásica", percussion: genres.get("cumbia").grooves[0].percussion, bass: "R~~~--8-5~~~--5-", comp: "--x---x---x---x-", variations: genres.get("cumbia").grooves[0].variations });
  assert.deepEqual(input.rules.defining, ["guiroLong", "guiroShort"]);
  assert.ok(input.rules.modes.includes("minor"));
  assert.ok(input.rules.progressions.some((p: string) => p.startsWith("i – iv – V7")));
  assert.ok(input.rules.melody.cells.length > 0);
  assert.equal(composerInput({ genre: "jazz", vibe: "night", bpm: 80 }, MUSIC_DEFAULTS, []).rules.grooves[0].walking_bass, true);
  assert.ok(input.target_bars > 40);
  assert.deepEqual(input.previous, [previous]);
  assert.equal(input.title_hint, "Cumbia de la espuma");
});

test("a cumbia block's composer input carries every groove's grids per role and the preset's melodic cells (C1)", () => {
  const preset = genres.get("cumbia");
  const rules = genreRules("cumbia", "upbeat");
  const input = composerInput({ genre: "cumbia", vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []);
  for (const r of [rules, input.rules]) {
    assert.equal(r.grooves.length, preset.grooves.length);
    preset.grooves.forEach((g: any, id: number) => {
      const sent = r.grooves[id];
      assert.equal(sent.id, id);
      assert.equal(sent.name, g.name);
      assert.deepEqual(sent.percussion, g.percussion, `${g.name} percussion`);
      assert.equal(sent.bass, g.bass, `${g.name} bass`);
      assert.equal(sent.comp, g.comp, `${g.name} comp`);
      if (g.variations) assert.deepEqual(sent.variations, g.variations, `${g.name} variations`);
    });
    assert.deepEqual(r.melody.cells, preset.melody.cells);
    assert.ok(r.melody.cells.length > 0);
  }
  // Compact: the grooves stay small enough for every call.
  assert.ok(JSON.stringify(rules.grooves).length < 2500, `${JSON.stringify(rules.grooves).length} bytes`);
  // The prompt asks for a lead that fits the grids and the cells.
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "prompts", "track.md"), "utf8"), /melody\.cells/);
});

test("the composer knows the new genres: palette inside the track schema, their rules and the folklore grid", () => {
  const props = trackSchema.properties;
  for (const genre of ["rock", "pop", "cuarteto", "chacarera", "zamba"]) {
    assert.ok(props.genre.enum.includes(genre), genre);
    const input = composerInput({ genre, vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []);
    for (const role of ["comp", "lead", "bass"] as const) for (const name of input.palette[role]) assert.ok(props.instruments.properties[role].enum.includes(name), `${genre} ${role} ${name}`);
    assert.ok(input.rules.grooves.length >= 4, genre);
  }
  assert.equal(composerInput({ genre: "rock", vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []).palette.comp[0], "drive");
  const folk = composerInput({ genre: "chacarera", vibe: "chill", bpm: 94 }, MUSIC_DEFAULTS, []).rules;
  assert.equal(folk.swing, "triplet");
  assert.equal(folk.meter.engine_beat, "dotted_quarter");
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "prompts", "track.md"), "utf8"), /"triplet"/);
});

test("Claude's sheet is validated and used, with its usage", async () => {
  let calls = 0;
  const composer = createComposer({
    brain: async (input: any): Promise<BrainResult> => (calls++, { ok: true, decision: good(input), durationMs: 8000, usage }),
    settings: () => MUSIC_DEFAULTS,
  });
  const r = await composer.compose(context);
  assert.equal(calls, 1);
  assert.equal(r.source, "claude");
  assert.equal(r.sheet.genre, "cumbia");
  assert.deepEqual(r.usage, usage);
  assert.equal(r.durationMs, 8000);
});

test("falls back to the procedural generator when Claude fails, is off, or writes nonsense", async () => {
  const failing = createComposer({ brain: async () => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 60000 }), settings: () => MUSIC_DEFAULTS });
  const a = await failing.compose(context);
  assert.equal(a.source, "procedural");
  assert.equal(a.error, "timeout");
  assert.deepEqual(sheet.validate(a.sheet, context), a.sheet);

  const nonsense = createComposer({ brain: async () => ({ ok: true, decision: { title: "x" }, durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const b = await nonsense.compose(context);
  assert.equal(b.source, "procedural");
  assert.match(b.error || "", /invalid/);

  let called = false;
  const off = createComposer({ brain: async () => ((called = true), { ok: false, error: "x", usageLimit: false, durationMs: 1 }), settings: () => ({ ...MUSIC_DEFAULTS, composer: "procedural" }) });
  const c = await off.compose(context);
  assert.equal(called, false);
  assert.equal(c.source, "procedural");
});

test("the composer works inside the current genre and vibe, and remembers what it played", async () => {
  const inputs: any[] = [];
  const composer = createComposer({
    brain: async (input: any) => (inputs.push(input), { ok: true, decision: { ...good(input), genre: "jazz", vibe: "night" }, durationMs: 5 }),
    settings: () => MUSIC_DEFAULTS,
  });
  const first = await composer.compose(context);
  assert.equal(first.sheet.genre, "cumbia");
  assert.equal(first.sheet.vibe, "upbeat");
  await composer.compose(context);
  assert.equal(inputs[1].previous.length, 1);
  assert.equal(inputs[1].previous[0].title, first.sheet.title);
});

test("an hourly cap keeps the plan safe", async () => {
  let calls = 0;
  let now = 0;
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => ({ ...MUSIC_DEFAULTS, maxCompositionsPerHour: 2 }),
    now: () => now,
  });
  for (let i = 0; i < 4; i++) await composer.compose(context);
  assert.equal(calls, 2);
  now += 3600_001;
  await composer.compose(context);
  assert.equal(calls, 3);
});

test("with Claude switched off by the control center, the generator writes the sheet", async () => {
  let called = false;
  const composer = createComposer({ brain: async (input: any) => ((called = true), { ok: true, decision: good(input), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const r = await composer.compose(context, undefined, { claude: false });
  assert.equal(called, false);
  assert.equal(r.source, "procedural");
});

test("compositions go to the daily usage summary", async () => {
  const { UsageLog } = await import("../controller/usage.ts");
  const log = new UsageLog({ now: () => Date.parse("2026-10-25T15:00:00Z") });
  log.composition({ at: Date.parse("2026-10-25T15:00:00Z"), source: "claude", durationMs: 21000, usage, failed: false });
  log.composition({ at: Date.parse("2026-10-25T15:05:00Z"), source: "procedural", durationMs: 60000, failed: true });
  const day = log.today();
  assert.equal(day.compositions, 2);
  assert.equal(day.compositionsByClaude, 1);
  assert.equal(day.compositionErrors, 1);
  assert.equal(day.composerMs, 81000);
  assert.equal(day.outputTokens, 900);
  assert.equal(day.cacheCreationTokens, 1800);
  assert.equal(day.costUsd, 0.004);
});

// ---- artist profiles shape the composition through style traits only (#149) ---------------------------------

const profiles = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "presets", "artists", "artists.json"), "utf8")).artists;
const plainWords = (text: string) => ` ${text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
// The profile's own name, aliases and song keywords that a text names, as whole words without accents or case.
function namesOwn(profile: any, text: string): string[] {
  const t = plainWords(text);
  return [profile.name, ...profile.aliases, ...(profile.songKeywords || [])].filter((x) => plainWords(x).trim() && t.includes(plainWords(x)));
}
// Only the values: the keys ("harmony", "production") are the contract's words, not the profile's.
const values = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(values) : v && typeof v === "object" ? Object.values(v).flatMap(values) : []);

test("styleFor gives every profile's traits for its genre, and never its name, an alias or a song keyword (C1)", async () => {
  const { loadArtists, styleFor } = await import("../controller/artists.ts");
  const genres = require("../scene/genres.js");
  const { artists } = loadArtists();
  assert.ok(artists.length > 150);
  for (const a of artists) {
    const p = profiles.find((x: any) => x.id === a.id);
    const style = styleFor(a.id, a.genre)!;
    assert.ok(style, a.id);
    assert.deepEqual(namesOwn(p, values(style).join(" | ")), [], a.id);
    const [lo, hi] = genres.get(a.genre).tempo.range;
    assert.ok(lo <= style.tempo[0] && style.tempo[0] <= style.tempo[1] && style.tempo[1] <= hi, `${a.id} ${style.tempo}`);
    for (const role of ["lead", "comp"] as const) for (const name of style.instruments[role]) assert.ok(sheet.PALETTES[a.genre][role].includes(name), `${a.id} ${role} ${name}`);
    for (const key of ["avoid", "sources", "aliases", "songKeywords", "name", "id"]) assert.equal(key in style, false);
  }
  const calamaro = styleFor("andres_calamaro", "rock")!;
  assert.deepEqual(calamaro, {
    descriptor: "rock rioplatense crudo con piano y armónica",
    tempo: [76, 104],
    meter_feel: "4/4 · straight",
    key_mode: profiles.find((x: any) => x.id === "andres_calamaro").overlay.keyMode,
    harmony: profiles.find((x: any) => x.id === "andres_calamaro").overlay.harmony,
    rhythm_section: profiles.find((x: any) => x.id === "andres_calamaro").overlay.rhythmSection,
    production: profiles.find((x: any) => x.id === "andres_calamaro").overlay.production,
    instruments: { lead: ["guitar", "piano"], comp: ["piano", "guitar"] },
  });
  // The four profiles whose overlay names them lose that phrase and keep the rest.
  assert.equal(styleFor("piazzolla", "jazz")!.descriptor, "con bandoneón, contrapunto y 3-3-2");
  assert.equal(styleFor("gloria_estefan", "pop")!.harmony, "Son/pop.");
  assert.equal(styleFor("gloria_estefan", "pop")!.rhythm_section, "Son.");
  assert.equal(styleFor("divididos", "rock")!.rhythm_section, "Batería potente (Ricardo / Arnedo); folklore rockero.");
  assert.equal(styleFor("los_piojos", "rock")!.rhythm_section, "Stone en corcheas o candombe en.");
  // No profile, or a genre we don't play: no style.
  assert.equal(styleFor("nobody", "rock"), null);
  assert.equal(styleFor("andres_calamaro", "polka"), null);
});

test("the composer's input carries the style's traits and descriptor, never who it is (C1)", async () => {
  const { styleFor } = await import("../controller/artists.ts");
  const p = profiles.find((x: any) => x.id === "andres_calamaro");
  const style = styleFor("andres_calamaro", "rock")!;
  const input = composerInput({ genre: "rock", vibe: "night", bpm: 90 }, MUSIC_DEFAULTS, [], undefined, style);
  assert.deepEqual(input.artist_style, style);
  assert.deepEqual(namesOwn(p, JSON.stringify(input)), []);
  assert.equal("style" in composerInput({ genre: "rock", vibe: "night", bpm: 90 }, MUSIC_DEFAULTS, []), false);

  // Through compose: the brain gets the profile's traits by id.
  const inputs: any[] = [];
  const composer = createComposer({ brain: async (i: any) => (inputs.push(i), { ok: true, decision: good(i), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  await composer.compose({ genre: "rock", vibe: "night", bpm: 110 }, undefined, { style: "andres_calamaro" });
  assert.deepEqual(inputs[0].artist_style, style);
  assert.equal(inputs[0].bpm, 104, "the bpm inside the style's tempo");
  for (const a of profiles) assert.deepEqual(namesOwn(a, values(composerInput({ genre: "rock", vibe: "night", bpm: 90 }, MUSIC_DEFAULTS, [], undefined, styleFor(a.id, "rock")).artist_style).join(" | ")), [], a.id);
});

test("Claude's sheet for a style keeps its tempo and its lead and comp instruments (C2)", async () => {
  const { styleFor } = await import("../controller/artists.ts");
  const style = styleFor("andres_calamaro", "rock")!;
  const inputs: any[] = [];
  const offStyle = (input: any) => ({ ...good(input), instruments: { comp: "drive", lead: "sax", bass: "punch" }, tempo_nudge: 4 });
  const composer = createComposer({ brain: async (input: any) => (inputs.push(input), { ok: true, decision: offStyle(input), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  for (const bpm of [70, 90, 104, 110]) {
    const r = await composer.compose({ genre: "rock", vibe: "upbeat", bpm }, undefined, { style: "andres_calamaro" });
    assert.equal(r.source, "claude");
    const played = inputs.at(-1).bpm + (r.sheet.tempo_nudge as number);
    assert.ok(played >= style.tempo[0] && played <= style.tempo[1], `${bpm}: ${played} inside ${style.tempo}`);
    const sheetIns = r.sheet.instruments as Record<string, string>;
    assert.ok(style.instruments.lead.includes(sheetIns.lead), sheetIns.lead);
    assert.ok(style.instruments.comp.includes(sheetIns.comp), sheetIns.comp);
    assert.equal(sheetIns.bass, "punch", "the bass is the genre's");
  }
  // The profile's 72 is below rock's 76: the range is the intersection.
  assert.deepEqual(style.tempo, [76, 104]);
});

test("with Claude off, the generator writes the style's sheet: same tempo and instruments (C3)", async () => {
  const { styleFor } = await import("../controller/artists.ts");
  const style = styleFor("andres_calamaro", "rock")!;
  let called = false;
  const composer = createComposer({ brain: async (input: any) => ((called = true), { ok: true, decision: good(input), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  for (const bpm of [70, 80, 100, 110]) {
    for (let i = 0; i < 20; i++) {
      const r = await composer.compose({ genre: "rock", vibe: "night", bpm }, undefined, { claude: false, style: "andres_calamaro" });
      assert.equal(r.source, "procedural");
      const played = Math.max(style.tempo[0], Math.min(style.tempo[1], bpm)) + (r.sheet.tempo_nudge as number);
      assert.ok(played >= style.tempo[0] && played <= style.tempo[1], `${bpm}: ${played}`);
      const ins = r.sheet.instruments as Record<string, string>;
      assert.ok(style.instruments.lead.includes(ins.lead), ins.lead);
      assert.ok(style.instruments.comp.includes(ins.comp), ins.comp);
    }
  }
  assert.equal(called, false);
});

test("a sheet title with a word of the style's artist is never played: the generator writes it (C4)", async () => {
  const composer = createComposer({ brain: async (input: any) => ({ ok: true, decision: { ...good(input), title: "Flaca en la orilla" }, durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const styled = await composer.compose({ genre: "rock", vibe: "night", bpm: 90 }, undefined, { style: "andres_calamaro" });
  assert.equal(styled.source, "procedural");
  assert.doesNotMatch(styled.sheet.title, /flaca|calamaro/i);
  // Without that style, "flaca" is an everyday word.
  assert.equal((await composer.compose({ genre: "rock", vibe: "night", bpm: 90 })).source, "claude");
});

// ---- the ratings (the Listening room): references and avoid (C4) -----------------------------------------------

import { Storage } from "../controller/storage.ts";

test("C4: the composer's input carries the best-rated sheets as references and the worst-rated traits as avoid, for that genre and vibe only", async () => {
  const storage = Storage.open(":memory:");
  const at = Date.parse("2026-10-25T10:00:00-03:00");
  const keep = (genre: string, vibe: string, seed: number, rating: number | null, bpm = 94) => {
    const id = storage.recordTrack({ at: at + seed * 1000, number: seed, sheet: sheet.generate({ genre, vibe, bpm, minutes: 3, seed }), bpm, source: "claude" });
    if (rating !== null) storage.rateTrack(id, rating, at);
    return sheet.generate({ genre, vibe, bpm, minutes: 3, seed });
  };
  const five = keep("cumbia", "upbeat", 1, 5, 96);
  const four = keep("cumbia", "upbeat", 2, 4);
  keep("cumbia", "upbeat", 3, 3); // in between: neither
  const fourToo = keep("cumbia", "upbeat", 4, 4);
  keep("cumbia", "upbeat", 5, 4); // a fourth good one: only 3 go
  const one = keep("cumbia", "upbeat", 6, 1);
  const two = keep("cumbia", "upbeat", 7, 2);
  keep("cumbia", "upbeat", 8, null);
  keep("cumbia", "chill", 9, 5); // another vibe
  keep("rock", "upbeat", 10, 1); // another genre

  const inputs: any[] = [];
  const composer = createComposer({
    settings: () => MUSIC_DEFAULTS,
    ratings: (genre, vibe, style) => storage.ratedSheets(genre, vibe, style),
    brain: async (input: any): Promise<BrainResult> => (inputs.push(input), { ok: true, decision: good(input), durationMs: 5, usage }),
  });
  await composer.compose(context);
  const input = inputs[0];
  // Best first (5, then the newest 4s), at most 3, each its summary plus bpm.
  assert.deepEqual(input.references, [{ ...sheet.summary(five), bpm: 96 }, { ...sheet.summary(keep("cumbia", "upbeat", 5, null)), bpm: 94 }, { ...sheet.summary(fourToo), bpm: 94 }]);
  assert.ok(!input.references.some((r: any) => r.title === sheet.summary(four).title), "only 3 references");
  // Worst first: their key and mode, progression, grooves and instruments.
  const traits = (s: any) => {
    const x = sheet.summary(s);
    return { key_mode: `${x.key} ${x.mode}`, progression: x.progression, grooves: x.grooves, instruments: x.instruments };
  };
  assert.deepEqual(input.avoid, [traits(one), traits(two)]);
  // Another genre or vibe learns nothing from these.
  await composer.compose({ genre: "jazz", vibe: "night", bpm: 80 });
  assert.equal(inputs[1].references, undefined);
  assert.equal(inputs[1].avoid, undefined);
  await composer.compose({ genre: "cumbia", vibe: "chill", bpm: 94 });
  assert.equal(inputs[2].references.length, 1);
  assert.equal(inputs[2].avoid, undefined);
  // The brief the Listening room keeps has none of it.
  const kept = await composer.compose(context);
  assert.equal(kept.brief!.references, undefined);
  assert.equal(kept.brief!.avoid, undefined);
});

test("C4: a style learns only from its own rated tracks: a villera 5 is no reference for clásica, a clásica 1 no avoid for villera", async () => {
  const storage = Storage.open(":memory:");
  const at = Date.parse("2026-10-25T10:00:00-03:00");
  const keep = (style: string | undefined, seed: number, rating: number) => {
    const s = sheet.generate({ genre: "cumbia", ...(style && { style }), vibe: "upbeat", bpm: 96, minutes: 3, seed });
    storage.rateTrack(storage.recordTrack({ at: at + seed * 1000, number: seed, sheet: s, bpm: 96, source: "claude" }), rating, at);
    return s;
  };
  const villera = keep("villera", 1, 5);
  const clasica = keep(undefined, 2, 1);
  const clasicaToo = keep("clasica", 3, 4); // the genre's first style, named or not, is the same
  const inputs: any[] = [];
  const composer = createComposer({
    settings: () => MUSIC_DEFAULTS,
    ratings: (genre, vibe, style) => storage.ratedSheets(genre, vibe, style),
    brain: async (input: any): Promise<BrainResult> => (inputs.push(input), { ok: true, decision: good(input), durationMs: 5, usage }),
  });
  await composer.compose({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 96 });
  assert.deepEqual([inputs[0].references.map((r: any) => r.title), inputs[0].avoid], [[sheet.summary(villera).title], undefined]);
  await composer.compose({ genre: "cumbia", vibe: "upbeat", bpm: 96 });
  assert.deepEqual(inputs[1].references.map((r: any) => r.title), [sheet.summary(clasicaToo).title]);
  assert.equal(inputs[1].avoid.length, 1);
  assert.deepEqual(inputs[1].avoid[0].progression, sheet.summary(clasica).progression);
  // Another style learns nothing from them.
  assert.equal(storage.ratedSheets("cumbia", "upbeat", "pop").best.length, 0);
});

test("C4: the generator gets the same lists when it writes the sheet, and a failing record changes nothing", async () => {
  const worst = sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed: 3 });
  const rated = { best: [], worst: [{ sheet: worst, bpm: 94 }] };
  const composer = createComposer({ settings: () => ({ ...MUSIC_DEFAULTS, composer: "procedural" }), ratings: () => rated, brain: async () => assert.fail("not called") });
  const s = sheet.summary(worst);
  for (let i = 0; i < 20; i++) {
    const c = await composer.compose(context);
    assert.equal(c.source, "procedural");
    assert.notEqual(`${c.sheet.key} ${c.sheet.mode}`, `${s.key} ${s.mode}`);
    assert.notEqual(sheet.summary(c.sheet).progression, s.progression);
  }
  const inputs: any[] = [];
  const failing = createComposer({ settings: () => MUSIC_DEFAULTS, ratings: () => { throw new Error("database is locked"); }, brain: async (input: any): Promise<BrainResult> => (inputs.push(input), { ok: true, decision: good(input), durationMs: 5, usage }) });
  const c = await failing.compose(context);
  assert.equal(c.source, "claude");
  assert.equal(inputs[0].references, undefined);
  assert.equal(inputs[0].avoid, undefined);
});

test("C4: the track prompt explains references and avoid", () => {
  const prompt = fs.readFileSync(path.join(import.meta.dirname, "..", "prompts", "track.md"), "utf8");
  assert.match(prompt, /"references"/);
  assert.match(prompt, /"avoid"/);
});

test("C5: the track prompt asks for a hook that comes back in every chorus, a song form and the genre's progressions, and keeps it original", () => {
  const prompt = fs.readFileSync(path.join(import.meta.dirname, "..", "prompts", "track.md"), "utf8");
  // A memorable hook, the motif, back in every chorus (B).
  assert.match(prompt, /hook/i);
  assert.match(prompt, /every chorus/i);
  assert.match(prompt, /"B"[^.\n]*chorus|chorus[^.\n]*"B"/i);
  // The song form, scaled to target_bars.
  assert.match(prompt, /intro, verse, chorus, verse, chorus, bridge, chorus/i);
  assert.match(prompt, /"rules\.forms"/);
  // Harmony that follows the genre's progressions, one per section, chromatic only where the rules allow it.
  assert.match(prompt, /one progression (from|of) "rules\.progressions" per section/i);
  assert.match(prompt, /"rules\.chromatic"/);
  // Still original: never quote a melody, riff, hook or lyric, never name an artist.
  assert.match(prompt, /never quote or imitate a known melody, riff, hook or lyric/i);
  assert.match(prompt, /never name a real artist or song/i);
  // The rules carry what the prompt reads.
  assert.equal(genreRules("pop", "upbeat").chromatic, false);
  assert.equal(genreRules("jazz", "chill").chromatic, true);
  assert.ok(genreRules("pop", "upbeat").forms!.every((f: string) => f.split(" ").filter((n) => n === "B").length >= 2));
  assert.deepEqual(genreRules("cumbia", "upbeat", "villera").forms, genreRules("cumbia", "upbeat").forms);
  assert.equal(genreRules("jazz", "chill").forms, undefined);
});

test("C3: a cumbia villera track is composed with villera's palette, rules and tempo, by Claude or the generator", async () => {
  const genres = require("../scene/genres.js");
  const villera = genres.get("cumbia", "villera");
  const input = composerInput({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []);
  assert.equal(input.style, "villera");
  assert.deepEqual(input.palette, villera.instruments);
  assert.equal(input.rules.name, "cumbia villera");
  assert.equal(input.rules.grooves.length, villera.grooves.length);
  // an unknown style is the genre's own
  const plain = composerInput({ genre: "cumbia", style: "metal", vibe: "upbeat", bpm: 100 }, MUSIC_DEFAULTS, []);
  assert.equal("style" in plain, false);
  assert.deepEqual(plain.palette, genres.get("cumbia").instruments);
  // Claude's sheet keeps the style; the bpm goes into villera's range
  const inputs: any[] = [];
  const composer = createComposer({ brain: async (i: any) => (inputs.push(i), { ok: true, decision: good(i), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  const byClaude = await composer.compose({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 84 });
  assert.equal(inputs[0].bpm, villera.tempo.range[0]);
  assert.equal(byClaude.source, "claude");
  assert.equal(byClaude.sheet.style, "villera");
  assert.ok(villera.instruments.lead.includes((byClaude.sheet as any).instruments.lead));
  // the generator too
  const off = await composer.compose({ genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 100 }, undefined, { claude: false });
  assert.equal(off.source, "procedural");
  assert.equal(off.sheet.style, "villera");
  assert.equal(off.brief?.style, "villera");
});

// ---- the repertoire: well-rated stored sheets replayed instead of composing (#333) ----------------------------

const HOUR = 3600_000;
const repertoireOn = (mode: string, extra: Record<string, unknown> = {}) => ({ ...MUSIC_DEFAULTS, repertoire: { ...MUSIC_DEFAULTS.repertoire, mode, ...extra } }) as any;
const stored = (id: number, seed = 7) => ({ id, rating: 5, sheet: sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed }) });

test("C1: repertoire when Claude is unavailable, Claude off: a cumbia arriba rated 5 not played in 6 hours plays, no Claude call", async () => {
  let calls = 0;
  const queries: any[] = [];
  const now = Date.parse("2026-11-28T15:00:00Z");
  const track = stored(12);
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => repertoireOn("unavailable"),
    now: () => now,
    repertoire: (q: any) => (queries.push(q), [track]),
  } as any);
  const r: any = await composer.compose(context, undefined, { claude: false });
  assert.equal(calls, 0);
  assert.equal(r.source, "repertoire");
  assert.equal(r.repertoireOf, 12);
  assert.equal(r.sheet.title, track.sheet.title);
  assert.deepEqual(sheet.validate(r.sheet, context), r.sheet);
  assert.equal(r.durationMs, 0);
  assert.equal(queries.length, 1);
  assert.equal(queries[0].genre, "cumbia");
  assert.equal(queries[0].vibe, "upbeat");
  assert.equal(queries[0].minRating, 4);
  assert.equal(queries[0].since, now - 6 * HOUR);
  assert.equal(queries[0].profile, null);
});

test("C2: the same with no such track: the procedural generator writes the sheet as today", async () => {
  let calls = 0;
  const queries: any[] = [];
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => repertoireOn("unavailable"),
    repertoire: (q: any) => (queries.push(q), []),
  } as any);
  const r: any = await composer.compose(context, undefined, { claude: false });
  assert.equal(queries.length, 1);
  assert.equal(calls, 0);
  assert.equal(r.source, "procedural");
  assert.equal(r.repertoireOf, undefined);
  assert.deepEqual(sheet.validate(r.sheet, context), r.sheet);
  // The records failing, or only sheets that no longer validate, fall through the same way.
  for (const repertoire of [() => { throw new Error("db gone"); }, () => [{ id: 3, sheet: { title: "x" } }]]) {
    const c = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("unavailable"), repertoire } as any);
    assert.equal((await c.compose(context, undefined, { claude: false })).source, "procedural");
  }
});

test("repertoire after a failed Claude call, before the generator; a sheet that fails validate is skipped", async () => {
  const track = stored(21);
  const composer = createComposer({
    brain: async () => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 60000, usage }),
    settings: () => repertoireOn("unavailable"),
    repertoire: () => [{ id: 20, sheet: { title: "broken" } }, track],
  } as any);
  const r: any = await composer.compose(context);
  assert.equal(r.source, "repertoire");
  assert.equal(r.repertoireOf, 21);
  assert.equal(r.error, "timeout");
  assert.equal(r.durationMs, 60000);
  assert.deepEqual(r.usage, usage);
  // Unavailable mode with Claude on and working: Claude writes it, the repertoire is not asked.
  let asked = 0;
  const on = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("unavailable"), repertoire: () => (asked++, [track]) } as any);
  assert.equal((await on.compose(context)).source, "claude");
  assert.equal(asked, 0);
  // Over the hourly cap, or the generator chosen as composer, counts as unavailable.
  for (const s of [repertoireOn("unavailable", {}), { ...repertoireOn("unavailable"), composer: "procedural" }]) {
    const c = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => ({ ...s, maxCompositionsPerHour: s.composer === "procedural" ? 20 : 0 }), repertoire: () => [track] } as any);
    assert.equal((await c.compose(context)).source, "repertoire");
  }
});

test("share mode: the draw is made once per block, and a share block tries the repertoire first even with Claude on", async () => {
  const track = stored(30);
  const draws = [0.1, 0.9];
  let calls = 0;
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => repertoireOn("share", { share: 50 }),
    repertoire: () => [track],
    random: () => draws.shift()!,
  } as any);
  const a: any = await composer.compose(context, undefined, { claude: true, block: 7 });
  const b: any = await composer.compose(context, undefined, { claude: true, block: 7 });
  assert.deepEqual([a.source, b.source, calls], ["repertoire", "repertoire", 0]);
  const c: any = await composer.compose(context, undefined, { claude: true, block: 8 });
  assert.equal(c.source, "claude");
  assert.equal(calls, 1);
  // Share includes unavailable: with Claude off, the repertoire plays whatever the draw.
  const d: any = await composer.compose(context, undefined, { claude: false, block: 8 });
  assert.equal(d.source, "repertoire");
  // 0 % never draws a block; 100 % always does.
  const never = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("share", { share: 0 }), repertoire: () => [track], random: () => 0 } as any);
  assert.equal((await never.compose(context, undefined, { block: 1 })).source, "claude");
  const always = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("share", { share: 100 }), repertoire: () => [track], random: () => 0.999 } as any);
  assert.equal((await always.compose(context, undefined, {})).source, "repertoire");
});

test("share mode: the next block's draw does not overwrite the current block's, so a block stays all repertoire or all new", async () => {
  const track = stored(31);
  // Block 7 draws in (repertoire), the vote's close prepares block 8 (out), then the rest of block 7 composes.
  const draws = [0.1, 0.9, 0.9, 0.1];
  let calls = 0;
  const composer = createComposer({
    brain: async (input: any) => (calls++, { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => repertoireOn("share", { share: 50 }),
    repertoire: () => [track],
    random: () => draws.shift()!,
  } as any);
  const sources: string[] = [];
  for (const block of [7, 8, 7, 8, 7]) sources.push((await composer.compose(context, undefined, { claude: true, block })).source);
  assert.deepEqual(sources, ["repertoire", "claude", "repertoire", "claude", "repertoire"]);
  assert.equal(calls, 2);
  assert.equal(draws.length, 2); // one draw per block number, however the calls interleave
  // Only the last few blocks' draws are kept: an old block number draws again, a recent one does not.
  let drawCount = 0;
  const pruned = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("share", { share: 50 }), repertoire: () => [track], random: () => (drawCount++, 0.9) } as any);
  for (const block of [1, 2, 3, 4, 5, 6]) await pruned.compose(context, undefined, { claude: true, block });
  await pruned.compose(context, undefined, { claude: true, block: 6 });
  assert.equal(drawCount, 6);
  await pruned.compose(context, undefined, { claude: true, block: 1 });
  assert.equal(drawCount, 7);
});

test("a profile block asks the repertoire for that profile, and a replayed title naming it is skipped", async () => {
  const { loadArtists } = await import("../controller/artists.ts");
  const artist = loadArtists().artists.find((a: any) => a.genre === "cumbia")!;
  const p = profiles.find((x: any) => x.id === artist.id);
  const queries: any[] = [];
  const named = { id: 40, sheet: { ...stored(40).sheet, title: `Noche de ${p.name}` } };
  const composer = createComposer({ brain: async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), settings: () => repertoireOn("unavailable"), repertoire: (q: any) => (queries.push(q), [named]) } as any);
  const r: any = await composer.compose(context, undefined, { claude: false, style: artist.id });
  assert.equal(queries[0].profile, artist.id);
  assert.equal(r.source, "procedural");
});

test("C4: with the repertoire off (the default), every block is composed exactly as today and the repertoire is never asked", async () => {
  assert.equal(MUSIC_DEFAULTS.repertoire.mode, "off");
  const track = stored(50);
  let asked = 0;
  const cases: [any, any, any][] = [
    [MUSIC_DEFAULTS, async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), {}],
    [MUSIC_DEFAULTS, async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), { claude: false, block: 3 }],
    [{ ...MUSIC_DEFAULTS, maxCompositionsPerHour: 0 }, async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), { block: 3 }],
    [{ ...MUSIC_DEFAULTS, composer: "procedural" }, async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), {}],
    [MUSIC_DEFAULTS, async () => ({ ok: false, error: "timeout", usageLimit: false, durationMs: 60000 }), { block: 4 }],
    [repertoireOn("off", { share: 100 }), async (input: any) => ({ ok: true, decision: good(input), durationMs: 5 }), { block: 5 }],
  ];
  for (const [settings, brain, options] of cases) {
    const today = createComposer({ brain, settings: () => settings, now: () => 0 });
    const withRepertoire = createComposer({ brain, settings: () => settings, now: () => 0, repertoire: () => (asked++, [track]), random: () => 0 } as any);
    const a: any = await today.compose(context, "Hint", options);
    const b: any = await withRepertoire.compose(context, "Hint", options);
    const shape = (c: any) => ({ ...c, sheet: c.sheet.genre, keys: Object.keys(c).sort() });
    assert.deepEqual(shape(b), shape(a), JSON.stringify(options));
    assert.notEqual(b.source, "repertoire");
  }
  assert.equal(asked, 0);
});

test("the real composer hands the repertoire through (control.ts wires storage.repertoire)", async () => {
  const { claudeComposer } = await import("../controller/composer.ts");
  const composer = claudeComposer(path.join(import.meta.dirname, ".."), () => repertoireOn("unavailable"), undefined, "development", undefined, {}, () => [stored(60)]);
  const r: any = await composer.compose(context, undefined, { claude: false });
  assert.equal(r.source, "repertoire");
  assert.equal(r.repertoireOf, 60);
});
