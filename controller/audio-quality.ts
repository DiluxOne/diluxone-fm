// The Audio quality setting (#428, Administración > Audio, settings.json `audio`): what the music's graph costs the
// browser's audio thread, traded against how it sounds. The choices, the defaults (the sound as it always was) and
// the checks are the scene's own (scene/music-timing.js), so the controller and the page never disagree on them.
import { createRequire } from "node:module";

export type AudioQuality = {
  sampleRate: 24000 | 32000 | 44100 | 48000;
  reverb: "room" | "short";
  oversample: "4x" | "2x" | "none";
  shaperPoints: 2048 | 1024;
  plucked: "comb" | "synth";
  maxPolyphony: number;
};

type Timing = {
  QUALITY_CHOICES: Record<string, readonly (string | number)[]>;
  POLYPHONY_RANGE: readonly [number, number];
  QUALITY_DEFAULTS: AudioQuality;
  QUALITY_LIGHTEST: AudioQuality;
  QUALITY_KEYS: readonly (keyof AudioQuality)[];
  qualityErrors: (q: unknown) => string[];
};
const timing = createRequire(import.meta.url)("../scene/music-timing.js") as Timing;

export const AUDIO_CHOICES = timing.QUALITY_CHOICES;
export const AUDIO_POLYPHONY = timing.POLYPHONY_RANGE;
export const AUDIO_KEYS = timing.QUALITY_KEYS;
export const AUDIO_LIGHTEST: AudioQuality = Object.freeze({ ...timing.QUALITY_LIGHTEST });
export const AUDIO_DEFAULTS: AudioQuality = Object.freeze({ ...timing.QUALITY_DEFAULTS });

// What is wrong with a whole quality ([] when it is valid): every key, a choice from its list, nothing coerced.
export function audioErrors(q: unknown): string[] {
  return timing.qualityErrors(q);
}
