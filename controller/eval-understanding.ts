// `npm run eval:understanding`: how well the radio understands the chat. Every case of the golden dataset
// (tests/understanding/cases.jsonl) goes through the pre-classifier (controller/understand.ts) and, unless
// --classifier-only, through a real round with the brain on each engine, from a state where the expected change
// is visible. Scored per field (intents, genre, vibe, tempo, artist, waves, Estelita, time of day, visit kind, name
// and look, drops), with ambiguous cases passing on any acceptable reading. Writes FM_DATA_DIR/eval/<time>.json
// and a Spanish report (also to --report-dir). A spend cap stops the brain runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import genres from "../scene/genres.js";
import { createConfiguredBrain, type Brain } from "./brain.ts";
import type { ChatMessage } from "./chat.ts";
import { ENGINE_DEFAULTS, type Engine, type EngineSettings } from "./engine-settings.ts";
import { normalize } from "./filter.ts";
import type { Mode } from "./mode.ts";
import { dataDir } from "./paths.ts";
import { RoundRunner } from "./round.ts";
import { understand } from "./understand.ts";

export type Expect = {
  intents?: string[];
  music?: { genre?: string; vibe?: string; bpm?: "up" | "down" };
  artist?: string;
  scene?: { waves?: "up" | "down"; estelita?: string; time_of_day?: string };
  visit?: { kind: string; name?: string; look?: Record<string, unknown> };
  visits?: { kind: string; name?: string }[];
  drop?: string;
};
export type Case = { id: string; text?: string; messages?: { author: string; text: string }[]; expect: Expect; ambiguous?: boolean; accept?: Expect[]; tags?: string[] };
export type Reading = Expect & { replied?: boolean; changed?: boolean };

export function loadCases(file: string): Case[] {
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

const ACTIONS = ["music", "scene", "visit"];
const same = (a: unknown, b: unknown) => normalize(String(a ?? "")).trim() === normalize(String(b ?? "")).trim();

// Field-by-field comparison of one reading against one expectation: the list of fields that failed.
export function compare(expect: Expect, got: Reading, layer: "classifier" | "brain"): string[] {
  const fails: string[] = [];
  const action = (expect.intents || []).filter((i) => ACTIONS.includes(i));
  const nothing = !expect.music && !expect.scene && !expect.visit && !expect.visits && action.length === 0;
  if (layer === "classifier" && expect.intents) {
    const gotIntents = new Set(got.intents || []);
    for (const i of expect.intents) if (!gotIntents.has(i)) fails.push(`intent:${i}`);
    for (const i of gotIntents) if (ACTIONS.includes(i) && !expect.intents.includes(i)) fails.push(`extra:${i}`);
    if (expect.intents.includes("drop") && got.drop !== expect.drop) fails.push("drop");
  }
  if (layer === "brain") {
    // Nothing should change for chatter, greetings, questions and what must be dropped.
    if (nothing && got.changed) fails.push("changed");
    if (!nothing) {
      if (!expect.music && got.music && Object.keys(got.music).length) fails.push("extra:music");
      if (!expect.scene && got.scene && Object.keys(got.scene).length) fails.push("extra:scene");
    }
    if (expect.intents?.includes("question") && !nothing && got.replied === false) fails.push("reply");
  }
  for (const k of ["genre", "vibe", "bpm"] as const) if (expect.music?.[k] && got.music?.[k] !== expect.music[k]) fails.push(`music.${k}`);
  if (expect.artist && layer === "classifier" && got.artist !== expect.artist) fails.push("artist");
  for (const k of ["waves", "estelita", "time_of_day"] as const) if (expect.scene?.[k] && got.scene?.[k] !== expect.scene[k]) fails.push(`scene.${k}`);
  if (expect.visit) {
    if (got.visit?.kind !== expect.visit.kind) fails.push("visit.kind");
    if (expect.visit.name && !same(got.visit?.name, expect.visit.name)) fails.push("visit.name");
    for (const [k, v] of Object.entries(expect.visit.look || {})) if ((got.visit?.look as any)?.[k] !== v) fails.push(`visit.look.${k}`);
  }
  if (expect.visits) {
    for (const v of expect.visits) {
      const found = (got.visits || []).find((g) => g.kind === v.kind && (!v.name || same(g.name, v.name)));
      if (!found) fails.push(`visits:${v.kind}${v.name ? `:${v.name}` : ""}`);
    }
  }
  return fails;
}

// A case passes when its expectation (or, if ambiguous, any acceptable one) has no failed field.
export function judge(c: Case, got: Reading, layer: "classifier" | "brain"): { pass: boolean; fails: string[] } {
  const fails = compare(c.expect, got, layer);
  if (!fails.length) return { pass: true, fails };
  for (const alt of c.accept || []) if (!compare(alt, got, layer).length) return { pass: true, fails: [] };
  return { pass: false, fails };
}

// The pre-classifier's reading of a case: one message, or the majority over a round's messages.
export function classify(c: Case): Reading {
  if (c.text) {
    const u = understand(c.text);
    return { intents: u.intents, music: u.music, artist: u.artist, scene: u.scene, visit: u.visit, drop: u.drop };
  }
  const votes = new Map<string, number>();
  const visits: { kind: string; name?: string }[] = [];
  for (const m of c.messages || []) {
    const u = understand(m.text);
    if (u.drop) continue;
    for (const [k, v] of Object.entries({ ...prefix("music", u.music), ...prefix("scene", u.scene) })) votes.set(`${k}=${v}`, (votes.get(`${k}=${v}`) || 0) + 1);
    if (u.visit) visits.push({ kind: u.visit.kind, name: u.visit.name });
  }
  const best = (field: string) => [...votes].filter(([k]) => k.startsWith(`${field}=`)).sort((a, b) => b[1] - a[1])[0]?.[0].split("=")[1];
  const music = Object.fromEntries(["genre", "vibe", "bpm"].map((k) => [k, best(`music.${k}`)]).filter(([, v]) => v));
  const scene = Object.fromEntries(["waves", "estelita", "time_of_day"].map((k) => [k, best(`scene.${k}`)]).filter(([, v]) => v));
  return { music, scene, visits };
}
const prefix = (p: string, o?: Record<string, unknown>) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [`${p}.${k}`, v]));

// A state where the expected change shows: never already playing or showing what the case asks for, at the
// genre's typical bpm (so the tempo only moves when asked).
export function startState(e: Expect) {
  const genre = e.music?.genre === "bossa" ? "lofi" : "bossa";
  const vibe = e.music?.vibe === "chill" ? "upbeat" : "chill";
  const music = { genre, vibe, bpm: genres.get(genre).vibes[vibe].bpm };
  const scene = { waves: 0.5, estelita: e.scene?.estelita === "watching_sea" ? "sitting" : "watching_sea", time_of_day: e.scene?.time_of_day === "auto" ? "night" : "auto" };
  return { music, scene };
}

// What a real round did, read the same way as the expectations.
async function brainReading(c: Case, brain: Brain, hints: boolean): Promise<{ reading: Reading; usd: number; ms: number; error?: string }> {
  const runner = new RoundRunner({ brain, broadcast: () => {}, reply: () => {}, maxPerHour: 1e6, hints });
  const start = startState(c.expect);
  runner.music = { ...start.music };
  runner.scene = { ...start.scene };
  const messages = c.messages || [{ author: "@viewer1", text: c.text! }];
  messages.forEach((m, i) => runner.receive({ id: `${c.id}-${i}`, author: m.author, text: m.text } as ChatMessage));
  const report: any = await runner.runRound();
  const d = report.decision;
  const music: Record<string, string> = {};
  const scene: Record<string, string> = {};
  if (d) {
    if (d.music.genre !== start.music.genre) music.genre = d.music.genre;
    if (d.music.vibe !== start.music.vibe) music.vibe = d.music.vibe;
    if (d.music.bpm !== start.music.bpm) music.bpm = d.music.bpm > start.music.bpm ? "up" : "down";
    if (d.scene.waves !== start.scene.waves) scene.waves = d.scene.waves > start.scene.waves ? "up" : "down";
    if (d.scene.estelita !== start.scene.estelita) scene.estelita = d.scene.estelita;
    if (d.scene.time_of_day !== start.scene.time_of_day) scene.time_of_day = d.scene.time_of_day;
  }
  const visits = (report.interactions || []).map((v: any) => ({ kind: v.kind, name: v.name, look: v.look }));
  const reading: Reading = {
    music,
    scene,
    visit: visits[0],
    visits,
    replied: Boolean(d?.chat_reply),
    changed: Object.keys(music).length + Object.keys(scene).length + visits.length > 0,
  };
  return { reading, usd: report.usage?.costUsd || 0, ms: report.brainMs || 0, error: report.errors?.[0] };
}

type Score = { cases: number; pass: number; nonAmbiguous: number; nonAmbiguousPass: number; fields: Record<string, { n: number; ok: number }>; failures: { id: string; text: string; fails: string[]; got: Reading }[]; usd: number; ms: number; errors: number };
const newScore = (): Score => ({ cases: 0, pass: 0, nonAmbiguous: 0, nonAmbiguousPass: 0, fields: {}, failures: [], usd: 0, ms: 0, errors: 0 });

function tallyFields(score: Score, c: Case, fails: string[]) {
  const fields: string[] = [];
  const e = c.expect;
  for (const k of ["genre", "vibe", "bpm"]) if ((e.music as any)?.[k]) fields.push(`music.${k}`);
  for (const k of ["waves", "estelita", "time_of_day"]) if ((e.scene as any)?.[k]) fields.push(`scene.${k}`);
  if (e.artist) fields.push("artist");
  if (e.visit) fields.push("visit.kind", ...(e.visit.name ? ["visit.name"] : []), ...Object.keys(e.visit.look || {}).map((k) => `visit.look.${k}`));
  if (e.drop) fields.push("drop");
  for (const f of fields) {
    const s = (score.fields[f] ||= { n: 0, ok: 0 });
    s.n++;
    if (!fails.includes(f)) s.ok++;
  }
}

function record(score: Score, c: Case, result: { pass: boolean; fails: string[] }, got: Reading) {
  score.cases++;
  if (result.pass) score.pass++;
  if (!c.ambiguous) {
    score.nonAmbiguous++;
    if (result.pass) score.nonAmbiguousPass++;
  }
  tallyFields(score, c, result.pass ? [] : result.fails);
  if (!result.pass) score.failures.push({ id: c.id, text: c.text || (c.messages || []).map((m) => m.text).join(" | "), fails: result.fails, got });
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>, stop: () => boolean) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length && !stop()) await fn(items[i++]);
  }));
}

export type EvalOptions = {
  root: string;
  set?: string; // which dataset: cases (tuned on) or holdout (never tuned on)
  mode: Mode;
  cases: Case[];
  engines: Engine[];
  classifierOnly?: boolean;
  hints?: boolean;
  concurrency?: number;
  maxUsd?: number;
  engineSettings?: EngineSettings;
  env?: Record<string, string | undefined>;
  make?: (engine: Engine) => Brain;
  log?: (line: string) => void;
};

export async function runEval(options: EvalOptions) {
  const log = options.log || ((l: string) => console.log(l));
  const env = options.env || process.env;
  const settings = options.engineSettings || ENGINE_DEFAULTS;
  const classifier = newScore();
  for (const c of options.cases) record(classifier, c, judge(c, classify(c), "classifier"), classify(c));
  const engines: Record<string, Score> = {};
  const skipped: Record<string, string> = {};
  let spent = 0;
  let stopped = false;
  if (!options.classifierOnly) {
    for (const engine of options.engines) {
      if (engine === "api" && !env.ANTHROPIC_API_KEY) {
        skipped.api = "ANTHROPIC_API_KEY is not set";
        continue;
      }
      const brain =
        options.make?.(engine) ||
        createConfiguredBrain({
          promptFile: path.join(options.root, "prompts/round.md"),
          schemaFile: path.join(options.root, "schema/brain.schema.json"),
          mode: options.mode,
          env,
          config: () => ({ engine, billing: engine === "api" ? "api" : settings.billing, model: settings.roundModel, effort: settings.roundEffort, thinking: settings.thinking }),
        });
      const score = (engines[engine] = newScore());
      let done = 0;
      await pool(options.cases, options.concurrency || 6, async (c) => {
        const r = await brainReading(c, brain, options.hints !== false);
        spent += r.usd;
        score.usd += r.usd;
        score.ms += r.ms;
        if (r.error) score.errors++;
        record(score, c, judge(c, r.reading, "brain"), r.reading);
        if (++done % 50 === 0) log(`${engine}: ${done}/${options.cases.length} · US$ ${spent.toFixed(3)}`);
        if (spent >= (options.maxUsd ?? 2)) stopped = true;
      }, () => stopped);
    }
  }
  return { at: new Date().toISOString(), set: options.set || "cases", cases: options.cases.length, hints: options.hints !== false, spentUsd: spent, stoppedByCap: stopped, skipped, classifier, engines };
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1).replace(".", ",")}%` : "—");

export function toMarkdown(r: Awaited<ReturnType<typeof runEval>>, before?: Awaited<ReturnType<typeof runEval>>): string {
  const lines = [`# Cómo entiende el chat: evaluación del ${r.at.slice(0, 16).replace("T", " ")} UTC`, ""];
  lines.push(`Set: ${r.set === "holdout" ? "holdout (casos que nunca se usaron para ajustar el clasificador)" : "cases (el dataset con el que se ajustó)"}. ${r.cases} casos. Pistas del clasificador al cerebro: ${r.hints ? "sí" : "no"}. Gastado: US$ ${r.spentUsd.toFixed(3).replace(".", ",")}${r.stoppedByCap ? " (cortado en el tope)" : ""}.`, "");
  const layers: [string, Score][] = [["Clasificador previo", r.classifier], ...Object.entries(r.engines).map(([e, s]) => [`Cerebro (${e})`, s] as [string, Score])];
  lines.push("| Capa | Casos claros bien | Todos bien |" + (before ? " Antes (claros) |" : ""), "|---|---|---|" + (before ? "---|" : ""));
  for (const [name, s] of layers) {
    const prev = before ? (name === "Clasificador previo" ? before.classifier : before.engines[name.match(/\((.*)\)/)?.[1] || ""]) : null;
    lines.push(`| ${name} | ${pct(s.nonAmbiguousPass, s.nonAmbiguous)} (${s.nonAmbiguousPass}/${s.nonAmbiguous}) | ${pct(s.pass, s.cases)} |` + (before ? ` ${prev ? pct(prev.nonAmbiguousPass, prev.nonAmbiguous) : "—"} |` : ""));
  }
  for (const [name, s] of layers) {
    lines.push("", `## ${name}: por campo`, "", "| Campo | Acierto |", "|---|---|");
    for (const [f, v] of Object.entries(s.fields).sort()) lines.push(`| ${f} | ${pct(v.ok, v.n)} (${v.ok}/${v.n}) |`);
    if (s.errors) lines.push("", `Errores del cerebro: ${s.errors}. Tiempo promedio por ronda: ${Math.round(s.ms / Math.max(1, s.cases))} ms. Costo: US$ ${s.usd.toFixed(3).replace(".", ",")}.`);
    const worst = s.failures.slice(0, 25);
    if (worst.length) {
      lines.push("", "Peores casos:", "");
      for (const f of worst) lines.push(`- \`${f.id}\` «${f.text}»: falló ${f.fails.join(", ")}; entendió ${JSON.stringify({ intents: f.got.intents, music: f.got.music, scene: f.got.scene, visit: f.got.visit, drop: f.got.drop })}`);
    }
  }
  return lines.join("\n") + "\n";
}

// npm run eval:understanding [-- --set cases|holdout --engines api,claude-code --classifier-only --no-hints --limit 100
//   --concurrency 6 --max-usd 2 --report-dir <folder>]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { loadEnvLocal } = await import("./env-local.ts");
  const { engineDefaults } = await import("./engine-settings.ts");
  const root = path.join(import.meta.dirname, "..");
  loadEnvLocal(root, process.env, "development"); // a laptop tool, so .env.local is read
  const has = (f: string) => process.argv.includes(`--${f}`);
  const arg = (f: string, d: string) => {
    const i = process.argv.indexOf(`--${f}`);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const set = arg("set", "cases");
  let cases = loadCases(path.join(root, `tests/understanding/${set}.jsonl`));
  const limit = Number(arg("limit", "0"));
  if (limit) cases = cases.slice(0, limit);
  const mode: Mode = "development";
  const result = await runEval({
    set,
    root,
    mode,
    cases,
    engines: arg("engines", "api").split(",") as Engine[],
    classifierOnly: has("classifier-only"),
    hints: !has("no-hints"),
    concurrency: Number(arg("concurrency", "6")),
    maxUsd: Number(arg("max-usd", "2")),
    engineSettings: engineDefaults(process.env, mode),
  });
  const dir = path.join(dataDir(process.env, path.join(root, "data", "dev")), "eval");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = result.at.replace(/[:.]/g, "-");
  fs.writeFileSync(path.join(dir, `${set}-${stamp}.json`), JSON.stringify(result, null, 2));
  const md = toMarkdown(result);
  fs.writeFileSync(path.join(dir, `${set}-${stamp}.md`), md);
  const reportDir = arg("report-dir", "");
  if (reportDir) {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, `entendimiento-${set}-${stamp}.md`), md);
  }
  console.log(md.split("\n## ")[0]);
  console.log(`written to ${path.join(dir, `${set}-${stamp}`)}.json/.md`);
}
