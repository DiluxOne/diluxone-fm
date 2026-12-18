// The music's creative controls and the composer's switches, with their defaults and ranges. Small and
// self-contained so the control center can import it and own where it is stored.
export type MusicSettings = {
  creativity: number; // 0 standard … 1 experimental (composer and generator)
  repetition: number; // how much the motif comes back
  complexity: number; // triads and straight rhythms … extended chords and syncopation
  surprises: number; // how often: key changes, stop-time, drum breaks
  trackMinutes: number; // length of a track
  composer: "claude" | "procedural"; // who writes the track sheets
  model: "haiku" | "sonnet";
  composerTimeoutSeconds: number;
  maxCompositionsPerHour: number;
  // Cost guard: Claude composes only if the chat was active in the last chatWindowMinutes; otherwise the
  // procedural generator writes the track (nobody is there to notice the difference).
  claudeOnlyWithChat: boolean;
  chatWindowMinutes: number;
  repertoire: RepertoireSettings;
};

// The repertoire (#333): a stored sheet of the block's genre and vibe, rated at least minRating and not played in
// the last windowHours, replayed instead of composing. `off`; `unavailable`: only when Claude would not write the
// track (off, over its cap, failing); `share`: that, and also `share` % of the blocks with Claude on.
export const REPERTOIRE_MODES = ["off", "unavailable", "share"] as const;
export type RepertoireSettings = { mode: (typeof REPERTOIRE_MODES)[number]; share: number; minRating: number; windowHours: number };
export const REPERTOIRE_DEFAULTS: RepertoireSettings = Object.freeze({ mode: "off", share: 0, minRating: 4, windowHours: 6 });
export const REPERTOIRE_RANGES = { share: [0, 100], minRating: [1, 5], windowHours: [1, 72] } as const;

// A partial change of the repertoire over `base`: an enum mode and integer ranges, nothing coerced.
export function repertoireErrors(raw: unknown, base: RepertoireSettings, out: { value?: RepertoireSettings } = {}): string[] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return ["repertoire: an object"];
  const input = raw as Record<string, unknown>;
  const errors = Object.keys(input).filter((k) => k !== "mode" && !(k in REPERTOIRE_RANGES)).map((k) => `repertoire.${k}: not a setting`);
  const value: Record<string, unknown> = { ...base };
  if (input.mode !== undefined) {
    if (!(REPERTOIRE_MODES as readonly unknown[]).includes(input.mode)) errors.push(`repertoire.mode: one of ${REPERTOIRE_MODES.join(", ")}`);
    else value.mode = input.mode;
  }
  for (const [key, [min, max]] of Object.entries(REPERTOIRE_RANGES)) {
    const v = input[key];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) errors.push(`repertoire.${key}: an integer from ${min} to ${max}`);
    else value[key] = v;
  }
  out.value = value as RepertoireSettings;
  return errors;
}

export const MUSIC_DEFAULTS: MusicSettings = {
  creativity: 0.55,
  repetition: 0.5,
  complexity: 0.5,
  surprises: 0.35,
  trackMinutes: 5,
  composer: "claude",
  model: "haiku",
  composerTimeoutSeconds: 60,
  maxCompositionsPerHour: 20,
  claudeOnlyWithChat: true,
  chatWindowMinutes: 15,
  repertoire: REPERTOIRE_DEFAULTS,
};

export const MUSIC_RANGES = {
  creativity: [0, 1],
  repetition: [0, 1],
  complexity: [0, 1],
  surprises: [0, 1],
  trackMinutes: [2, 12],
  composerTimeoutSeconds: [10, 180],
  maxCompositionsPerHour: [0, 60],
  chatWindowMinutes: [1, 120],
} as const;
const SWITCHES = ["claudeOnlyWithChat"] as const;

const CHOICES = { composer: ["claude", "procedural"], model: ["haiku", "sonnet"] } as const;

export type MusicValidation = { ok: true; settings: MusicSettings } | { ok: false; errors: string[] };

// Merges a partial change over `base`; every value is checked, nothing is coerced.
export function validateMusicSettings(raw: unknown, base: MusicSettings = MUSIC_DEFAULTS): MusicValidation {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["settings must be an object"] };
  const input = raw as Record<string, unknown>;
  const settings: Record<string, unknown> = { ...base };
  const errors: string[] = [];
  for (const [key, [min, max]] of Object.entries(MUSIC_RANGES)) {
    if (input[key] === undefined) continue;
    const v = input[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) errors.push(`${key}: a number from ${min} to ${max}`);
    else settings[key] = key === "maxCompositionsPerHour" || key === "composerTimeoutSeconds" || key === "chatWindowMinutes" ? Math.round(v) : v;
  }
  for (const key of SWITCHES) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") errors.push(`${key}: true or false`);
    else settings[key] = input[key];
  }
  for (const [key, options] of Object.entries(CHOICES)) {
    if (input[key] === undefined) continue;
    if (!(options as readonly unknown[]).includes(input[key])) errors.push(`${key}: one of ${options.join(", ")}`);
    else settings[key] = input[key];
  }
  if (input.repertoire !== undefined) {
    const out: { value?: RepertoireSettings } = {};
    const found = repertoireErrors(input.repertoire, base.repertoire || REPERTOIRE_DEFAULTS, out);
    if (found.length) errors.push(...found);
    else settings.repertoire = out.value;
  }
  return errors.length ? { ok: false, errors } : { ok: true, settings: settings as MusicSettings };
}

// What an admin tunes in Administración (settings.json's `music` section, controller/settings.ts): the creative
// controls, the composer model, the track length, the composer's wait and caps, composing only with chat (#529) and
// the repertoire. Who writes the sheets (`composer`) stays at its default in production.
export const ADMIN_MUSIC_KEYS = [
  "creativity",
  "repetition",
  "complexity",
  "surprises",
  "trackMinutes",
  "model",
  "composerTimeoutSeconds",
  "maxCompositionsPerHour",
  "claudeOnlyWithChat",
  "chatWindowMinutes",
  "repertoire",
] as const;
export type AdminMusicSettings = Pick<MusicSettings, (typeof ADMIN_MUSIC_KEYS)[number]>;
export const ADMIN_MUSIC_DEFAULTS: AdminMusicSettings = Object.freeze({
  creativity: MUSIC_DEFAULTS.creativity,
  repetition: MUSIC_DEFAULTS.repetition,
  complexity: MUSIC_DEFAULTS.complexity,
  surprises: MUSIC_DEFAULTS.surprises,
  trackMinutes: MUSIC_DEFAULTS.trackMinutes,
  model: MUSIC_DEFAULTS.model,
  composerTimeoutSeconds: MUSIC_DEFAULTS.composerTimeoutSeconds,
  maxCompositionsPerHour: MUSIC_DEFAULTS.maxCompositionsPerHour,
  claudeOnlyWithChat: MUSIC_DEFAULTS.claudeOnlyWithChat,
  chatWindowMinutes: MUSIC_DEFAULTS.chatWindowMinutes,
  repertoire: { ...REPERTOIRE_DEFAULTS },
});

// The saved section laid over MUSIC_DEFAULTS: the composer's settings in production. Only the admin keys are read.
// `base` is what the rest comes from (the Laboratorio's session settings in development).
export function musicFromSettings(saved: Partial<AdminMusicSettings> | null | undefined, base: MusicSettings = MUSIC_DEFAULTS): MusicSettings {
  const out: Record<string, unknown> = { ...base, ...ADMIN_MUSIC_DEFAULTS };
  for (const key of ADMIN_MUSIC_KEYS) if (saved?.[key] !== undefined) out[key] = saved[key];
  out.repertoire = { ...REPERTOIRE_DEFAULTS, ...(out.repertoire as RepertoireSettings) };
  return out as MusicSettings;
}

// Development: the Laboratorio's session settings re-based on a saved change of the Administración section (the
// admin keys of `after` laid over `current`); any other settings change keeps the Música tab's overrides.
export function rebaseMusic(current: MusicSettings, before: Partial<AdminMusicSettings> | null | undefined, after: Partial<AdminMusicSettings> | null | undefined): MusicSettings {
  const value = (s: Partial<AdminMusicSettings> | null | undefined, key: (typeof ADMIN_MUSIC_KEYS)[number]) => JSON.stringify(musicFromSettings(s)[key]); // the repertoire is an object
  const changed = ADMIN_MUSIC_KEYS.some((key) => value(before, key) !== value(after, key));
  return changed ? musicFromSettings(after, current) : current;
}
