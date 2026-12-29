// The cost benchmark (development only): real calls through each engine to measure what a composed track, a round
// and a pass cost, then a projection per hour and per month for the audience presets: blocks and passes
// (controller/block.ts: a call per pass only when something was unread, a composed track per block) against
// today's 3-minute rounds at the adaptive interval.
// A spend cap stops the run. Results go to FM_DATA_DIR/bench/<time>.json and a readable .md next to it.
// Run it with `npm run bench:brain` or from Laboratorio → "Medir costos".
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createConfiguredBrain, type Brain } from "./brain.ts";
import type { ChatMessage } from "./chat.ts";
import { composerInput } from "./composer.ts";
import { ENGINE_DEFAULTS, type Engine, type EngineSettings } from "./engine-settings.ts";
import type { Mode } from "./mode.ts";
import { dataDir } from "./paths.ts";
import { MUSIC_DEFAULTS } from "./music-settings.ts";
import { costUsd, modelId, priceFor } from "./pricing.ts";
import { RoundRunner } from "./round.ts";
import { DEFAULTS as SETTINGS_DEFAULTS } from "./settings.ts";
import type { Usage } from "./usage.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const traffic = require("../simulator/traffic.js");

export const BENCH_PRESETS: { id: string; label: string; config: any }[] = traffic.PRESETS.filter((p: any) => ["quiet", "peak", "viral"].includes(p.id));
const PAIRS: [string, string][] = [["cumbia", "upbeat"], ["lofi", "night"], ["jazz", "chill"], ["reggae", "upbeat"], ["bossa", "chill"]];
const MESSAGES_MAX = 2000;

// The adaptive round interval: distinct people asking for something per minute → seconds between rounds.
export function adaptiveInterval(requestersPerMinute: number): number {
  if (requestersPerMinute >= 30) return 60;
  if (requestersPerMinute >= 15) return 90;
  if (requestersPerMinute >= 5) return 120;
  return 180;
}

// How many distinct people ask for something each minute with a preset's mix (greetings and chatter don't count).
export function requestersPerMinute(config: any): number {
  const c = traffic.sanitize(config);
  const total = Object.values(c.mix as Record<string, number>).reduce((n, v) => n + v, 0) || 1;
  const share = (c.mix.music + c.mix.scene + (c.mix.visits || 0) + c.mix.questions) / total;
  const writers = c.mode === "once" ? c.viewers : Math.min(c.viewers, c.perMinute);
  return writers * share;
}

export type Projection = {
  intervalSeconds: number;
  roundsPerHour: number;
  roundsUsdPerHour: number;
  composerUsdPerHour: number;
  usdPerHour: number;
  month4h: number; // 4 hours of active chat a day, 30 days
  month24h: number;
};

export function project(p: { usdPerRound: number; intervalSeconds: number; usdPerTrack: number; trackMinutes: number }): Projection {
  const roundsPerHour = 3600 / p.intervalSeconds;
  const roundsUsdPerHour = p.usdPerRound * roundsPerHour;
  const composerUsdPerHour = p.usdPerTrack * (60 / p.trackMinutes);
  const usdPerHour = roundsUsdPerHour + composerUsdPerHour;
  return { intervalSeconds: p.intervalSeconds, roundsPerHour, roundsUsdPerHour, composerUsdPerHour, usdPerHour, month4h: usdPerHour * 4 * 30, month24h: usdPerHour * 24 * 30 };
}

export type BlockProjection = {
  passMinutes: number;
  blockMinutes: number;
  passesPerHour: number;
  callShare: number; // of the passes, how many had something unread (a call)
  callsPerHour: number;
  passesUsdPerHour: number;
  composerUsdPerHour: number; // the in-block tracks plus the first track of each block
  usdPerHour: number;
  month4h: number;
  month24h: number;
};

// Blocks and passes: a pass every passMinutes, which calls Claude only when something was unread (callShare of
// them), and a composed track every trackMinutes plus the first track of each block.
export function projectBlocks(p: { usdPerCall: number; callShare: number; passMinutes: number; blockMinutes: number; usdPerTrack: number; trackMinutes: number }): BlockProjection {
  const passesPerHour = 60 / p.passMinutes;
  const callsPerHour = passesPerHour * p.callShare;
  const passesUsdPerHour = p.usdPerCall * callsPerHour;
  const composerUsdPerHour = p.usdPerTrack * (60 / p.trackMinutes + 60 / p.blockMinutes);
  const usdPerHour = passesUsdPerHour + composerUsdPerHour;
  return { passMinutes: p.passMinutes, blockMinutes: p.blockMinutes, passesPerHour, callShare: p.callShare, callsPerHour, passesUsdPerHour, composerUsdPerHour, usdPerHour, month4h: usdPerHour * 4 * 30, month24h: usdPerHour * 24 * 30 };
}

// Without credentials: no call goes out. Each "call" is priced (controller/pricing.ts) from the size of what would
// be sent (about 4 characters a token; the prompt and schema read from the cache after the first call) and a
// typical answer's length; the round answers resolve nothing and the tracks come from the generator. An estimate,
// marked as such in the report; a real run replaces it.
export const ESTIMATE_OUTPUT_TOKENS = { round: 150, track: 1800 };
export function estimateEngine(root: string, kind: "round" | "track", model: string): Brain {
  const fixed = ["prompts", "schema"].map((dir, i) => fs.readFileSync(path.join(root, dir, kind === "round" ? (i ? "brain.schema.json" : "round.md") : i ? "track.schema.json" : "track.md"), "utf8").length).reduce((a, b) => a + b, 0);
  let first = true;
  return async (input: any) => {
    const system = Math.ceil(fixed / 4);
    const usage = { inputTokens: Math.ceil(JSON.stringify(input).length / 4), outputTokens: ESTIMATE_OUTPUT_TOKENS[kind], cacheReadTokens: first ? 0 : system, cacheCreationTokens: first ? system : 0, engine: "api" as const, model: modelId(model) };
    first = false;
    const price = priceFor(model, Date.now());
    const decision = kind === "round" ? { resolved: [], screen: "El chat pide música", chat_reply: null } : sheets.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 7 });
    return { ok: true, decision, durationMs: 0, usage: { ...usage, costUsd: price ? costUsd(usage, price) : 0 } } as any;
  };
}

export type BenchOptions = {
  root: string;
  mode: Mode;
  engines: Engine[];
  tracks: number;
  roundsPerPreset: number;
  passMinutes?: number; // default: the settings' (controller/settings.ts)
  blockMinutes?: number;
  maxUsd: number;
  outDir: string;
  engineSettings?: EngineSettings;
  env?: Record<string, string | undefined>;
  make?: (kind: "round" | "track", engine: Engine) => Brain; // tests replace the engines
  estimate?: boolean; // no real calls: estimateEngine prices each one (the report says so)
  log?: (line: string) => void;
};

type Tally = { calls: number; ok: number; ms: number; tokens: { in: number; out: number; cacheRead: number; cacheWrite: number }; usd: number };
const tally = (): Tally => ({ calls: 0, ok: 0, ms: 0, tokens: { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 }, usd: 0 });
function add(t: Tally, ok: boolean, ms: number, usage?: Usage) {
  t.calls++;
  if (ok) t.ok++;
  t.ms += ms;
  if (!usage) return;
  t.tokens.in += usage.inputTokens;
  t.tokens.out += usage.outputTokens;
  t.tokens.cacheRead += usage.cacheReadTokens;
  t.tokens.cacheWrite += usage.cacheCreationTokens;
  t.usd += usage.costUsd;
}
const avg = (t: Tally) => {
  const n = t.calls || 1;
  return {
    avgMs: Math.round(t.ms / n),
    avgTokens: { in: Math.round(t.tokens.in / n), out: Math.round(t.tokens.out / n), cacheRead: Math.round(t.tokens.cacheRead / n), cacheWrite: Math.round(t.tokens.cacheWrite / n) },
    usd: t.usd / n,
  };
};

export async function runBench(options: BenchOptions): Promise<{ summary: unknown; file: string; markdown: string }> {
  const env = options.env || process.env;
  const log = options.log || ((line: string) => console.log(line));
  const settings = options.engineSettings || ENGINE_DEFAULTS;
  const music = MUSIC_DEFAULTS;
  const passMinutes = options.passMinutes ?? SETTINGS_DEFAULTS.blocks.passMinutes;
  const blockMinutes = options.blockMinutes ?? SETTINGS_DEFAULTS.blocks.blockMinutes;
  let spent = 0;
  let stoppedByCap = false;
  const capReached = () => {
    if (spent >= options.maxUsd) stoppedByCap = true;
    return stoppedByCap;
  };

  const make =
    options.make ||
    (options.estimate && ((kind: "round" | "track") => estimateEngine(options.root, kind, kind === "round" ? settings.roundModel : music.model))) ||
    ((kind: "round" | "track", engine: Engine) =>
      createConfiguredBrain({
        promptFile: path.join(options.root, kind === "round" ? "prompts/round.md" : "prompts/track.md"),
        schemaFile: path.join(options.root, kind === "round" ? "schema/brain.schema.json" : "schema/track.schema.json"),
        mode: options.mode,
        env,
        timeoutMs: (kind === "round" ? 60 : music.composerTimeoutSeconds) * 1000,
        config: () => ({
          engine,
          billing: engine === "api" ? "api" : settings.billing,
          model: kind === "round" ? settings.roundModel : music.model,
          effort: kind === "round" ? settings.roundEffort : settings.composerEffort,
          thinking: settings.thinking,
        }),
      }));

  const skipped: Record<string, string> = {};
  const engines: Record<string, unknown> = {};
  for (const engine of options.engines) {
    if (engine === "api" && !env.ANTHROPIC_API_KEY && !options.estimate) {
      skipped.api = "ANTHROPIC_API_KEY is not set (.env.local or the environment)";
      log("api engine skipped: ANTHROPIC_API_KEY is not set");
      continue;
    }
    // (a) compose tracks across a few genre/vibe pairs
    const composer = make("track", engine);
    const tracks = tally();
    let valid = 0;
    const history: unknown[] = [];
    for (let i = 0; i < options.tracks && !capReached(); i++) {
      const [genre, vibe] = PAIRS[i % PAIRS.length];
      const r = await composer(composerInput({ genre, vibe, bpm: 90 }, music, history.slice(-3)));
      const sheet = r.ok ? sheets.validate(r.decision, { genre, vibe }) : null;
      if (sheet) {
        valid++;
        history.push(sheets.summary(sheet));
      }
      add(tracks, r.ok, r.durationMs, r.usage);
      spent += r.usage?.costUsd || 0;
      log(`${engine} track ${i + 1} ${genre}/${vibe}: ${sheet ? "valid" : r.ok ? "invalid" : r.error} · ${r.durationMs} ms · US$ ${(r.usage?.costUsd || 0).toFixed(5)}`);
    }
    const trackAvg = avg(tracks);

    // (b) rounds driven by the audience presets
    const brain = make("round", engine);
    const presets: Record<string, unknown> = {};
    for (const preset of BENCH_PRESETS) {
      if (capReached()) break;
      const c = traffic.sanitize(preset.config);
      const interval = adaptiveInterval(requestersPerMinute(c));
      const perRound = Math.min(MESSAGES_MAX, c.mode === "once" ? c.viewers : Math.round((c.perMinute * interval) / 60));
      const gen = traffic.create(1979);
      const runner = new RoundRunner({ brain, broadcast: () => {}, reply: () => {}, maxPerHour: 10_000 });
      const rounds = tally();
      let normalized = 0; // api engine answers trimmed to the schema's limits
      for (let i = 0; i < options.roundsPerPreset && !capReached(); i++) {
        gen.batch(c, perRound).forEach((m: { author: string; text: string }, k: number) => runner.receive({ id: `${preset.id}-${i}-${k}`, author: m.author, text: m.text } as ChatMessage));
        const report = await runner.runRound();
        const ok = !report.errors?.length && !report.skipped;
        add(rounds, ok, report.brainMs || 0, report.usage);
        if (report.normalized?.length) normalized++;
        spent += report.usage?.costUsd || 0;
        log(`${engine} ${preset.id} round ${i + 1}: ${perRound} messages · ${ok ? "ok" : report.skipped || report.errors?.[0]}${report.normalized?.length ? ` (trimmed: ${report.normalized.join(", ")})` : ""} · ${report.brainMs || 0} ms · US$ ${(report.usage?.costUsd || 0).toFixed(5)}`);
      }
      const roundAvg = avg(rounds);

      // The same chat as passes: each one gets passMinutes of it and calls Claude only for what was unread.
      const perPass = Math.min(MESSAGES_MAX, c.mode === "once" ? c.viewers : Math.round(c.perMinute * passMinutes));
      const passGen = traffic.create(1979);
      const passRunner = new RoundRunner({ brain, broadcast: () => {}, reply: () => {} });
      const calls = tally();
      let passes = 0;
      for (let i = 0; i < options.roundsPerPreset && !capReached(); i++) {
        passGen.batch(c, perPass).forEach((m: { author: string; text: string }, k: number) => passRunner.receive({ id: `${preset.id}-p${i}-${k}`, author: m.author, text: m.text } as ChatMessage));
        const report = await passRunner.runPass();
        passes++;
        if (report.brainMs !== undefined) {
          add(calls, !report.errors?.length, report.brainMs, report.usage);
          spent += report.usage?.costUsd || 0;
        }
        log(`${engine} ${preset.id} pass ${i + 1}: ${perPass} messages · ${report.brainMs === undefined ? "no call (nothing unread)" : `${report.input && (report.input as any).messages.length} unread · ${report.brainMs} ms · US$ ${(report.usage?.costUsd || 0).toFixed(5)}`}`);
      }
      const callAvg = avg(calls);
      const roundsProjection = project({ usdPerRound: roundAvg.usd, intervalSeconds: interval, usdPerTrack: trackAvg.usd, trackMinutes: music.trackMinutes });
      const blocksProjection = projectBlocks({ usdPerCall: callAvg.usd, callShare: passes ? calls.calls / passes : 0, passMinutes, blockMinutes, usdPerTrack: trackAvg.usd, trackMinutes: music.trackMinutes });
      presets[preset.id] = {
        label: preset.label,
        messagesPerRound: perRound,
        rounds: rounds.calls,
        ok: rounds.ok,
        normalized,
        avgMs: roundAvg.avgMs,
        avgTokens: roundAvg.avgTokens,
        usdPerRound: roundAvg.usd,
        projection: roundsProjection,
        passes: { messagesPerPass: perPass, passes, calls: calls.calls, ok: calls.ok, avgMs: callAvg.avgMs, avgTokens: callAvg.avgTokens, usdPerCall: callAvg.usd },
        blocks: blocksProjection,
        savedUsdPerHour: roundsProjection.usdPerHour - blocksProjection.usdPerHour,
      };
    }
    engines[engine] = {
      models: { round: modelId(settings.roundModel), composer: modelId(music.model) },
      tracks: { calls: tracks.calls, ok: tracks.ok, valid, avgMs: trackAvg.avgMs, avgTokens: trackAvg.avgTokens, usdPerTrack: trackAvg.usd },
      presets,
    };
  }

  const summary = {
    at: new Date().toISOString(),
    settings: { roundEffort: settings.roundEffort, composerEffort: settings.composerEffort, thinking: settings.thinking, claudeCodeBilling: settings.billing, trackMinutes: music.trackMinutes, passMinutes, blockMinutes },
    maxUsd: options.maxUsd,
    ...(options.estimate && { estimate: true }),
    spentUsd: spent,
    stoppedByCap,
    skipped,
    engines,
  };
  fs.mkdirSync(options.outDir, { recursive: true });
  const stamp = summary.at.replace(/[:.]/g, "-");
  const file = path.join(options.outDir, `${stamp}.json`);
  const markdown = path.join(options.outDir, `${stamp}.md`);
  fs.writeFileSync(file, JSON.stringify(summary, null, 2));
  fs.writeFileSync(markdown, toMarkdown(summary));
  log(`benchmark written to ${file} (spent US$ ${spent.toFixed(4)}${stoppedByCap ? ", stopped by the cap" : ""})`);
  return { summary, file, markdown };
}

const usd = (v: number, digits = 4) => `US$ ${v.toFixed(digits).replace(".", ",")}`;

// The report Pablo reads, in Spanish.
function toMarkdown(s: any): string {
  const lines: string[] = [];
  lines.push(`# Costos de Claude: medición del ${s.at.slice(0, 16).replace("T", " ")} UTC`, "");
  if (s.estimate) lines.push("**Estimación sin llamadas reales**: cada llamada se cotiza con controller/pricing.ts según el tamaño de lo que se mandaría y una respuesta típica. Una medición real la reemplaza.", "");
  lines.push(`${s.estimate ? "Gasto estimado" : "Gastado en esta medición"}: ${usd(s.spentUsd)} (tope ${usd(s.maxUsd, 2)})${s.stoppedByCap ? ". Se cortó al llegar al tope." : "."}`);
  lines.push(`Esfuerzo: rondas ${s.settings.roundEffort}, compositor ${s.settings.composerEffort}; thinking ${s.settings.thinking}; un tema cada ${s.settings.trackMinutes} min.`, "");
  for (const [engine, why] of Object.entries(s.skipped)) lines.push(`- Motor ${engine} omitido: ${why}`);
  for (const [engine, e] of Object.entries<any>(s.engines)) {
    lines.push("", `## Motor ${engine} (${e.models.round} en rondas, ${e.models.composer} en el compositor)`, "");
    const t = e.tracks;
    lines.push(`Temas compuestos: ${t.calls} (${t.valid} válidos), ${t.avgMs} ms promedio. Tokens por tema: ${t.avgTokens.in} de entrada, ${t.avgTokens.cacheRead} leídos de caché, ${t.avgTokens.cacheWrite} escritos en caché, ${t.avgTokens.out} de salida. **${usd(t.usdPerTrack)} por tema**.`, "");
    lines.push("| Audiencia | Mensajes por ronda | Rondas válidas | Recortadas | US$ por ronda | Cada | US$ por hora | Mes (4 h/día) | Mes (24 h) |", "|---|---|---|---|---|---|---|---|---|");
    for (const p of Object.values<any>(e.presets)) {
      const pr = p.projection;
      lines.push(`| ${p.label} | ${p.messagesPerRound} | ${p.ok}/${p.rounds} | ${p.normalized ?? 0} | ${usd(p.usdPerRound)} | ${pr.intervalSeconds} s | ${usd(pr.usdPerHour, 3)} | ${usd(pr.month4h, 2)} | ${usd(pr.month24h, 2)} |`);
    }
  }
  for (const [engine, e] of Object.entries<any>(s.engines)) {
    lines.push("", `## Bloques y pasadas contra rondas: motor ${engine}`, "", `Un bloque de ${s.settings.blockMinutes} min, una pasada cada ${s.settings.passMinutes} min: Claude solo se llama cuando hay algo que el clasificador no entendió, y se compone un tema cada ${s.settings.trackMinutes} min más el primero de cada bloque.`, "");
    lines.push("| Audiencia | Mensajes por pasada | Pasadas con llamada | US$ por llamada | US$ por hora (bloques) | US$ por hora (rondas) | Ahorro por hora | Mes 24 h (bloques) | Mes 24 h (rondas) |", "|---|---|---|---|---|---|---|---|---|");
    for (const p of Object.values<any>(e.presets)) {
      if (!p.blocks) continue;
      lines.push(`| ${p.label} | ${p.passes.messagesPerPass} | ${p.passes.calls}/${p.passes.passes} | ${usd(p.passes.usdPerCall)} | ${usd(p.blocks.usdPerHour, 3)} | ${usd(p.projection.usdPerHour, 3)} | ${usd(p.savedUsdPerHour, 3)} | ${usd(p.blocks.month24h, 2)} | ${usd(p.projection.month24h, 2)} |`);
    }
  }
  lines.push("", "\"Recortadas\": rondas en las que el motor api devolvió algo más largo que el contrato (más de 10 grupos, textos largos) y se recortó antes de validar, sin inventar nada (controller/normalize.ts).");
  lines.push("", `Las proyecciones suman las rondas (al intervalo adaptativo de cada audiencia) y el compositor (un tema cada ${s.settings.trackMinutes} min). Con el motor claude-code y la suscripción, los dólares son el equivalente en API que informa Claude Code.`);
  return lines.join("\n") + "\n";
}

// npm run bench:brain [-- --engines claude-code,api --tracks 10 --rounds 3 --pass-minutes 5 --block-minutes 30 --max-usd 2 --estimate]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { loadEnvLocal } = await import("./env-local.ts");
  const { engineDefaults } = await import("./engine-settings.ts");
  const root = path.join(import.meta.dirname, "..");
  loadEnvLocal(root, process.env, "development"); // a laptop tool, so .env.local is read
  const arg = (name: string, fallback: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const mode: Mode = "development";
  const { SettingsStore } = await import("./settings.ts");
  const dataFolder = dataDir(process.env, path.join(root, "data", "dev"));
  // The station's settings from the records' database (#597), the defaults when it cannot be reached.
  const { Storage } = await import("./storage.ts");
  const blocks = await Storage.connect(process.env)
    .then(async (storage) => {
      const store = await SettingsStore.open({ db: storage.db, station: storage.station, legacyFile: path.join(dataFolder, "settings.json") });
      await storage.close();
      return store.get().blocks;
    })
    .catch(() => new SettingsStore().get().blocks);
  const result = await runBench({
    root,
    mode,
    engines: arg("engines", "claude-code,api").split(",") as Engine[],
    tracks: Number(arg("tracks", "10")),
    roundsPerPreset: Number(arg("rounds", "3")),
    // The pass interval and block length: the settings' (data/dev/settings.json), unless given.
    passMinutes: Number(arg("pass-minutes", String(blocks.passMinutes))),
    blockMinutes: Number(arg("block-minutes", String(blocks.blockMinutes))),
    maxUsd: Number(arg("max-usd", "2")),
    estimate: process.argv.includes("--estimate"),
    outDir: path.join(dataFolder, "bench"),
    engineSettings: engineDefaults(process.env, mode),
  });
  console.log(fs.readFileSync(result.markdown, "utf8"));
}
