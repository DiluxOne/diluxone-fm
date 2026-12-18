// The one place that reads where the radio keeps its files (#504), as mode.ts is for FM_MODE.
// FM_DATA_DIR is the data volume: everything the radio must keep across hosts (settings.json, diluxone.db, stats/,
// library/, youtube-chat.json, backups/, bench/, eval/) is joined from it, and nothing else. FM_RUN_DIR holds the
// files of the running machine (the watchdog's trigger files), never on the data volume. Secrets are on neither:
// they come from the environment.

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
