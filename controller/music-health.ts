// The music's health on air (#347): the kiosk scene (embedded "standalone", the stream's browser) reports its music
// every 5 s (`music_state`: the audio and the transport running, the music bus level, whether it plays, and the
// last recovery its own watchdog made, scene/director.js). Monitor, the preview and the lab are ignored, so a
// viewer's tab can neither hide nor fake a silence.
// Every recovery the page reports is recorded (security_events, `music_recovery`). When the kiosk stays silent for
// 90 s, or sends nothing for 60 s while a scene is connected, a `high` event is recorded and the browser is
// restarted: the controller writes a trigger file that a systemd path unit watches (infra/systemd/
// fm-browser-restart.path), at most once every 15 minutes; that unit restarts the browser and then the stream. The
// controller itself never restarts or signals the stream.
import fs from "node:fs";
import type { MusicState, RecoveryStage } from "./scene-report.ts";
import type { SecurityInput } from "./security.ts";

export const SILENT_RESTART_MS = 90_000;
export const QUIET_RESTART_MS = 60_000;
export const BROWSER_RESTART_EVERY_MS = 15 * 60_000;
export const MUSIC_CHECK_MS = 5_000;

export type MusicStage = RecoveryStage | "browser";
export type MusicHealthStatus = {
  state: "playing" | "silent" | "unknown";
  since: number | null; // when it started playing or went silent
  lastRecovery: { stage: MusicStage; at: number } | null;
};
export type MusicHealth = {
  report(report: MusicState): void;
  check(): void;
  status(): MusicHealthStatus;
};

export function createMusicHealth(deps: {
  now: () => number;
  record: (event: SecurityInput) => void;
  requestBrowserRestart: () => void;
  connected: () => boolean; // is any scene connected to the socket now
}): MusicHealth {
  let state: MusicHealthStatus["state"] = "unknown";
  let since: number | null = null;
  let lastReportAt: number | null = null;
  let lastDb: number | null = null;
  let lastRecovery: MusicHealthStatus["lastRecovery"] = null;
  let seen: string | null = null; // the last page recovery recorded
  let lastRestart: number | null = null;

  const silentSeconds = (now: number) => (state === "silent" && since !== null ? Math.round((now - since) / 1000) : 0);

  return {
    report(r) {
      if (r.scene.embed !== "standalone") return;
      const now = deps.now();
      lastReportAt = now;
      lastDb = r.db;
      const next = r.playing ? "playing" : "silent";
      if (next !== state) {
        state = next;
        since = now;
      }
      if (r.recovery) {
        const key = `${r.recovery.stage}@${r.recovery.at}`;
        if (key !== seen) {
          seen = key;
          lastRecovery = { stage: r.recovery.stage, at: r.recovery.at };
          deps.record({ type: "music_recovery", severity: "info", details: { stage: r.recovery.stage, db: r.db, silentSeconds: silentSeconds(now) } });
        }
      }
    },
    check() {
      if (lastReportAt === null) return; // no kiosk ever reported
      const now = deps.now();
      const silent = state === "silent" && since !== null && now - since >= SILENT_RESTART_MS;
      const quiet = deps.connected() && now - lastReportAt >= QUIET_RESTART_MS;
      if (!silent && !quiet) return;
      if (lastRestart !== null && now - lastRestart < BROWSER_RESTART_EVERY_MS) return;
      lastRestart = now;
      lastRecovery = { stage: "browser", at: now };
      deps.record({ type: "music_browser_restart", severity: "high", details: { stage: "browser", db: quiet && !silent ? null : lastDb, silentSeconds: silent ? silentSeconds(now) : Math.round((now - lastReportAt) / 1000) } });
      deps.requestBrowserRestart();
    },
    status() {
      return { state, since, lastRecovery };
    },
  };
}

// The trigger: only the time goes in (the root unit that restarts the browser never reads it). A failed write is
// logged, never thrown: the radio goes on.
export function writeRestartTrigger(file: string, now: number, log: (line: string) => void = () => {}): void {
  try {
    fs.writeFileSync(file, `${new Date(now).toISOString()}\n`);
  } catch (err) {
    log(JSON.stringify({ musicRestartTrigger: "failed", error: String(err) }));
  }
}
