import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MUSIC_DEFAULTS, validateMusicSettings } from "../controller/music-settings.ts";
import { createComposer, composerInput } from "../controller/composer.ts";
import type { BrainResult } from "../controller/brain.ts";

const require = createRequire(import.meta.url);
const sheet = require("../scene/sheet.js");
const trackSchema = require("../schema/track.schema.json");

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
  assert.deepEqual(input.rules.grooves[0], { id: 0, name: "clásica" });
  assert.deepEqual(input.rules.defining, ["guiroLong", "guiroShort"]);
  assert.ok(input.rules.modes.includes("minor"));
  assert.ok(input.rules.progressions.some((p: string) => p.startsWith("i – iv – V7")));
  assert.ok(input.rules.melody.cells.length > 0);
  assert.equal(composerInput({ genre: "jazz", vibe: "night", bpm: 80 }, MUSIC_DEFAULTS, []).rules.grooves[0].walking_bass, true);
  assert.ok(input.target_bars > 40);
  assert.deepEqual(input.previous, [previous]);
  assert.equal(input.title_hint, "Cumbia de la espuma");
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
  assert.deepEqual(input.style, style);
  assert.deepEqual(namesOwn(p, JSON.stringify(input)), []);
  assert.equal("style" in composerInput({ genre: "rock", vibe: "night", bpm: 90 }, MUSIC_DEFAULTS, []), false);

  // Through compose: the brain gets the profile's traits by id.
  const inputs: any[] = [];
  const composer = createComposer({ brain: async (i: any) => (inputs.push(i), { ok: true, decision: good(i), durationMs: 5 }), settings: () => MUSIC_DEFAULTS });
  await composer.compose({ genre: "rock", vibe: "night", bpm: 110 }, undefined, { style: "andres_calamaro" });
  assert.deepEqual(inputs[0].style, style);
  assert.equal(inputs[0].bpm, 104, "the bpm inside the style's tempo");
  for (const a of profiles) assert.deepEqual(namesOwn(a, values(composerInput({ genre: "rock", vibe: "night", bpm: 90 }, MUSIC_DEFAULTS, [], undefined, styleFor(a.id, "rock")).style).join(" | ")), [], a.id);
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

test("the composer's input carries the best-rated sheets as references and the worst-rated traits to avoid, for that genre and vibe only (C4)", async () => {
  const { Storage } = await import("../controller/storage.ts");
  const storage = Storage.open(":memory:");
  const record = (genre: string, vibe: string, seed: number, rating: number | null, at = seed) => {
    const id = storage.recordTrack({ at: 1_700_000_000_000 + at * 60_000, number: seed, sheet: sheet.generate({ genre, vibe, bpm: 94, minutes: 4, seed }), bpm: 90 + seed % 5, source: "procedural" });
    if (rating !== null) storage.rateTrack(id, rating, 1_700_000_000_000 + at * 60_000);
    return sheet.summary(sheet.generate({ genre, vibe, bpm: 94, minutes: 4, seed }));
  };
  const best5 = record("cumbia", "upbeat", 1, 5);
  const best4a = record("cumbia", "upbeat", 2, 4);
  const best4b = record("cumbia", "upbeat", 3, 4, 10);
  record("cumbia", "upbeat", 4, 4, 0); // the oldest 4: a fourth reference is one too many
  record("cumbia", "upbeat", 5, 3); // neither
  record("cumbia", "upbeat", 6, null); // not rated
  const worst1 = record("cumbia", "upbeat", 7, 1);
  const worst2 = record("cumbia", "upbeat", 8, 2);
  record("cumbia", "chill", 9, 5); // another vibe
  record("lofi", "upbeat", 10, 1); // another genre
  const inputs: any[] = [];
  const composer = createComposer({
    brain: async (input: any) => (inputs.push(input), { ok: true, decision: good(input), durationMs: 5 }),
    settings: () => MUSIC_DEFAULTS,
    ratings: (genre, vibe) => storage.trackRatings(genre, vibe),
  });
  await composer.compose({ genre: "cumbia", vibe: "upbeat", bpm: 94 });
  const input = inputs[0];
  assert.deepEqual(input.references.map((r: any) => r.title), [best5.title, best4b.title, best4a.title], "best first, then the newest");
  assert.deepEqual(input.references[0], { ...best5, bpm: 91 });
  const traits = (s: any) => ({ key: s.key, mode: s.mode, progression: s.progression, grooves: s.grooves, instruments: s.instruments });
  assert.deepEqual(input.avoid, [traits(worst1), traits(worst2)]);
  // The brief the Sala de escucha shows leaves them out.
  const r = await composer.compose({ genre: "cumbia", vibe: "upbeat", bpm: 94 });
  assert.equal("references" in r.brief || "avoid" in r.brief, false);
  // Another genre: only its own (none rated well), and no field at all without ratings.
  await composer.compose({ genre: "lofi", vibe: "upbeat", bpm: 80 });
  assert.equal(inputs.at(-1).references, undefined);
  assert.equal(inputs.at(-1).avoid.length, 1);
  await composer.compose({ genre: "jazz", vibe: "night", bpm: 80 });
  assert.equal("references" in inputs.at(-1) || "avoid" in inputs.at(-1), false);
  storage.close();
});

test("the generator gets the same references and traits to avoid when it writes the track (C4)", async () => {
  const references = [{ ...sheet.summary(sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed: 77 })), bpm: 94 }];
  const avoid = [{ key: "C", mode: "minor", progression: "Am Dm E7 Am", grooves: [3], instruments: { comp: "x", lead: "y", bass: "z" } }];
  const seen: any[] = [];
  const generate = sheet.generate;
  sheet.generate = (ctx: any) => (seen.push(ctx), generate(ctx));
  try {
    const composer = createComposer({ brain: async () => ({ ok: false, error: "off", usageLimit: false, durationMs: 1 }), settings: () => MUSIC_DEFAULTS, ratings: () => ({ references, avoid }) });
    await composer.compose(context);
    assert.deepEqual(seen.at(-1).references, references);
    assert.deepEqual(seen.at(-1).avoid, avoid);
    // Ratings that fail never stop the track.
    const broken = createComposer({ brain: async () => ({ ok: false, error: "off", usageLimit: false, durationMs: 1 }), settings: () => MUSIC_DEFAULTS, ratings: () => { throw new Error("db"); } });
    assert.equal((await broken.compose(context)).source, "procedural");
    assert.equal(seen.at(-1).references, undefined);
  } finally {
    sheet.generate = generate;
  }
});
