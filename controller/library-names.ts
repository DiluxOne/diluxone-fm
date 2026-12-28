// The library's track names (#501): one Claude call (prompts/track-names.md, schema/track-names.schema.json) proposes
// an original name for each unnamed track, through the brain's engine and settings like the round and the composer
// (no tools, no MCP, structured output). The input carries each track's id, its catalog label, vibe, bpm and key and
// the names already taken, never the ACE-Step prompt or anything from the chat. Every name passes trackNameProblem
// before it is written; what fails goes back once with its reason, and what still fails stays unnamed. A name already
// set is never touched. Each call is recorded in `calls` as kind `naming`, and the budget and Claude's off switch are
// checked before calling. The CLIs (scripts/library-import.mjs, scripts/library-name.mjs) open it with openNaming.
import fs from "node:fs";
import path from "node:path";
import { blobStoreFromEnv, type BlobStore } from "./blob-store.ts";
import { createConfiguredBrain, type Brain, type BrainResult } from "./brain.ts";
import { BudgetWatch } from "./costs.ts";
import { engineDefaults, type EngineSettings } from "./engine-settings.ts";
import { Library, libraryDir, libraryTitle, NAME_MAX, trackNameProblem, type LibraryTrack } from "./library.ts";
import { LibrarySync } from "./library-sync.ts";
import { modeFrom, type Mode } from "./mode.ts";
import { brainStatus, SettingsStore, targetDefaults, type Settings } from "./settings.ts";
import { Storage } from "./storage.ts";
import type { Db } from "./store/db.ts";

const ROOT = path.join(import.meta.dirname, "..");
export const NAMING_MAX_TRACKS = 200; // tracks a run asks names for
const NAMING_TIMEOUT_MS = 180_000;
const THEME = "la playa de Mar de Ajó (Argentina): el mar, los médanos, el muelle, el viento, la luz y la gente, a la hora y con el ánimo del tema";

export type NamingResult = { named: { id: string; name: string }[]; unnamed: { id: string; reason: string }[]; calls: number };
export type NamingOptions = {
  storage?: Storage;
  settings?: Settings;
  engine?: EngineSettings; // the billing recorded with a call whose usage does not say its engine
  now?: () => number;
  ids?: string[]; // only these tracks (the ones an import added); every unnamed one otherwise
};

type Ask = { id: string; label: string; vibe: string; bpm: number | null; key: string | null; problem?: string };

// Names the unnamed tracks (all of them, or `ids`), at most NAMING_MAX_TRACKS a run, in at most 2 calls.
export async function nameTracks(library: Library, brain: Brain, options: NamingOptions = {}): Promise<NamingResult> {
  const now = options.now || Date.now;
  const wanted = options.ids && new Set(options.ids);
  const unnamed = library.tracks().filter((t) => t.name === undefined && (!wanted || wanted.has(t.id)));
  const result: NamingResult = { named: [], unnamed: [], calls: 0 };
  if (!unnamed.length) return result;
  const batch = unnamed.slice(0, NAMING_MAX_TRACKS);
  for (const t of unnamed.slice(NAMING_MAX_TRACKS)) result.unnamed.push({ id: t.id, reason: `more than ${NAMING_MAX_TRACKS} tracks in one run: run it again` });

  const off = await claudeOff(options, now());
  if (off) {
    for (const t of batch) result.unnamed.push({ id: t.id, reason: off });
    return result;
  }

  const taken = library.tracks().flatMap((t) => (t.name === undefined ? [] : [t.name]));
  const accepted = new Map<string, string>(); // id → name
  let asks: Ask[] = batch.map((t) => ask(t));
  const problems = new Map<string, string>();
  for (let attempt = 0; attempt < 2 && asks.length; attempt++) {
    const answer = await brain({ theme: THEME, language: "es-AR (rioplatense)", max_length: NAME_MAX, taken: [...taken, ...accepted.values()], tracks: asks });
    result.calls++;
    await record(options, answer, now());
    problems.clear();
    const proposed = new Map<string, unknown>();
    if (answer.ok) {
      const names = (answer.decision as { names?: unknown })?.names;
      for (const entry of Array.isArray(names) ? names : []) {
        const id = (entry as { id?: unknown })?.id;
        if (typeof id === "string" && !proposed.has(id)) proposed.set(id, (entry as { name?: unknown }).name);
      }
    }
    for (const a of asks) {
      if (!answer.ok) {
        problems.set(a.id, "the naming call failed");
        continue;
      }
      if (!proposed.has(a.id)) {
        problems.set(a.id, "no name was proposed for it");
        continue;
      }
      const raw = proposed.get(a.id);
      const name = typeof raw === "string" ? raw.trim() : raw;
      const problem = trackNameProblem(name, [...taken, ...accepted.values()]);
      if (problem) problems.set(a.id, problem);
      else accepted.set(a.id, name as string);
    }
    // A failed call is not asked again: the next run will.
    if (!answer.ok) break;
    asks = batch.filter((t) => problems.has(t.id)).map((t) => ask(t, problems.get(t.id)));
  }

  // One write, in one transaction: a name only where none is set yet, and never one another track took meanwhile.
  if (accepted.size) {
    const written = await library.nameUnnamed(accepted);
    for (const [id, reason] of written.refused) problems.set(id, reason);
    result.named.push(...written.named);
  }
  for (const t of batch) {
    if (result.named.some((n) => n.id === t.id)) continue;
    if (problems.has(t.id)) result.unnamed.push({ id: t.id, reason: problems.get(t.id)! });
  }
  return result;
}

const ask = (t: LibraryTrack, problem?: string): Ask => ({ id: t.id, label: libraryTitle(t.genre, t.vibe), vibe: t.vibe, bpm: t.bpm, key: t.key, ...(problem && { problem }) });

// Why Claude may not be called now, or null: switched off (by hand, schedule or exception) or the budget spent.
async function claudeOff(options: NamingOptions, now: number): Promise<string | null> {
  if (!options.settings) return null;
  if (!brainStatus(options.settings, now).on) return "Claude is off";
  if (options.storage) {
    const stop = (await new BudgetWatch(options.storage).check(options.settings, now)).stopUntil;
    if (stop && stop > now) return "Claude's budget is spent";
  }
  return null;
}

// Every call that went out is kept for the costs, like the controller's (no call went out: a missing credential).
async function record(options: NamingOptions, answer: BrainResult, at: number): Promise<void> {
  if (!options.storage || (!answer.durationMs && !answer.usage)) return;
  const u = answer.usage;
  const engine = u?.engine || options.engine?.engine || "claude-code";
  await options.storage.recordCall({
    at, kind: "naming", model: u?.model || "unknown", engine, billing: engine === "api" ? "api" : options.engine?.billing || "api", durationMs: answer.durationMs,
    inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0, cacheReadTokens: u?.cacheReadTokens ?? 0, cacheCreationTokens: u?.cacheCreationTokens ?? 0,
    costUsd: u?.costUsd ?? 0, ok: answer.ok, usageLimit: !answer.ok && answer.usageLimit,
  });
}

// What a CLI opens, as its mode's entry point does: the data directory (FM_DATA_DIR, or data/dev), the library (its
// rows in the records' database, its files in FM_DATA_DIR/library, the storage when FM_STORAGE_ACCOUNT is set), the
// settings, the engine settings (the environment's, plus the saved `engine` in development only) and the records
// (FM_DATABASE_URL's database, the running station's).
export type Naming = { library: Library; blobs: BlobStore | null; storage: Storage; settings: Settings; engine: EngineSettings; mode: Mode; brain: Brain; close: () => Promise<void> };
export async function openNaming(env: Record<string, string | undefined>, o: { openDb?: (env: Record<string, string | undefined>) => Db } = {}): Promise<Naming> {
  const mode = modeFrom(env);
  const dir = libraryDir(env);
  const dataDir = path.dirname(dir);
  fs.mkdirSync(dataDir, { recursive: true });
  const storage = await Storage.connect(env, { open: o.openDb });
  // The station's settings from the records' database (#597; settings.json is imported once when the table is empty).
  const store = await SettingsStore.open({ db: storage.db, station: storage.station, legacyFile: path.join(dataDir, "settings.json"), defaults: targetDefaults(env) });
  const settings = store.get();
  const engine: EngineSettings = (mode === "development" && settings.engine) || engineDefaults(env, mode);
  const blobs = await blobStoreFromEnv(env);
  const library = await Library.open({ dir, db: storage.db, station: storage.station, sync: new LibrarySync({ dir, blobs }) });
  const brain = createConfiguredBrain({
    promptFile: path.join(ROOT, "prompts/track-names.md"),
    schemaFile: path.join(ROOT, "schema/track-names.schema.json"),
    mode,
    timeoutMs: NAMING_TIMEOUT_MS,
    env,
    config: () => ({ engine: engine.engine, billing: engine.billing, model: engine.roundModel, effort: engine.roundEffort, thinking: engine.thinking }),
  });
  return { library, blobs, storage, settings, engine, mode, brain, close: () => storage.close() };
}

// What a CLI prints: ids, names and counts, never a prompt.
export function printNaming(result: NamingResult, log: (line: string) => void = console.log): void {
  for (const n of result.named) log(`${n.id}: named "${n.name}"`);
  for (const u of result.unnamed) log(`${u.id}: unnamed (${u.reason})`);
  log(`names: named ${result.named.length}, unnamed ${result.unnamed.length}, ${result.calls} Claude call${result.calls === 1 ? "" : "s"}`);
}
