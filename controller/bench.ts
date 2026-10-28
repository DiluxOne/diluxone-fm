// The cost benchmark (development only): real calls through each engine to measure what a composed track, a
// round and a pass cost, then a projection per hour and per month for the audience presets: blocks and passes
// (a call only when a pass has something unread, one composition per block plus its other tracks) against
// today's adaptive 3-minute rounds. `--offline` prices the calls at given per-call costs instead of making them.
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
import { MUSIC_DEFAULTS } from "./music-settings.ts";
import { modelId } from "./pricing.ts";
import { RoundRunner } from "./round.ts";
import { DEFAULTS } from "./settings.ts";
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
  unreadShare: number; // of the passes, how many had something unread (only those call Claude)
  callsPerHour: number;
  passesUsdPerHour: number;
  tracksPerHour: number;
  composerUsdPerHour: number;
  usdPerHour: number;
  month4h: number;
  month24h: number;
};

// Blocks and passes: a pass every passMinutes calls Claude only when something was unread; each block composes its
// first track at the close and the rest on the trackMinutes timer.
export function projectBlocks(p: { usdPerCall: number; passMinutes: number; unreadShare: number; usdPerTrack: number; trackMinutes: number; blockMinutes: number }): BlockProjection {
  const callsPerHour = (60 / p.passMinutes) * p.unreadShare;
  const passesUsdPerHour = p.usdPerCall * callsPerHour;
  const tracksPerHour = (60 / p.blockMinutes) * Math.max(1, Math.ceil(p.blockMinutes / p.trackMinutes));
  const composerUsdPerHour = p.usdPerTrack * tracksPerHour;
  const usdPerHour = passesUsdPerHour + composerUsdPerHour;
  return { passMinutes: p.passMinutes, blockMinutes: p.blockMinutes, unreadShare: p.unreadShare, callsPerHour, passesUsdPerHour, tracksPerHour, composerUsdPerHour, usdPerHour, month4h: usdPerHour * 4 * 30, month24h: usdPerHour * 24 * 30 };
}

// Engines that make no call: each answer costs what was measured before (docs/SPEC.md), so the projection
// compares how many calls blocks and rounds make. The round answer is a valid one with nothing resolved.
export function offlineEngines(usdPerCall: number, usdPerTrack: number): (kind: "round" | "track") => Brain {
  const usage = (costUsd: number) => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd });
  return (kind) => async () =>
    kind === "track"
      ? { ok: false, error: "offline", usageLimit: false, durationMs: 1, usage: usage(usdPerTrack) }
      : { ok: true, decision: { resolved: [], screen: "Medición sin llamadas", chat_reply: null }, durationMs: 1, usage: usage(usdPerCall) };
}

export type BenchOptions = {
  root: string;
  mode: Mode;
  engines: Engine[];
  tracks: number;
  roundsPerPreset: number;
  maxUsd: number;
  passMinutes?: number; // default: the settings' blocks.passMinutes
  blockMinutes?: number; // default: the settings' blocks.blockMinutes
  offline?: boolean; // the calls were priced, not made (offlineEngines)
  outDir: string;
  engineSettings?: EngineSettings;
  env?: Record<string, string | undefined>;
  make?: (kind: "round" | "track", engine: Engine) => Brain; // tests replace the engines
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
  const passMinutes = options.passMinutes ?? DEFAULTS.blocks.passMinutes;
  const blockMinutes = options.blockMinutes ?? DEFAULTS.blocks.blockMinutes;
  let spent = 0;
  let stoppedByCap = false;
  const capReached = () => {
    if (spent >= options.maxUsd) stoppedByCap = true;
    return stoppedByCap;
  };

  const make =
    options.make ||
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
    if (engine === "api" && !env.ANTHROPIC_API_KEY) {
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
      const roundsProjection = project({ usdPerRound: roundAvg.usd, intervalSeconds: interval, usdPerTrack: trackAvg.usd, trackMinutes: music.trackMinutes });

      // (c) the same audience in passes: only the passes with something unread call Claude
      const perPass = Math.min(MESSAGES_MAX, c.mode === "once" ? c.viewers : Math.round(c.perMinute * passMinutes));
      const passGen = traffic.create(1979);
      const passRunner = new RoundRunner({ brain, broadcast: () => {}, reply: () => {} });
      const calls = tally();
      let passes = 0;
      for (let i = 0; i < options.roundsPerPreset && !capReached(); i++) {
        passGen.batch(c, perPass).forEach((m: { author: string; text: string }, k: number) => passRunner.receive({ id: `${preset.id}-p${i}-${k}`, author: m.author, text: m.text } as ChatMessage));
        const report = await passRunner.runPass();
        passes++;
        if (report.brainMs !== undefined) add(calls, !report.errors?.length, report.brainMs, report.usage);
        spent += report.usage?.costUsd || 0;
        log(`${engine} ${preset.id} pass ${i + 1}: ${perPass} messages · ${report.brainMs !== undefined ? "Claude called" : "nothing unread, no call"} · US$ ${(report.usage?.costUsd || 0).toFixed(5)}`);
      }
      const passAvg = avg(calls);
      const unreadShare = passes ? calls.calls / passes : 0;
      // A pass with nothing measured yet (all read) costs like a round when it does call.
      const blocks = projectBlocks({ usdPerCall: calls.calls ? passAvg.usd : roundAvg.usd, passMinutes, unreadShare, usdPerTrack: trackAvg.usd, trackMinutes: music.trackMinutes, blockMinutes });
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
        blocks: { messagesPerPass: perPass, passes, calls: calls.calls, usdPerCall: passAvg.usd, projection: blocks },
        savedUsdPerHour: roundsProjection.usdPerHour - blocks.usdPerHour,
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
    offline: Boolean(options.offline),
    maxUsd: options.maxUsd,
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
  lines.push(`Gastado en esta medición: ${usd(s.spentUsd)} (tope ${usd(s.maxUsd, 2)})${s.stoppedByCap ? ". Se cortó al llegar al tope." : "."}`);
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
    lines.push("", `## Bloques de ${s.settings.blockMinutes} min y pasadas cada ${s.settings.passMinutes} min contra rondas (motor ${engine})`, "");
    lines.push(blocksTable(e.presets));
  }
  if (s.offline) lines.push("", "Medición sin llamadas (`--offline`): cada llamada se cuenta al costo por llamada dado, así que la comparación mide cuántas llamadas hace cada esquema.");
  lines.push("", "\"Recortadas\": rondas en las que el motor api devolvió algo más largo que el contrato (más de 10 grupos, textos largos) y se recortó antes de validar, sin inventar nada (controller/normalize.ts).");
  lines.push("", `Las proyecciones suman las rondas (al intervalo adaptativo de cada audiencia) y el compositor (un tema cada ${s.settings.trackMinutes} min). Con el motor claude-code y la suscripción, los dólares son el equivalente en API que informa Claude Code.`);
  return lines.join("\n") + "\n";
}

// Blocks against rounds per audience: calls and US$ per hour, with the share of passes that had something unread.
export function blocksTable(presets: Record<string, any>): string {
  const lines = ["| Audiencia | Pasadas con algo sin leer | Llamadas por hora (pasadas) | US$ por hora (bloques) | Llamadas por hora (rondas) | US$ por hora (rondas) | Ahorro por hora | Mes 24 h (bloques) | Mes 24 h (rondas) |", "|---|---|---|---|---|---|---|---|---|"];
  for (const p of Object.values<any>(presets)) {
    const b = p.blocks.projection;
    const r = p.projection;
    lines.push(`| ${p.label} | ${Math.round(b.unreadShare * 100)}% | ${b.callsPerHour.toFixed(1).replace(".", ",")} | ${usd(b.usdPerHour, 3)} | ${r.roundsPerHour} | ${usd(r.usdPerHour, 3)} | ${usd(p.savedUsdPerHour, 3)} | ${usd(b.month24h, 2)} | ${usd(r.month24h, 2)} |`);
  }
  return lines.join("\n");
}

// npm run bench:brain [-- --engines claude-code,api --tracks 10 --rounds 3 --max-usd 2 --pass-minutes 5 --block-minutes 30]
// --offline [--usd-per-call 0.0021 --usd-per-track 0.0035]: no calls, each priced at those costs.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { loadEnvLocal } = await import("./env-local.ts");
  const { engineDefaults } = await import("./engine-settings.ts");
  const root = path.join(import.meta.dirname, "..");
  loadEnvLocal(root);
  const arg = (name: string, fallback: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const mode: Mode = "development";
  const offline = process.argv.includes("--offline");
  const priced = offline ? offlineEngines(Number(arg("usd-per-call", "0.0021")), Number(arg("usd-per-track", "0.0035"))) : null;
  const result = await runBench({
    passMinutes: Number(arg("pass-minutes", String(DEFAULTS.blocks.passMinutes))),
    blockMinutes: Number(arg("block-minutes", String(DEFAULTS.blocks.blockMinutes))),
    ...(priced && { offline: true, make: (kind: "round" | "track") => priced(kind), env: { ...process.env, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || "offline" } }),
    root,
    mode,
    engines: arg("engines", "claude-code,api").split(",") as Engine[],
    tracks: Number(arg("tracks", "10")),
    roundsPerPreset: Number(arg("rounds", "3")),
    maxUsd: Number(arg("max-usd", "2")),
    outDir: path.join(process.env.FM_DATA_DIR || path.join(root, "data", "dev"), "bench"),
    engineSettings: engineDefaults(process.env, mode),
  });
  console.log(fs.readFileSync(result.markdown, "utf8"));
}
