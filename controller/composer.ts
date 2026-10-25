// Claude as composer: once per track it writes a track sheet (schema/track.schema.json) inside the current
// genre and vibe, with the creative controls and the last sheets as input so it does not repeat itself.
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
};
export type ComposerBrain = (input: unknown, settings: MusicSettings) => Promise<BrainResult>;
// `claude: false` (the control center switched Claude off, or its schedule did) writes the sheet procedurally.
export type Composer = { compose(context: MusicContext, titleHint?: string, options?: { claude?: boolean }): Promise<Composition>; history(): unknown[] };

export function composerInput(context: MusicContext, settings: MusicSettings, previous: unknown[], titleHint?: string) {
  return {
    genre: context.genre,
    vibe: context.vibe,
    bpm: context.bpm,
    target_bars: sheets.targetBars(context.bpm, settings.trackMinutes),
    controls: { creativity: settings.creativity, repetition: settings.repetition, complexity: settings.complexity, surprises: settings.surprises },
    palette: sheets.PALETTES[context.genre],
    grooves: sheets.GROOVES[context.genre],
    previous,
    ...(titleHint ? { title_hint: titleHint } : {}),
  };
}

export function createComposer(deps: { brain: ComposerBrain; settings: () => MusicSettings; now?: () => number }): Composer {
  const now = deps.now || Date.now;
  const history: unknown[] = [];
  let calls: number[] = [];
  let seed = Math.floor(Math.random() * 1e6);

  function remember(sheet: Sheet) {
    history.push(sheets.summary(sheet));
    if (history.length > HISTORY_KEPT) history.shift();
  }

  function procedural(context: MusicContext, settings: MusicSettings): Sheet {
    return sheets.generate({ ...context, minutes: settings.trackMinutes, seed: ++seed, settings, history });
  }

  return {
    history: () => history.slice(),
    async compose(asked, titleHint, options) {
      const settings = deps.settings();
      const context = { ...asked, bpm: sheets.genreTempo(asked.genre, asked.bpm) }; // reggae never at 94
      const started = now();
      calls = calls.filter((t) => started - t < 3600_000);
      const capped = calls.length >= settings.maxCompositionsPerHour;
      if (settings.composer !== "claude" || capped || options?.claude === false) {
        const sheet = procedural(context, settings);
        remember(sheet);
        return { sheet, source: "procedural", durationMs: 0, ...(capped && settings.composer === "claude" ? { error: "hourly cap" } : {}) };
      }
      calls.push(started);
      const result = await deps.brain(composerInput(context, settings, history.slice(-3), titleHint), settings);
      if (result.ok) {
        const sheet = sheets.validate(result.decision, { genre: context.genre, vibe: context.vibe });
        if (sheet) {
          remember(sheet);
          return { sheet, source: "claude", durationMs: result.durationMs, ...(result.usage ? { usage: result.usage } : {}) };
        }
      }
      const sheet = procedural(context, settings);
      remember(sheet);
      const error = result.ok ? "invalid sheet from the composer" : result.error;
      return { sheet, source: "procedural", durationMs: result.durationMs, error, ...(result.usage ? { usage: result.usage } : {}), ...(!result.ok && result.usageLimit ? { usageLimit: true } : {}) };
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
): Composer {
  const brains = new Map<number, Brain>();
  return createComposer({
    settings,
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
