// The one place that reads where the radio keeps its files (#504), as mode.ts is for FM_MODE.
// FM_DATA_DIR is the data volume: everything the radio must keep across hosts (settings.json, stats/,
// library/, youtube-chat.json, backups/, bench/, eval/) is joined from it, and nothing else. FM_RUN_DIR holds the
// files of the running machine (the watchdog's trigger files), never on the data volume. Secrets are on neither:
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

// infra/deploy.sh's status for Inicio (#584): FM_RUN_DIR/deploy-status.json, written by root, only read here.
export function deployStatusFile(env: Record<string, string | undefined>): string {
  return path.join(runDir(env), "deploy-status.json");
}

// What fm-stream sends (#597): FM_RUN_DIR/stream.json, written by the controller (controller/stream-config.ts) and
// read by infra/stream.sh and infra/lib/screen-size.sh at their start.
export function streamConfigFile(env: Record<string, string | undefined>): string {
  return path.join(runDir(env), "stream.json");
}

// The on-air watchdog's trigger files (#414): FM_RUN_DIR/<step>-restart, each watched by fm-<step>-restart.path.
export function restartFiles(env: Record<string, string | undefined>): Record<RestartStep, string> {
  const dir = runDir(env);
  return Object.fromEntries(RESTART_STEPS.map((step) => [step, path.join(dir, `${step}-restart`)])) as Record<RestartStep, string>;
}

// YouTube's broadcast recovery (#412) reconnects the stream through the browser step's trigger file.
export function streamRestarter(env: Record<string, string | undefined>, log: (line: string) => void = () => {}): () => void {
  const file = restartFiles(env).browser;
  return () => writeRestartTrigger(file, Date.now(), log);
}
