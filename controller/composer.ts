// Claude as composer: once per track it writes a track sheet (schema/track.schema.json) inside the current
// genre and vibe, with the creative controls and the last sheets as input so it does not repeat itself, and what the
// Listening room's ratings teach for that genre and vibe: the best-rated sheets to lean on, the worst's traits to avoid.
// When Claude is off, over the hourly cap, slow, failing or writes something unplayable, the procedural
// generator (scene/sheet.js) writes the sheet instead: the engine always plays from a sheet.
import { createRequire } from "node:module";
import path from "node:path";
import { createConfiguredBrain, type Brain, type BrainResult } from "./brain.ts";
import { ENGINE_DEFAULTS, type EngineSettings } from "./engine-settings.ts";
import type { Mode } from "./mode.ts";
import type { MusicSettings } from "./music-settings.ts";
import type { Usage } from "./usage.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const genres = require("../scene/genres.js");

const HISTORY_KEPT = 4;

export type MusicContext = { genre: string; vibe: string; bpm: number };
export type Sheet = Record<string, unknown> & { title: string; genre: string; vibe: string };
export type Composition = {
  sheet: Sheet;
  source: "claude" | "procedural";
  durationMs: number;
  usage?: Usage;
  error?: string;
  usageLimit?: boolean; // Claude's usage limit (a security event)
  // What wrote it, for the Listening room: the engine and model when Claude did (null for the generator), and the
  // brief, the composer's input without the previous sheets (no chat text: only the decision and the settings).
  engine: string | null;
  model: string | null;
  brief: Record<string, unknown>;
};
export type ComposerBrain = (input: unknown, settings: MusicSettings) => Promise<BrainResult>;
// `claude: false` (the control center switched Claude off, or its schedule did) writes the sheet procedurally.
export type Composer = { compose(context: MusicContext, titleHint?: string, options?: { claude?: boolean }): Promise<Composition>; history(): unknown[] };

// The genre's rules for the composer, from its preset (presets/genres): the composer varies inside them.
export function genreRules(genre: string, vibe: string) {
  const p = genres.get(genre);
  return {
    name: p.name,
    description: p.description,
    meter: { notated: p.meter.notated, engine_beat: p.meter.engineBeat, step: p.meter.stepValue },
    real_tempo: p.tempo.real,
    swing: p.swing.type,
    grooves: p.grooves.map((g: { name: string; bass: string }, id: number) => ({ id, name: g.name, ...(g.bass === "walk" && { walking_bass: true }) })),
    defining: p.defining,
    modes: p.harmony.modes,
    progressions: p.harmony.progressions.map((x: { roman: string; use?: string }) => (x.use ? `${x.roman} (${x.use})` : x.roman)),
    extensions: p.harmony.extensions,
    ...(p.harmony.harmonicRhythm && { harmonic_rhythm: p.harmony.harmonicRhythm }),
    melody: { range: p.melody.range, cells: p.melody.cells, ornaments: p.melody.ornaments },
    arrangement: (p.arrangement || []).map((s: { section: string; bars: number; energy: number }) => `${s.section}${s.bars}@${s.energy}`).join(" "),
    surprises: p.surprises,
    vibe: p.vibes[vibe].changes,
  };
}

// What the Listening room's ratings teach for one genre and vibe (controller/storage.ts trackRatings).
export type Ratings = { references: unknown[]; avoid: unknown[] };
const NO_RATINGS: Ratings = { references: [], avoid: [] };

export function composerInput(context: MusicContext, settings: MusicSettings, previous: unknown[], titleHint?: string, ratings: Ratings = NO_RATINGS) {
  return {
    genre: context.genre,
    vibe: context.vibe,
    bpm: context.bpm,
    target_bars: sheets.targetBars(context.bpm, settings.trackMinutes),
    controls: { creativity: settings.creativity, repetition: settings.repetition, complexity: settings.complexity, surprises: settings.surprises },
    palette: genres.get(context.genre).instruments,
    rules: genreRules(context.genre, context.vibe),
    previous,
    // Only when something of this genre and vibe was rated: the best as references, the worst's traits to avoid.
    ...(ratings.references.length ? { references: ratings.references } : {}),
    ...(ratings.avoid.length ? { avoid: ratings.avoid } : {}),
    ...(titleHint ? { title_hint: titleHint } : {}),
  };
}

// The input as the Listening room keeps it: no previous sheets, no genre rules or palette (they come from the preset).
export function briefOf(input: ReturnType<typeof composerInput>) {
  const { genre, vibe, bpm, target_bars, controls, title_hint } = input;
  return { genre, vibe, bpm, target_bars, controls, ...(title_hint ? { title_hint } : {}) };
}

export function createComposer(deps: { brain: ComposerBrain; settings: () => MusicSettings; now?: () => number; engine?: () => string; ratings?: (genre: string, vibe: string) => Ratings }): Composer {
  const now = deps.now || Date.now;
  const history: unknown[] = [];
  let calls: number[] = [];
  let seed = Math.floor(Math.random() * 1e6);

  function remember(sheet: Sheet) {
    history.push(sheets.summary(sheet));
    if (history.length > HISTORY_KEPT) history.shift();
  }

  // A failure reading the ratings never stops a track: it composes without them.
  function ratingsFor(context: MusicContext): Ratings {
    try {
      return deps.ratings?.(context.genre, context.vibe) || NO_RATINGS;
    } catch {
      return NO_RATINGS;
    }
  }

  function procedural(context: MusicContext, settings: MusicSettings, ratings: Ratings): Sheet {
    return sheets.generate({ ...context, minutes: settings.trackMinutes, seed: ++seed, settings, history, references: ratings.references, avoid: ratings.avoid });
  }

  return {
    history: () => history.slice(),
    async compose(asked, titleHint, options) {
      const settings = deps.settings();
      const context = { ...asked, bpm: genres.clampBpm(asked.genre, asked.bpm) }; // reggae never at 94
      const started = now();
      calls = calls.filter((t) => started - t < 3600_000);
      const capped = calls.length >= settings.maxCompositionsPerHour;
      const ratings = ratingsFor(context);
      const input = composerInput(context, settings, history.slice(-3), titleHint, ratings);
      const brief = briefOf(input);
      const generated = { engine: null, model: null, brief };
      if (settings.composer !== "claude" || capped || options?.claude === false) {
        const sheet = procedural(context, settings, ratings);
        remember(sheet);
        return { sheet, source: "procedural", durationMs: 0, ...generated, ...(capped && settings.composer === "claude" ? { error: "hourly cap" } : {}) };
      }
      calls.push(started);
      const result = await deps.brain(input, settings);
      if (result.ok) {
        const sheet = sheets.validate(result.decision, { genre: context.genre, vibe: context.vibe, creativity: settings.creativity });
        if (sheet) {
          remember(sheet);
          const engine = result.usage?.engine || deps.engine?.() || null;
          return { sheet, source: "claude", durationMs: result.durationMs, engine, model: result.usage?.model || settings.model, brief, ...(result.usage ? { usage: result.usage } : {}) };
        }
      }
      const sheet = procedural(context, settings, ratings);
      remember(sheet);
      const error = result.ok ? "invalid sheet from the composer" : result.error;
      return { sheet, source: "procedural", durationMs: result.durationMs, ...generated, error, ...(result.usage ? { usage: result.usage } : {}), ...(!result.ok && result.usageLimit ? { usageLimit: true } : {}) };
    },
  };
}

// The real composer: the track prompt and schema through the engine the settings pick (claude-code or api), with
// the music settings' model and the engine settings' composer effort. One configured brain per timeout.
export function claudeComposer(
  root: string,
  settings: () => MusicSettings,
  engine: () => EngineSettings = () => ENGINE_DEFAULTS,
  mode: Mode = "development",
  ratings?: (genre: string, vibe: string) => Ratings,
): Composer {
  const brains = new Map<number, Brain>();
  return createComposer({
    settings,
    engine: () => engine().engine,
    ratings,
    brain: (input, s) => {
      const timeout = s.composerTimeoutSeconds;
      if (!brains.has(timeout)) {
        brains.set(
          timeout,
          createConfiguredBrain({
            promptFile: path.join(root, "prompts/track.md"),
            schemaFile: path.join(root, "schema/track.schema.json"),
            mode,
            timeoutMs: timeout * 1000,
            config: () => {
              const e = engine();
              return { engine: e.engine, billing: e.billing, model: settings().model, effort: e.composerEffort, thinking: e.thinking };
            },
          }),
        );
      }
      return brains.get(timeout)!(input);
    },
  });
}
