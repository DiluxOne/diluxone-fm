// npm run control: the control center in production mode, as it will run on the VM. Only the key controls:
// status, Claude on/off and its schedule, round settings, what goes on screen, moderation and the daily usage
// summary. No emulation and no scene commands. The chat source is YouTube's (a placeholder until iteration 3).
// It listens on 127.0.0.1 only; on the VM it will be reached through Cloudflare Tunnel + Access.
import { spawn } from "node:child_process";
import path from "node:path";
import { createBrain } from "./brain.ts";
import { PendingYouTubeChat } from "./chat.ts";
import { startControlServer } from "./control-server.ts";
import { claudeComposer } from "./composer.ts";
import { startController } from "./controller.ts";
import { requireMode } from "./mode.ts";
import { MUSIC_DEFAULTS } from "./music-settings.ts";
import { SettingsStore } from "./settings.ts";
import { UsageLog } from "./usage.ts";

// Production, always: an environment that says development is a mistake and stops it cold.
let mode;
try {
  mode = requireMode("production", process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const HOST = "127.0.0.1";
const ROOT = path.join(import.meta.dirname, "..");
const env = process.env;
const scenePort = Number(env.FM_SCENE_PORT || 8080);
const wsPort = Number(env.FM_WS_PORT || 8081);
const controlPort = Number(env.FM_CONTROL_PORT || 8083);
// On the VM: FM_DATA_DIR=/var/lib/diluxone, and the scene runs as its own service (FM_SPAWN_SCENE=0).
const dataDir = env.FM_DATA_DIR || path.join(ROOT, "data");

const scene =
  env.FM_SPAWN_SCENE === "0"
    ? null
    : spawn(process.execPath, [path.join(ROOT, "scripts/serve-scene.js")], { env: { ...env, FM_SCENE_PORT: String(scenePort) }, stdio: "inherit" });

const brain = createBrain({ promptFile: path.join(ROOT, "prompts/round.md"), schemaFile: path.join(ROOT, "schema/round.schema.json") });
const settings = new SettingsStore({ file: path.join(dataDir, "settings.json"), log: console.log });
const usage = new UsageLog({ dir: path.join(dataDir, "stats") });
const chat = new PendingYouTubeChat();
const rounds = settings.get().rounds;
// Claude composes each track with the default creative controls (the dev center's Música tab tunes them).
const musicSettings = () => MUSIC_DEFAULTS;
const composer = claudeComposer(ROOT, musicSettings);
const controller = await startController({ chat, sink: chat, brain, wsPort, roundSeconds: rounds.roundSeconds, maxPerHour: rounds.maxPerHour, settings, usage, mode, composer, musicSettings });

const control = startControlServer({
  mode,
  host: HOST,
  port: controlPort,
  scenePort,
  wsPort,
  controller,
  usage,
  chat,
  // Where Cloudflare Access's JWT (Cf-Access-Jwt-Assertion) will be checked before anything else.
  authorize: () => true,
});

console.log(`control center (production) on http://${HOST}:${controlPort} · scene :${scenePort} · ws :${wsPort} · data ${dataDir}`);

function shutdown() {
  controller.close();
  control.close();
  scene?.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
