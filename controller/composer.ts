// Claude as composer: once per track it writes a track sheet (schema/track.schema.json) inside the current
// genre and vibe, with the creative controls and the last sheets as input so it does not repeat itself.
// When Claude is off, over the hourly cap, slow, failing or writes something unplayable, the procedural
// generator (scene/sheet.js) writes the sheet instead: the engine always plays from a sheet.
import { createRequire } from "node:module";
import path from "node:path";
import { namesProfile, styleFor, type Style } from "./artists.ts";
import { createConfiguredBrain, type Brain, type BrainResult, type ConfiguredBrainOptions } from "./brain.ts";
import { ENGINE_DEFAULTS, type EngineSettings } from "./engine-settings.ts";
import type { Mode } from "./mode.ts";
import { REPERTOIRE_DEFAULTS, type MusicSettings } from "./music-settings.ts";
import type { Usage } from "./usage.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const genres = require("../scene/genres.js");

const HISTORY_KEPT = 4;
const DRAWS_KEPT = 4; // the share draws remembered: the current block, the one prepared next, and a margin

// `style`: the genre's style ("villera"), whose preset the sheet plays (scene/genres.js get); none is the genre's.
export type MusicContext = { genre: string; style?: string; vibe: string; bpm: number };
export type Sheet = Record<string, unknown> & { title: string; genre: string; vibe: string };
type SheetStyle = Pick<Style, "tempo" | "instruments">;
export type Composition = {
  sheet: Sheet;
  source: "claude" | "procedural" | "repertoire";
  repertoireOf?: number; // the stored track a repertoire composition replays (controller/storage.ts tracks)
  durationMs: number;
  usage?: Usage;
  error?: string;
  usageLimit?: boolean; // Claude's usage limit (a security event)
  brief?: Record<string, unknown>; // what the composer was asked (trackBrief), for the Listening room
  model?: string; // the model that wrote it, when Claude did
};
// The rated tracks of a genre, vibe and style (the Listening room, controller/storage.ts ratedSheets).
export type Rated = { best: { sheet: any; bpm: number }[]; worst: { sheet: any; bpm: number }[] };
export type Ratings = (genre: string, vibe: string, style?: string) => Rated | Promise<Rated>;
const RATED_KEPT = 3;
export type Reference = ReturnType<typeof sheets.summary> & { bpm: number };
export type Avoided = { key_mode: string; progression: string; grooves: number[]; instruments: Record<string, string> };
export type ComposerBrain = (input: unknown, settings: MusicSettings) => Promise<BrainResult>;
// `claude: false` (the control center switched Claude off, or its schedule did) writes the sheet procedurally.
// `style`: the artist profile (id) the music was asked as; its traits shape the piece, whoever writes it.
// `block`: the block's number, so a share of the repertoire is drawn once per block (#333).
export type ComposeOptions = { claude?: boolean; style?: string; block?: number };
export type Composer = { compose(context: MusicContext, titleHint?: string, options?: ComposeOptions): Promise<Composition>; history(): unknown[] };
// The repertoire (#333): the stored tracks of a genre, vibe and style, of exactly that artist profile (null: none),
// rated at least minRating and not played since `since` (ms), best first, then the least recently played.
export type RepertoireQuery = { genre: string; style?: string; vibe: string; profile: string | null; minRating: number; since: number; limit: number };
export type Repertoire = (q: RepertoireQuery) => { id: number; sheet: unknown }[] | Promise<{ id: number; sheet: unknown }[]>;
const REPERTOIRE_TRIED = 5;

type Groove = { name: string; percussion: Record<string, string>; bass: string; comp: string; variations?: { bass?: string; comp?: string }[] };

// The genre's rules for the composer, from its preset (presets/genres), or its style's: the composer varies inside them.
export function genreRules(genre: string, vibe: string, style?: string) {
  const p = genres.get(genre, style);
  return {
    name: p.name,
    description: p.description,
    meter: { notated: p.meter.notated, engine_beat: p.meter.engineBeat, step: p.meter.stepValue },
    real_tempo: p.tempo.real,
    swing: p.swing.type,
    // Each groove with its grids per role (16 steps per bar), so the lead and the harmony fit what the band plays.
    grooves: p.grooves.map((g: Groove, id: number) => ({
      id,
      name: g.name,
      percussion: g.percussion,
      bass: g.bass,
      comp: g.comp,
      ...(g.variations?.length && { variations: g.variations }),
      ...(g.bass === "walk" && { walking_bass: true }),
    })),
    defining: p.defining,
    modes: p.harmony.modes,
    progressions: p.harmony.progressions.map((x: { roman: string; use?: string }) => (x.use ? `${x.roman} (${x.use})` : x.roman)),
    extensions: p.harmony.extensions,
    ...(p.harmony.harmonicRhythm && { harmonic_rhythm: p.harmony.harmonicRhythm }),
    melody: { range: p.melody.range, cells: p.melody.cells, ornaments: p.melody.ornaments, ...(p.melody.secondVoice && { second_voice: p.melody.secondVoice }) },
    arrangement: (p.arrangement || []).map((s: { section: string; bars: number; energy: number }) => `${s.section}${s.bars}@${s.energy}`).join(" "),
    surprises: p.surprises,
    vibe: p.vibes[vibe].changes,
  };
}

// What the ratings teach for a genre and vibe: up to 3 best-rated sheets as references (their summary and bpm),
// and the traits of up to 3 worst-rated to avoid (key and mode, progression, grooves, instruments).
export function ratedInput(rated: Rated | null): { references: Reference[]; avoid: Avoided[] } {
  const references = (rated?.best || []).slice(0, RATED_KEPT).map(({ sheet, bpm }) => ({ ...sheets.summary(sheet), bpm }));
  const avoid = (rated?.worst || []).slice(0, RATED_KEPT).map(({ sheet }) => {
    const s = sheets.summary(sheet);
    return { key_mode: `${s.key} ${s.mode}`, progression: s.progression, grooves: s.grooves, instruments: s.instruments };
  });
  return { references, avoid };
}

// `artist`: an artist profile's traits (controller/artists.ts styleFor), never who it is. `learned`: ratedInput.
// The genre's style (context.style, when the genre has it) gives the palette and the rules.
export function composerInput(context: MusicContext, settings: MusicSettings, previous: unknown[], titleHint?: string, artist?: Style | null, learned?: { references: Reference[]; avoid: Avoided[] }) {
  const style = genres.styleOf(context.genre, context.style);
  return {
    genre: context.genre,
    ...(style ? { style } : {}),
    vibe: context.vibe,
    bpm: context.bpm,
    target_bars: sheets.targetBars(context.bpm, settings.trackMinutes),
    controls: { creativity: settings.creativity, repetition: settings.repetition, complexity: settings.complexity, surprises: settings.surprises },
    palette: genres.get(context.genre, style).instruments,
    rules: genreRules(context.genre, context.vibe, style),
    previous,
    ...(titleHint ? { title_hint: titleHint } : {}),
    ...(artist ? { artist_style: artist } : {}),
    ...(learned?.references.length ? { references: learned.references } : {}),
    ...(learned?.avoid.length ? { avoid: learned.avoid } : {}),
  };
}

// What the Listening room keeps of the composer's input: what it was asked, not the genre's rules, the last
// tracks or the rated references (all derived), and never anything from the chat.
export function trackBrief(input: ReturnType<typeof composerInput>): Record<string, unknown> {
  return { genre: input.genre, ...(input.style && { style: input.style }), vibe: input.vibe, bpm: input.bpm, target_bars: input.target_bars, controls: input.controls, ...(input.title_hint && { title_hint: input.title_hint }) };
}

// `ratings`: the rated tracks of a genre, vibe and style (the Listening room); without it, or when it fails, nothing is learned.
// `repertoire`: the stored sheets that may replay (settings.repertoire); without it, or when it fails, none does.
// `random`: the share's draw, once per block.
export function createComposer(deps: { brain: ComposerBrain; settings: () => MusicSettings; now?: () => number; ratings?: Ratings; repertoire?: Repertoire; random?: () => number }): Composer {
  const now = deps.now || Date.now;
  const random = deps.random || Math.random;
  // The share's draw per block number: the vote's close prepares the next block while the current one still composes.
  const drawn = new Map<number, boolean>();
  const history: unknown[] = [];
  let calls: number[] = [];
  let seed = Math.floor(Math.random() * 1e6);

  function remember(sheet: Sheet) {
    history.push(sheets.summary(sheet));
    if (history.length > HISTORY_KEPT) history.shift();
  }

  async function learn(context: MusicContext) {
    try {
      return ratedInput(deps.ratings ? await deps.ratings(context.genre, context.vibe, context.style) : null);
    } catch {
      return ratedInput(null); // the records failing never stops a track
    }
  }

  function procedural(context: MusicContext, settings: MusicSettings, style: SheetStyle | null, learned: ReturnType<typeof ratedInput>): Sheet {
    const lean = { ...(learned.references.length && { references: learned.references }), ...(learned.avoid.length && { avoid: learned.avoid }) };
    return sheets.generate({ ...context, minutes: settings.trackMinutes, seed: ++seed, settings, history, ...(style && { artist: style }), ...lean });
  }

  // Share mode: whether this block replays first, drawn once per block number (each call without one).
  function shared(percent: number, block: number | undefined): boolean {
    if (block !== undefined && drawn.has(block)) return drawn.get(block)!;
    const share = random() * 100 < percent;
    if (block !== undefined) {
      drawn.set(block, share);
      for (const kept of drawn.keys()) if (drawn.size > DRAWS_KEPT) drawn.delete(kept); // the oldest first
    }
    return share;
  }

  return {
    history: () => history.slice(),
    async compose(asked, titleHint, options) {
      const settings = deps.settings();
      // A library-only genre (#575) is never composed: no Claude call, and the generator writes a genre it can
      // (scene/sheet.js generate). The controller never asks for one; a stale choice must not reach composition.
      if (!genres.composable(asked.genre)) {
        const sheet = sheets.generate({ ...asked, style: undefined, minutes: settings.trackMinutes, seed: ++seed, settings, history }) as Sheet;
        remember(sheet);
        return { sheet, source: "procedural", durationMs: 0, error: "library-only genre" };
      }
      const style = options?.style ? styleFor(options.style, asked.genre) : null;
      const bpm = genres.clampBpm(asked.genre, asked.bpm, asked.style, asked.vibe); // reggae never at 94, villera never at 84, cumbia tranqui never at 110
      const context = { ...asked, bpm: style ? Math.max(style.tempo[0], Math.min(style.tempo[1], bpm)) : bpm };
      // What the sheet must keep, whoever writes it: the style's tempo and its lead and comp instruments.
      const kept: SheetStyle | null = style && { tempo: style.tempo, instruments: style.instruments };
      const started = now();
      calls = calls.filter((t) => started - t < 3600_000);
      const capped = calls.length >= settings.maxCompositionsPerHour;
      const learned = await learn(context);
      const input = composerInput(context, settings, history.slice(-3), titleHint, style, learned);
      const brief = trackBrief(input);
      const repertoire = settings.repertoire || REPERTOIRE_DEFAULTS;
      // The block's own sheet rules, whoever wrote it: its genre, style, vibe and bpm, the style's tempo and instruments.
      const valid = (raw: unknown): Sheet | null => {
        let sheet: Sheet | null = null;
        try {
          sheet = sheets.validate(raw, { genre: context.genre, ...(context.style && { style: context.style }), vibe: context.vibe, creativity: settings.creativity, bpm: context.bpm, ...(kept && { artist: kept }) });
        } catch {
          sheet = null;
        }
        // A title with any word of the style's artist (a one-word song title too) is never played.
        return sheet && !(style && options?.style && namesProfile(options.style, sheet.title)) ? sheet : null;
      };
      // A stored sheet that fits and still validates, or null (the mode is off, nothing fits, or the records fail).
      const replay = async (): Promise<Composition | null> => {
        if (!deps.repertoire || repertoire.mode === "off") return null;
        let rows: { id: number; sheet: unknown }[];
        try {
          rows = await deps.repertoire({ genre: context.genre, ...(context.style && { style: context.style }), vibe: context.vibe, profile: options?.style ?? null, minRating: repertoire.minRating, since: started - repertoire.windowHours * 3600_000, limit: REPERTOIRE_TRIED });
        } catch {
          return null; // the records failing never stops a track
        }
        for (const row of rows) {
          const sheet = valid(row.sheet);
          if (!sheet) continue;
          remember(sheet);
          return { sheet, source: "repertoire", repertoireOf: row.id, durationMs: 0, brief };
        }
        return null;
      };
      if (settings.composer !== "claude" || capped || options?.claude === false) {
        const again = await replay();
        if (again) return again;
        const sheet = procedural(context, settings, kept, learned);
        remember(sheet);
        return { sheet, source: "procedural", durationMs: 0, brief, ...(capped && settings.composer === "claude" ? { error: "hourly cap" } : {}) };
      }
      // Share mode: a share of the blocks replays first even with Claude on.
      if (repertoire.mode === "share" && shared(repertoire.share, options?.block)) {
        const again = await replay();
        if (again) return again;
      }
      calls.push(started);
      const result = await deps.brain(input, settings);
      if (result.ok) {
        const sheet = valid(result.decision);
        if (sheet) {
          remember(sheet);
          return { sheet, source: "claude", durationMs: result.durationMs, brief, model: result.usage?.model || settings.model, ...(result.usage ? { usage: result.usage } : {}) };
        }
      }
      // Claude failed: the repertoire, then the generator. The failed call stays in the composition (its costs).
      const error = result.ok ? "invalid sheet from the composer" : result.error;
      const failed = { durationMs: result.durationMs, brief, error, ...(result.usage ? { usage: result.usage } : {}), ...(!result.ok && result.usageLimit ? { usageLimit: true } : {}) };
      const again = await replay();
      if (again) return { ...again, ...failed };
      const sheet = procedural(context, settings, kept, learned);
      remember(sheet);
      return { sheet, source: "procedural", ...failed };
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
  ratings?: Ratings,
  brainOptions: Pick<ConfiguredBrainOptions, "env" | "make"> = {}, // tests replace the engines and the credentials
  repertoire?: Repertoire, // the stored sheets that may replay (#333)
): Composer {
  const brains = new Map<number, Brain>();
  return createComposer({
    settings,
    ...(ratings && { ratings }),
    ...(repertoire && { repertoire }),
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
            ...brainOptions,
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
