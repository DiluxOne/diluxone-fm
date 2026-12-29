// The composer's hidden settings (#529, proposal 4): track length, surprises, compositions per hour, the composer's
// wait and composing only with chat are Administración settings now, saved in settings.json and read by the composer.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { ADMIN_MUSIC_DEFAULTS, ADMIN_MUSIC_KEYS, MUSIC_DEFAULTS, MUSIC_RANGES, musicFromSettings, rebaseMusic } from "../controller/music-settings.ts";
import { composerInput, createComposer } from "../controller/composer.ts";
import { DEFAULTS, mergeSettings, SettingsStore, validateSettings } from "../controller/settings.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");

const context = { genre: "cumbia", vibe: "chill", bpm: 90 };
const barsOf = (sheet: { sections: { bars: number }[] }) => sheet.sections.reduce((sum, s) => sum + s.bars, 0);

test("C1: the composer's hidden settings are admin keys, with today's values as their defaults", () => {
  for (const key of ["surprises", "trackMinutes", "composerTimeoutSeconds", "maxCompositionsPerHour", "claudeOnlyWithChat", "chatWindowMinutes"] as const) {
    assert.ok((ADMIN_MUSIC_KEYS as readonly string[]).includes(key), key);
    assert.equal((ADMIN_MUSIC_DEFAULTS as Record<string, unknown>)[key], MUSIC_DEFAULTS[key], key);
  }
  // A settings file saved before them loads with the defaults.
  const old = { ...DEFAULTS.music } as Record<string, unknown>;
  for (const key of ["surprises", "trackMinutes", "composerTimeoutSeconds", "maxCompositionsPerHour", "claudeOnlyWithChat", "chatWindowMinutes"]) delete old[key];
  const merged = mergeSettings(DEFAULTS, { music: old as never });
  assert.equal(validateSettings(merged).ok, true);
  assert.deepEqual(musicFromSettings(merged.music), MUSIC_DEFAULTS);
});

test("C1: a saved track length of 8 minutes reaches the composer's input and the procedural sheet", async () => {
  const store = new SettingsStore();
  store.update({ music: { trackMinutes: 8, claudeOnlyWithChat: false, chatWindowMinutes: 30 } });
  const settings = () => musicFromSettings(store.get().music);
  assert.equal(settings().trackMinutes, 8);
  assert.equal(settings().claudeOnlyWithChat, false);
  assert.equal(settings().chatWindowMinutes, 30);

  // Claude's input asks for 8 minutes of bars.
  const input = composerInput(context, settings(), []);
  assert.equal(input.target_bars, sheets.targetBars(context.bpm, 8));
  assert.ok(input.target_bars > composerInput(context, MUSIC_DEFAULTS, []).target_bars);

  // The procedural generator writes a sheet of about that length.
  const composer = createComposer({ brain: async () => ({ ok: false, error: "unused", usageLimit: false, durationMs: 0 }), settings: () => ({ ...settings(), composer: "procedural" }) });
  const r = await composer.compose(context);
  assert.equal(r.source, "procedural");
  const target = sheets.targetBars(context.bpm, 8);
  assert.ok(barsOf(r.sheet as never) >= target * 0.85 && barsOf(r.sheet as never) <= target * 1.15, `${barsOf(r.sheet as never)} bars for ${target}`);
});

// A sheet holds at most 14 sections of 16 bars and 200 bars in all (schema/track.schema.json, scene/sheet.js validate):
// the longest track length at the fastest tempo never asks for more, so Claude's sheet at its +10% still plays, and
// the generator's sheet stays inside it and near the target.
test("C1: the longest track length at a fast tempo asks for a sheet that validate accepts, and the generator's fits", () => {
  const longest = MUSIC_RANGES.trackMinutes[1];
  const genres = require("../scene/genres.js");
  for (const genre of genres.ORDER.filter((g: string) => genres.composable(g))) {
    for (const vibe of ["chill", "upbeat", "night"]) {
      for (const bpm of [genres.get(genre).vibes[vibe].bpm, 180]) {
        const music = { genre, vibe, bpm };
        const target = composerInput(music, { ...MUSIC_DEFAULTS, trackMinutes: longest }, []).target_bars;
        assert.ok(target * 1.1 <= 200, `${genre} ${vibe} at ${bpm}: ${target} bars asked`);
        // Claude's sheet at the top of its ±10%: sections of up to 16 bars, at most 14 of them.
        const total = Math.floor(target * 1.1);
        const raw = sheets.generate({ ...music, bpm: genres.clampBpm(genre, bpm), minutes: 4, seed: 3 });
        const count = Math.max(3, Math.ceil(total / 16));
        assert.ok(count <= 14, `${count} sections`);
        const sections = Array.from({ length: count }, (_, i) => ({ ...raw.sections[i % raw.sections.length], name: i === 0 ? "intro" : i === count - 1 ? "outro" : "A", bars: Math.floor(total / count) + (i < total % count ? 1 : 0) }));
        assert.ok(sheets.validate({ ...raw, sections }, { genre, vibe, bpm: raw.bpm }), `${genre} ${vibe} at ${bpm}: a ${total}-bar sheet is refused`);
        // The generator's own sheet at the longest length.
        const generated = sheets.generate({ ...music, bpm: genres.clampBpm(genre, bpm), minutes: longest, seed: 5 });
        const bars = barsOf(generated);
        const own = sheets.targetBars(genres.clampBpm(genre, bpm), longest);
        assert.ok(bars <= 200 && bars >= own * 0.85, `${genre} ${vibe} at ${bpm}: ${bars} bars for ${own}`);
        assert.ok(sheets.validate(generated, { genre, vibe, bpm: generated.bpm }), `${genre} ${vibe} at ${bpm}: the generator's sheet is refused`);
      }
    }
  }
});

test("C1: a saved composer key re-bases the Laboratorio's session music", () => {
  const session = { ...MUSIC_DEFAULTS, trackMinutes: 3 };
  const rebased = rebaseMusic(session, { ...ADMIN_MUSIC_DEFAULTS }, { ...ADMIN_MUSIC_DEFAULTS, trackMinutes: 8 });
  assert.equal(rebased.trackMinutes, 8);
  assert.equal(rebaseMusic(session, { ...ADMIN_MUSIC_DEFAULTS }, { ...ADMIN_MUSIC_DEFAULTS }), session);
});
