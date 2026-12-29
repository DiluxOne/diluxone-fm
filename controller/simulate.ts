// npm run dev (or npm run simulate): the control center in development mode. The scene, the real round
// controller with the real brain, and a page that looks like a YouTube live page: the chat is only what YouTube
// would show; below the video are the control center's tabs (the same as production) plus the emulation tabs
// (audience, Estelita, beach and life, time and weather, music). Everything listens on 127.0.0.1 only.
import { spawn } from "node:child_process";
import path from "node:path";
import dev from "../scene/dev.js";
import { runBench, type BenchOptions } from "./bench.ts";
import { createConfiguredBrain, type Brain } from "./brain.ts";
import { SimulatedChat } from "./chat.ts";
import { createAdminGuard } from "./admin-guard.ts";
import { claudeComposer, type Composition } from "./composer.ts";
import { startControlServer } from "./control-server.ts";
import { blobStoreFromEnv } from "./blob-store.ts";
import { openLibrary } from "./library.ts";
import { startController } from "./controller.ts";
import { CrowdEmulator, crowdPushDue } from "./crowd.ts";
import { devFeedConfig } from "./dev-feed.ts";
import { engineDefaults, validateEngineSettings, type EngineSettings } from "./engine-settings.ts";
import { loadEnvLocal } from "./env-local.ts";
import { sceneEnv } from "./scene-env.ts";
import { MUSIC_RANGES, musicFromSettings, rebaseMusic, validateMusicSettings, type MusicSettings } from "./music-settings.ts";
import { requireMode } from "./mode.ts";
import { startDataDir, startDatabase } from "./data-dir.ts";
import { SettingsStore } from "./settings.ts";
import { useSecurityLog } from "./store/events.ts";
import { UsageLog } from "./usage.ts";
import { WEATHER_DESCRIPTIONS } from "./weather.ts";
import weatherModel from "../scene/weather-model.js";

// A git-ignored .env.local on the laptop may hold ANTHROPIC_API_KEY for the api engine; it never overrides the shell.
loadEnvLocal(path.join(import.meta.dirname, ".."), process.env, "development");

// Development is opted into here, and only here; an environment that says production stops it cold.
let mode;
try {
  mode = requireMode("development", process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const HOST = "127.0.0.1";
const ROOT = path.join(import.meta.dirname, "..");
const env = process.env;
const scenePort = Number(env.FM_SCENE_PORT || 8180);
const wsPort = Number(env.FM_WS_PORT || 8181);
const simPort = Number(env.FM_SIM_PORT || 8182);
// Development keeps its own settings and stats, apart from the production-like ones in data/.
// Checked before anything opens it (#504), as production does.
const data = startDataDir(env, path.join(ROOT, "data", "dev"));
if (data.line) {
  console.log(data.line);
  process.exit(1);
}
const dataDir = data.dir;
// The pass interval in development (minutes), unless settings.json already has one.
const passMinutes = Number(env.FM_PASS_MINUTES || 1);

// The scene, served exactly as on the VM, with only PATH and its port (no secret reaches it).
const scene = spawn(process.execPath, [path.join(ROOT, "scripts/serve-scene.js")], {
  env: sceneEnv(env, scenePort),
  stdio: "inherit",
});

// How Claude is reached (claude-code or api engine, model, effort, billing), changed live from Laboratorio.
// Records in PostgreSQL (controller/storage.ts, FM_DATABASE_URL's database, the station FM_STATION_ID): checked and
// migrated before anything else uses them (#594); the daily summary's older JSON files are imported once.
const records = await startDatabase(env);
if (records.line) {
  console.log(records.line);
  process.exit(1);
}
const storage = records.storage!;
// The station's settings live in the records' database (#597): settings.json is imported once when the table is empty.
const settings = await SettingsStore.open({ db: storage.db, station: storage.station, legacyFile: path.join(dataDir, "settings.json"), defaults: { blocks: { passMinutes } }, log: console.log });
// The choice made by hand survives a restart (the station's settings); until then the environment picks.
let engine: EngineSettings = settings.get().engine ?? engineDefaults(env, mode);
// The real brain, with a switch to make it fail on purpose and watch the autopilot take over.
const realBrain = createConfiguredBrain({
  promptFile: path.join(ROOT, "prompts/round.md"),
  schemaFile: path.join(ROOT, "schema/brain.schema.json"),
  mode,
  config: () => ({ engine: engine.engine, billing: engine.billing, model: engine.roundModel, effort: engine.roundEffort, thinking: engine.thinking }),
});
let brainDown = false;
const brain: Brain = async (input) => (brainDown ? { ok: false, error: "simulated failure", usageLimit: false, durationMs: 0 } : realBrain(input));

await storage.importStatsDir(path.join(dataDir, "stats"));
const usage = new UsageLog({ store: storage.dailyStore() });
await usage.preload();
// The library of recorded tracks (#485, #596): rows in the records' database, files in FM_DATA_DIR/library named by
// their sha256, brought from the storage's `library` container (FM_STORAGE_ACCOUNT) by the sync and checked before they
// play. A storage configuration that fails leaves the radio on what is on its disk.
const blobs = await blobStoreFromEnv(env).catch((err) => (console.log(JSON.stringify({ storage: "refused", reason: (err as Error).message })), null));
const library = await openLibrary({ dir: path.join(dataDir, "library"), db: storage.db, station: storage.station, blobs });
useSecurityLog(storage.security); // recordSecurityEvent() from any module lands in the database
const chat = new SimulatedChat();
// The composer: Claude writes a track sheet per track (prompts/track.md) with the creative controls of the
// Música tab; the procedural generator when Claude is off or fails.
// Starts from the music saved in Administración and re-bases when it changes; the Música tab overrides it for the session.
let musicSettings: MusicSettings = musicFromSettings(settings.get().music);
let savedMusic = settings.get().music;
settings.on("change", (next) => {
  musicSettings = rebaseMusic(musicSettings, savedMusic, next.music);
  savedMusic = next.music;
});
const composer = claudeComposer(ROOT, () => musicSettings, () => engine, mode, (genre, vibe, style) => storage.ratedSheets(genre, vibe, style), {}, (q) => storage.repertoire(q)); // learns from the Sala de escucha's ratings, and replays its best (#333)
const COMPOSITIONS = 10;
type CompositionLine = Omit<Composition, "sheet"> & { number: number; at: number; title: string; genre: string; vibe: string; summary: unknown; started?: boolean; startedAt?: number; note?: string };
const compositions: CompositionLine[] = [];
// The scene's socket opens only to the scene's and the dev center's own pages (F-07).
const ownOrigins = (...ports: number[]) => ports.flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]);
// The public feed to a local site (#444, `npm run dev:site`): on only with FM_SITE_INGEST_URL, its token from
// FM_PUBLIC_FEED_TOKEN or the dev site's file; http: allowed, a bad value stops the start, as production's does.
let publicFeed;
try {
  publicFeed = devFeedConfig(env, path.join(ROOT, "data", "dev", "site", "feed-token")) ?? undefined;
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
console.log(publicFeed ? "public feed: on" : "public feed: off (FM_SITE_INGEST_URL or the feed's token missing)");
const controller = await startController({ publicFeed, chat, sink: chat, brain, wsPort, sceneOrigins: ownOrigins(scenePort, simPort), settings, usage, storage, backupDir: path.join(dataDir, "backups"), mode, composer, musicSettings: () => musicSettings, engine: () => engine, library });
const crowd = new CrowdEmulator((author, text) => chat.post(author, text));
// A simulated weather from "Hora y clima" (a preset or the fields), or null for the real one.
let weatherOverride: Record<string, unknown> | null = null;

// `composing`: what the composer is writing right now (the Música tab shows it busy until the scene confirms).
let composing: { music: unknown; claude: boolean; at: number } | null = null;
// The cost benchmark ("Medir costos" in Laboratorio): one run at a time, its last result kept.
let bench: { running: boolean; result: unknown; error: string | null } = { running: false, result: null, error: null };
const devState = () => ({ brainDown, weatherOverride, crowd: crowd.stats(), music: musicSettings, compositions, composing, engine, apiKey: Boolean(env.ANTHROPIC_API_KEY), bench });

// Development: no Access, but the same headers, limits, CSRF checks and audit ("dev-local") as production.
// The E2E suite drives the dev center far faster than a person: FM_SIM_RATE_PER_MINUTE raises its rate limit (development only).
const perMinute = Number(process.env.FM_SIM_RATE_PER_MINUTE);
const guard = createAdminGuard({ mode, storage, frameOrigins: [`http://127.0.0.1:${scenePort}`, `http://localhost:${scenePort}`], ...(perMinute > 0 && { rateLimit: { perMinute, changesPerMinute: perMinute } }) });

const control = startControlServer({
  // The Cuenta page changes the billing through the same engine settings as Laboratorio.
  engine: { get: () => engine, set: (next) => (engine = next) },
  mode,
  host: HOST,
  port: simPort,
  scenePort,
  wsPort,
  controller,
  usage,
  storage,
  library,
  guard,
  chat,
  chatInfo: { source: "simulated", connected: true },
  extraConfig: () => ({ dev: { actions: dev.ESTELITA_ACTIONS, whims: dev.ESTELITA_WHIMS, kinds: dev.LIFE_KINDS, routines: ["chase", "wrestle", "tug", "ball", "rest"], plans: dev.matrix(), speedMax: dev.SPEED_MAX }, weatherDescriptions: WEATHER_DESCRIPTIONS, weatherPresets: weatherModel.PRESETS, musicRanges: MUSIC_RANGES }),
  extraState: devState,
  async routes(route, req, { json, readBody, push }) {
    switch (route) {
      case "POST /api/messages": {
        const body = await readBody();
        const author = typeof body.author === "string" ? body.author.trim().slice(0, 60) : "";
        const text = typeof body.text === "string" ? body.text.slice(0, 500) : "";
        // An optional emulated channel, to try a viewer who changes their name or two who share one.
        const channel = typeof body.channel === "string" ? body.channel.trim().slice(0, 64) : "";
        if (!author || !text.trim()) {
          json(400, { error: "author and text are required" });
          return true;
        }
        json(200, chat.post(author.startsWith("@") ? author : `@${author}`, text, channel || undefined));
        return true;
      }

      case "POST /api/block-now":
        controller.endBlockNow();
        json(200, { ok: true });
        return true;

      case "POST /api/brain-down": {
        const body = await readBody();
        brainDown = body.down === true;
        push("state", control.state());
        json(200, control.state());
        return true;
      }

      case "POST /api/weather": {
        const body = await readBody();
        // { real: true }, { preset: "tormenta" }, or a full reading (temperature, description, cloud,
        // precipitation, wind, visibility, sunrise, sunset, moon), validated like the controller's readings.
        const preset = typeof body.preset === "string" ? (weatherModel.PRESETS as Record<string, Record<string, unknown>>)[body.preset] : undefined;
        if (body.real === true) weatherOverride = null;
        else {
          const candidate = preset ? { ...preset } : body;
          const valid = WEATHER_DESCRIPTIONS.includes(candidate.description) ? weatherModel.validate({ ...candidate, type: "weather" }) : null;
          if (!valid) {
            json(400, { error: "a known preset, or temperature (-30..50) with a known description and valid fields, or real: true" });
            return true;
          }
          const { type: _type, ...reading } = valid;
          weatherOverride = reading;
        }
        controller.setWeather(weatherOverride);
        push("state", control.state());
        json(200, control.state());
        return true;
      }

      case "POST /api/dev": {
        const command = dev.validate({ ...(await readBody()), type: "dev" });
        if (!command) {
          json(400, { error: "invalid dev command" });
          return true;
        }
        // The music "a mano" goes through the controller: it composes for it and forwards it to the scene.
        if (command.command === "music") {
          try {
            controller.setManualMusic(command);
          } catch (err) {
            // A style the genre does not have (#461): nothing changes.
            json(400, { error: (err as Error).message });
            return true;
          }
        }
        // The rounds use the same simulated hour as the scene, so the bot never contradicts the screen: the
        // controller sets its own clock and sends it to the scene, and holds it for a scene that reconnects.
        else if (command.command === "clock") controller.setClock(command as unknown as { hour: number | null; speed: number });
        else controller.sendToScene(command);
        json(200, { ok: true });
        return true;
      }

      case "POST /api/music": {
        // The creative controls; "compose": true writes a new track now.
        const { compose, ...change } = await readBody();
        const checked = validateMusicSettings(change, musicSettings);
        if (!checked.ok) {
          json(400, { error: checked.errors.join("; ") });
          return true;
        }
        musicSettings = checked.settings;
        if (compose === true) controller.composeNow();
        push("state", control.state());
        json(200, control.state());
        return true;
      }

      case "POST /api/engine": {
        // How Claude is reached: engine, billing, models, effort, thinking. Applies on the next call.
        const checked = validateEngineSettings(await readBody(), engine, mode);
        if (!checked.ok) {
          json(400, { error: checked.errors.join("; ") });
          return true;
        }
        engine = checked.settings;
        settings.update({ engine });
        push("state", control.state());
        json(200, control.state());
        return true;
      }

      case "POST /api/bench": {
        // Measure costs with real calls: compositions and rounds per engine, with a spend cap.
        if (bench.running) {
          json(409, { error: "a benchmark is already running" });
          return true;
        }
        const body = await readBody();
        const options: BenchOptions = {
          root: ROOT,
          mode,
          engines: Array.isArray(body.engines) ? body.engines : ["claude-code", "api"],
          tracks: Number(body.tracks) || 3,
          roundsPerPreset: Number(body.rounds) || 2,
          maxUsd: Number(body.maxUsd) || 1,
          passMinutes: settings.get().blocks.passMinutes,
          blockMinutes: settings.get().blocks.blockMinutes,
          engineSettings: engine,
          outDir: path.join(dataDir, "bench"),
        };
        bench = { running: true, result: null, error: null };
        push("state", control.state());
        runBench(options)
          .then((result) => (bench = { running: false, result: result.summary, error: null }))
          .catch((err) => (bench = { running: false, result: null, error: String(err?.message || err) }))
          .finally(() => push("state", control.state()));
        json(202, { started: true });
        return true;
      }

      case "POST /api/visit": {
        // A visit to Estelita by hand: the same line as the chat's, one at a time on the beach.
        const body = await readBody();
        const visit = controller.addVisit(body.kind, typeof body.name === "string" ? body.name : "");
        if (!visit) {
          json(400, { error: "kind (greet, play, treat, pet) and a name with letters" });
          return true;
        }
        json(200, { visit, line: controller.visits() });
        return true;
      }

      case "POST /api/crowd/start": {
        const body = await readBody();
        const stats = crowd.start(body.config);
        push("crowd", stats);
        json(200, stats);
        return true;
      }

      case "POST /api/crowd/stop":
        crowd.stop();
        push("crowd", crowd.stats());
        json(200, crowd.stats());
        return true;

      case "POST /api/reset":
        // "Empezar transmisión nueva": everything back to a fresh stream; the settings are kept.
        crowd.clear();
        control.clearHistory();
        brainDown = false;
        weatherOverride = null;
        controller.reset();
        push("reset", { history: [], reports: [], activity: [], next: controller.nextAt(), ...control.state() });
        json(200, { ok: true });
        return true;
    }
    return false;
  },
});

controller.on("composing", (c: { music: unknown; claude: boolean; at: number }) => {
  composing = c;
  control.push("composing", c);
});
controller.on("composition", (c: Composition & { number: number; at: number }) => {
  const { sheet, ...rest } = c;
  composing = null;
  compositions.push({ ...rest, title: sheet.title, genre: sheet.genre, vibe: sheet.vibe, summary: { key: sheet.key, mode: sheet.mode, instruments: sheet.instruments, sections: sheet.sections.map((s) => `${s.name}${s.bars}`).join(" "), chords: (sheet.sections.find((s) => s.name === "A") || sheet.sections[0])?.chords.join(" ") } });
  if (compositions.length > COMPOSITIONS) compositions.shift();
  control.push("composition", compositions.at(-1));
});
// The scene says whether the track started or was dropped (it did not fit what plays).
controller.on("track_result", (r: { number: number | null; started: boolean; text: string; at: number }) => {
  const line = compositions.find((c) => c.number === r.number);
  if (line) Object.assign(line, { started: r.started, startedAt: r.at, note: r.text });
  control.push("track_result", r);
});

// Audience counters, once a second while it runs and once for any change since the last push (a run that started
// and ended between two pushes included).
let crowdPushedSeq: number | null = crowd.stats().seq;
setInterval(() => {
  const stats = crowd.stats();
  if (!crowdPushDue(stats, crowdPushedSeq)) return;
  control.push("crowd", stats);
  crowdPushedSeq = stats.seq;
}, 1000);

console.log(`control center (development) on http://${HOST}:${simPort} · scene :${scenePort} · ws :${wsPort} · data ${dataDir}`);

function shutdown() {
  crowd.stop();
  controller.close();
  control.close();
  scene.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
