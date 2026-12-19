// The composer's hidden settings (#529, proposal 4): track length, surprises, compositions per hour, the composer's
// wait and composing only with chat are Administración settings now, saved in settings.json and read by the composer.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { ADMIN_MUSIC_DEFAULTS, ADMIN_MUSIC_KEYS, MUSIC_DEFAULTS, musicFromSettings, rebaseMusic } from "../controller/music-settings.ts";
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

test("C1: a saved composer key re-bases the Laboratorio's session music", () => {
  const session = { ...MUSIC_DEFAULTS, trackMinutes: 3 };
  const rebased = rebaseMusic(session, { ...ADMIN_MUSIC_DEFAULTS }, { ...ADMIN_MUSIC_DEFAULTS, trackMinutes: 8 });
  assert.equal(rebased.trackMinutes, 8);
  assert.equal(rebaseMusic(session, { ...ADMIN_MUSIC_DEFAULTS }, { ...ADMIN_MUSIC_DEFAULTS }), session);
});
