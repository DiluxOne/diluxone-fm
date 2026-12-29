// The container's process table (#505): the same commands the station's systemd units run on a host
// (infra/systemd/fm-*@.service, #599), as the station mar-de-ajo's (or FM_STATION_ID's), in their order, and the same
// processes each on-air restart step restarts (fm-<step>-restart@.service). The commands are fixed here; only the
// environment moves them (the display, the data, run and port paths).
// tests/container-supervisor.test.mts checks the Xvfb, PulseAudio and Chromium arguments equal the units', so the
// two cannot drift: a flag changed in a unit is changed here too.
import fs from "node:fs";
import path from "node:path";
import type { RestartStep } from "../../controller/music-health.ts";
import { stationId } from "../../controller/paths.ts";

export type ProcessName = "xvfb" | "audio" | "scene" | "round" | "browser" | "stream";
export type Readiness = { socket: string } | { port: number };
export type ProcessSpec = {
  command: string;
  args: string[];
  env: Record<string, string>;
  ready?: Readiness; // what the next process waits for before it starts
  prepare?: () => void; // run before every start: a fresh folder, a stale lock removed
};
export type ProcessTable = Record<ProcessName, ProcessSpec>;

// The units' order (After=): the display, the sound server, the scene, the controller, the kiosk, the stream.
export const START_ORDER: readonly ProcessName[] = ["xvfb", "audio", "scene", "round", "browser", "stream"];

// What each step of the on-air ladder restarts, as fm-<step>-restart@.service's one `systemctl restart` line. A step
// never restarts the scene or the controller: the controller keeps the ladder in memory.
export const STEP_PROCESSES: Record<RestartStep, readonly ProcessName[]> = {
  browser: ["browser", "stream"],
  audio: ["audio", "browser", "stream"],
  stack: ["xvfb", "audio", "browser", "stream"],
};

export const APP_DIR = path.join(import.meta.dirname, "..", "..");
export const XVFB_ARGS = ["-screen", "0", "1280x720x24", "-nolisten", "tcp"];
export const PULSEAUDIO_ARGS = ["--daemonize=no", "--exit-idle-time=-1", "--disallow-exit", "--log-target=stderr", "-n", "--load=module-native-protocol-unix", "--load=module-null-sink sink_name=fm", "--disallow-module-loading"];
export const CHROMIUM_ARGS = ["--kiosk", "--start-fullscreen", "--window-size=1280,722", "--window-position=0,-1", "--force-device-scale-factor=1", "--disable-infobars", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check", "--hide-crash-restore-bubble", "--password-store=basic", "--disable-features=Translate,TranslateUI", "--lang=es-AR", "--accept-lang=es-AR,es"];

// The environment every process may see: no key, token or secret. The controller gets the host's whole
// environment (its API key, database and YouTube credentials, and the stream keys, which it binds a recreated
// broadcast to and checks before a Transmisión change), the stream adds the stream keys, and nothing else gets any
// of them.
const SAFE = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "NODE_ENV", "FM_MODE", "FM_DATA_DIR", "FM_RUN_DIR"];
// The station's sink, as mar-de-ajo's FM_PULSE_SINK on a host.
const SINK = "fm";

function pick(env: Record<string, string | undefined>, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) if (env[key] !== undefined) out[key] = env[key]!;
  return out;
}

// A folder made fresh: removed with what it holds, then created for this user alone.
function fresh(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

// The on-air frame stream.sh's ffmpeg writes (FM_ONAIR_FRAME), the one the image's health check reads.
export function onairFrameFile(runDir: string): string {
  return path.join(runDir, "onair", "frame.jpg");
}

export function processTable(env: Record<string, string | undefined>): ProcessTable {
  const display = env.DISPLAY || ":99";
  const runDir = env.FM_RUN_DIR || "/run/diluxone";
  // Refused unless a-z, 0-9 and -: it names the station's folder under FM_RUN_DIR.
  const station = stationId(env);
  const scenePort = Number(env.FM_SCENE_PORT || 8080);
  const wsPort = Number(env.FM_WS_PORT || 8081);
  const pulseDir = path.join(runDir, "pulse");
  const pulseServer = `unix:${pulseDir}/native`;
  const frame = onairFrameFile(runDir);
  const browserDir = path.join(runDir, "browser");
  const displayNumber = display.replace(/^:/, "").split(".")[0];
  // screen-size.sh and stream.sh read the station's FM_RUN_DIR/<station>/stream.json (#597, #599).
  const base = { ...pick(env, SAFE), DISPLAY: display, FM_RUN_DIR: runDir, FM_STATION_ID: station };
  const screenSize = path.join(APP_DIR, "infra/lib/screen-size.sh");
  return {
    xvfb: {
      // Through screen-size.sh, as fm-xvfb@: 1080p only when the station's stream.json asks for it.
      command: screenSize,
      args: ["/usr/bin/Xvfb", display, ...XVFB_ARGS],
      env: base,
      ready: { socket: `/tmp/.X11-unix/X${displayNumber}` },
      // A display killed hard leaves its lock behind, and the next Xvfb refuses to start on it.
      prepare: () => fs.rmSync(`/tmp/.X${displayNumber}-lock`, { force: true }),
    },
    audio: {
      command: "/usr/bin/pulseaudio",
      args: PULSEAUDIO_ARGS,
      env: { ...base, PULSE_RUNTIME_PATH: pulseDir },
      ready: { socket: path.join(pulseDir, "native") },
      prepare: () => fresh(pulseDir),
    },
    scene: {
      command: process.execPath,
      args: ["scripts/serve-scene.js"],
      env: { ...base, FM_SCENE_PORT: String(scenePort), ...pick(env, ["FM_SCENE_PUBLIC_WS"]) },
      ready: { port: scenePort },
    },
    round: {
      command: process.execPath,
      args: ["controller/control.ts"],
      env: { ...pick(env, Object.keys(env)), DISPLAY: display, FM_SPAWN_SCENE: "0", FM_RUN_DIR: runDir, PULSE_SERVER: pulseServer, FM_ONAIR_DEVICE: `${SINK}.monitor`, FM_ONAIR_FRAME: frame },
      ready: { port: wsPort },
    },
    browser: {
      command: screenSize,
      args: ["/opt/diluxone/bin/chromium", ...CHROMIUM_ARGS, `--user-data-dir=${browserDir}`, "--noerrdialogs", `http://127.0.0.1:${scenePort}`],
      env: { ...base, PULSE_SERVER: pulseServer, PULSE_SINK: SINK, LANGUAGE: "es_AR:es" },
      // A profile of its own on every start, like the unit's RuntimeDirectory: no old session or crash flag.
      prepare: () => fresh(browserDir),
    },
    stream: {
      command: path.join(APP_DIR, "infra/stream.sh"),
      args: [],
      env: { ...base, PULSE_SERVER: pulseServer, FM_PULSE_SINK: SINK, FM_ONAIR_FRAME: frame, ...pick(env, ["YT_STREAM_KEY", "YT_TEST_STREAM_KEY"]) },
      // A fresh folder for the frame on every start, like the unit's RuntimeDirectory: ffmpeg will not overwrite a
      // frame an earlier run left there.
      prepare: () => fresh(path.dirname(frame)),
    },
  };
}
