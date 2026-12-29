// The one place that reads where the radio keeps its files (#504), as mode.ts is for FM_MODE.
// FM_DATA_DIR is the data volume: everything the radio must keep across hosts (settings.json, stats/,
// library/, youtube-chat.json, backups/, bench/, eval/) is joined from it, and nothing else; a station other than
// mar-de-ajo keeps its own under FM_DATA_DIR/stations/<id>/, the library staying shared (#599). FM_RUN_DIR holds the
// files of the running machine (each station's trigger files and stream.json in FM_RUN_DIR/<station>/), never on the
// data volume. Secrets are on neither:
// they come from the environment.
import path from "node:path";
import { RESTART_STEPS, writeRestartTrigger, type RestartStep } from "./music-health.ts";

// The data volume, or the entry point's own development default (data/ for npm run control, data/dev/ otherwise).
export function dataDir(env: Record<string, string | undefined>, fallback: string): string {
  return env.FM_DATA_DIR || fallback;
}

// Whether the data folder was set by the environment (an explicit folder is never created, only checked).
export function dataDirIsExplicit(env: Record<string, string | undefined>): boolean {
  return Boolean(env.FM_DATA_DIR);
}

// The machine's runtime folder: /run/diluxone by default (a tmpfiles.d entry on the VM and the home target).
export const DEFAULT_RUN_DIR = "/run/diluxone";
export function runDir(env: Record<string, string | undefined>): string {
  return env.FM_RUN_DIR || DEFAULT_RUN_DIR;
}

// The station this process runs (#599): FM_STATION_ID, mar-de-ajo by default, the id the station's units and files are
// named by. An id with anything but a-z, 0-9 and - (a slash, a dot) is refused: it could name another station's files.
export const DEFAULT_STATION = "mar-de-ajo";
export const STATION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
export function stationId(env: Record<string, string | undefined>): string {
  const id = env.FM_STATION_ID || DEFAULT_STATION;
  if (!STATION_ID.test(id)) throw new RangeError(`FM_STATION_ID: "${id.slice(0, 40)}" is not a station id (a-z, 0-9 and -, 32 at most)`);
  return id;
}

// The station's runtime folder (#599): FM_RUN_DIR/<station>/, a tmpfiles.d entry provision.sh writes per station. Its
// trigger files and stream.json live there, so two stations never share one.
export function stationRunDir(env: Record<string, string | undefined>): string {
  return path.join(runDir(env), stationId(env));
}

// The station's data folder (#599): the data volume itself for mar-de-ajo (its files stay where they were), and
// FM_DATA_DIR/stations/<id>/ for any other. Only the library is shared (libraryDir).
export function stationDataDir(env: Record<string, string | undefined>, fallback: string): string {
  const id = stationId(env);
  const dir = dataDir(env, fallback);
  return id === DEFAULT_STATION ? dir : path.join(dir, "stations", id);
}

// The library's files (#485, #599): FM_DATA_DIR/library/, one folder for every station on the machine.
export function libraryDir(env: Record<string, string | undefined>, fallback: string): string {
  return path.join(dataDir(env, fallback), "library");
}

// The controller's health for the container (#505): FM_RUN_DIR/<station>/health.json, only where FM_RUN_DIR is set
// (the image, a station's env file), in the station's folder so two stations on one host (#599) never share it; a
// local run without it has no /run/diluxone to write to, and writes none.
export function runHealthFile(env: Record<string, string | undefined>): string | null {
  return env.FM_RUN_DIR ? path.join(stationRunDir(env), "health.json") : null;
}

// infra/deploy.sh's status for Inicio (#584): FM_RUN_DIR/deploy-status.json, written by root, only read here.
export function deployStatusFile(env: Record<string, string | undefined>): string {
  return path.join(runDir(env), "deploy-status.json");
}

// What fm-stream sends (#597): FM_RUN_DIR/<station>/stream.json (#599), written by the controller
// (controller/stream-config.ts) and read by infra/stream.sh and infra/lib/screen-size.sh at their start.
export function streamConfigFile(env: Record<string, string | undefined>): string {
  return path.join(stationRunDir(env), "stream.json");
}

// The on-air watchdog's trigger files (#414): FM_RUN_DIR/<station>/<step>-restart (#599), each watched only by its
// station's fm-<step>-restart@<station>.path, whose oneshot restarts only that station's units.
export function restartFiles(env: Record<string, string | undefined>): Record<RestartStep, string> {
  const dir = stationRunDir(env);
  return Object.fromEntries(RESTART_STEPS.map((step) => [step, path.join(dir, `${step}-restart`)])) as Record<RestartStep, string>;
}

// YouTube's broadcast recovery (#412) reconnects the stream through the browser step's trigger file.
export function streamRestarter(env: Record<string, string | undefined>, log: (line: string) => void = () => {}): () => void {
  const file = restartFiles(env).browser;
  return () => writeRestartTrigger(file, Date.now(), log);
}
