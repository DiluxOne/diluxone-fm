// The music's health on air (#347): the kiosk scene (embedded "standalone", the stream's browser) reports its music
// every 5 s (`music_state`: the audio and the transport running, the music bus level, whether it plays, and the
// last recovery its own watchdog made, scene/director.js). Monitor, the preview and the lab are ignored, so a
// viewer's tab can neither hide nor fake a silence.
// Every recovery the page reports is recorded (security_events, `music_recovery`). When the kiosk stays silent for
// 90 s, or sends nothing for 60 s while a scene is connected, a `high` event is recorded and the browser is
// restarted: the controller writes a trigger file that a systemd path unit watches (infra/systemd/
// fm-browser-restart@.path), at most once every 15 minutes; that unit restarts the browser and then the stream. The
// controller itself never restarts or signals the stream.
// What actually goes on air (#359, controller/on-air-level.ts) comes in through onAir(): when the sink's monitor has
// been fully silent (no waves either) for 60 s while the page says it plays, the sound is lost between the page and
// PulseAudio, and the same browser restart is asked for, sharing the same 15-minute limit. When the page itself
// reports silent or stops reporting, the page's path above owns the case and this one never fires.
// Rebuild first (#428): when the air is silent while the page says it plays, or the page reports its audio context
// behind (its clock lags or stops: the audio thread cannot keep up), for REBUILD_AFTER_MS, the controller first asks
// the kiosk alone to rebuild its music on a new audio context (`music_rebuild`, recorded as a `high`
// `music_recovery` with stage "rebuild"), at most once every 2 minutes. The browser restart follows only if it is
// still so REBUILD_GRACE_MS after the rebuild was asked for (the kiosk did not answer, or the rebuild did not help);
// when no rebuild could be asked, the old 60 s rule stands. Without a rebuild channel (requestRebuild), the old rules.
// The on-air path climbs a ladder (#414): a browser restart that leaves the air silent is not repeated; the next
// restart (still one every 15 minutes) is `audio` (PulseAudio, the browser and the stream), then `stack` (the display,
// PulseAudio, the browser and the stream, never fm-scene, whose restart would restart this controller), which
// repeats. Each step has its own trigger file and root unit (infra/systemd/fm-<step>-restart@.*), per station (#599):
// the file is FM_RUN_DIR/<station>/<step>-restart and its unit restarts only that station's fm-*@<station> units.
// The page's own path stays the browser restart and never moves the ladder. The air audible again for 15 minutes
// without a break (a failed read is no break) starts the ladder over at `browser`.
// The kiosk also counts its late notes (#370, scene/music-timing.js: notes the audio clock had already passed when
// they were scheduled, in the last minute): the status keeps the count, and while it is above 0 one log line a
// minute says it (a count only).
import fs from "node:fs";
import type { MusicState, RecoveryStage } from "./scene-report.ts";
import type { SecurityInput } from "./security.ts";

export const SILENT_RESTART_MS = 90_000;
export const QUIET_RESTART_MS = 60_000;
export const BROWSER_RESTART_EVERY_MS = 15 * 60_000;
export const MUSIC_CHECK_MS = 5_000;
export const ON_AIR_SILENT_DB = -70; // below this the air is fully silent: the waves alone are well above it
export const ON_AIR_SILENT_RESTART_MS = 60_000;
// The sound back on air without a break for this long starts the restart ladder over (#414): a sound that comes back
// for a minute or two after a restart and goes again does not.
export const ON_AIR_RECOVERED_MS = 15 * 60_000;
export const LATE_LOG_EVERY_MS = 60_000;
export const REBUILD_AFTER_MS = 15_000; // in trouble this long: the rebuild (with the grace, the restart lands at 60 s)
export const REBUILD_GRACE_MS = 45_000;
export const REBUILD_EVERY_MS = 2 * 60_000;

export const RESTART_STEPS = ["browser", "audio", "stack"] as const;
export type RestartStep = (typeof RESTART_STEPS)[number];
export type MusicStage = RecoveryStage | RestartStep;
export type MusicHealthStatus = {
  state: "playing" | "silent" | "unknown";
  since: number | null; // when it started playing or went silent
  lastRecovery: { stage: MusicStage; at: number } | null;
  onAir: { db: number | null; at: number } | null; // the last read of the sink's monitor (null db: no measurement)
  onAirSilentSince: number | null; // since when every read was a full silence
  lastRestart: { at: number; source: "page" | "on_air"; step: RestartStep } | null;
  lateNotes: { perMinute: number; at: number } | null; // the kiosk's late notes in the last minute, since when it is that count
  // How the kiosk's audio keeps up (#428), from its last report: the render load at its Audio quality (null until
  // measured), its context's clock against real time (null until it has a second of samples) and whether it is
  // behind. Shown next to the Audio quality setting.
  render: { load: number | null; clockRatio: number | null; behind: boolean; at: number } | null;
};
export type MusicHealth = {
  report(report: MusicState): void;
  onAir(db: number | null): void;
  check(): void;
  status(): MusicHealthStatus;
};

export type MusicTimings = { rebuildGraceMs: number; ladderEveryMs: number; recoveredMs: number };

export function createMusicHealth(deps: {
  now: () => number;
  record: (event: SecurityInput) => void;
  requestRestart: (step: RestartStep) => void;
  requestRebuild?: () => void; // sends music_rebuild to the kiosk alone
  connected: () => boolean; // is any scene connected to the socket now
  log?: (line: string) => void;
  // Monitor > Reconexión y vigilancia (#597), read on every check; the constants above are the defaults.
  timings?: () => Partial<MusicTimings>;
}): MusicHealth {
  const timing = (): MusicTimings => {
    const given = deps.timings?.() || {};
    const ms = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback);
    return { rebuildGraceMs: ms(given.rebuildGraceMs, REBUILD_GRACE_MS), ladderEveryMs: ms(given.ladderEveryMs, BROWSER_RESTART_EVERY_MS), recoveredMs: ms(given.recoveredMs, ON_AIR_RECOVERED_MS) };
  };
  let state: MusicHealthStatus["state"] = "unknown";
  let since: number | null = null;
  let lastReportAt: number | null = null;
  let lastDb: number | null = null;
  let lastRecovery: MusicHealthStatus["lastRecovery"] = null;
  let seen: string | null = null; // the last page recovery recorded
  let lastRestart: MusicHealthStatus["lastRestart"] = null;
  let onAir: MusicHealthStatus["onAir"] = null;
  let airSilentSince: number | null = null;
  let rung = 0; // the on-air ladder's next step, an index into RESTART_STEPS
  let airAudibleSince: number | null = null; // since when every measured read was above the silence
  let lateNotes: MusicHealthStatus["lateNotes"] = null;
  let render: MusicHealthStatus["render"] = null;
  let lateLoggedAt: number | null = null;
  let behindSince: number | null = null; // since when every kiosk report said its context is behind
  let rebuildAt: number | null = null; // when the last rebuild was asked for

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
      if (r.behind === true) behindSince ??= now;
      else behindSince = null;
      render = { load: r.load ?? null, clockRatio: r.clockRatio ?? null, behind: r.behind === true, at: now };
      if (r.late === undefined) lateNotes = null;
      else if (!lateNotes || lateNotes.perMinute !== r.late) lateNotes = { perMinute: r.late, at: now };
      if (r.late !== undefined && r.late > 0 && (lateLoggedAt === null || now - lateLoggedAt >= LATE_LOG_EVERY_MS)) {
        lateLoggedAt = now;
        deps.log?.(`music late notes: ${r.late}/min`);
      }
      if (r.recovery) {
        const key = `${r.recovery.stage}@${r.recovery.at}`;
        // The page's report of a rebuild the controller asked for is the same rebuild, already recorded when asked
        // (the page rebuilds at most once every REBUILD_EVERY_MS, whoever asks, so one inside it is that one).
        const asked = r.recovery.stage === "rebuild" && rebuildAt !== null && now - rebuildAt < REBUILD_EVERY_MS;
        if (key !== seen) {
          seen = key;
          if (!asked) lastRecovery = { stage: r.recovery.stage, at: r.recovery.at };
          if (!asked) deps.record({ type: "music_recovery", severity: "info", details: { stage: r.recovery.stage, db: r.db, silentSeconds: silentSeconds(now) } });
        }
      }
    },
    onAir(db) {
      const now = deps.now();
      onAir = { db, at: now };
      // Only a measured silence counts; a failed read (null) breaks the streak, so it can never cause a restart.
      if (db !== null && db < ON_AIR_SILENT_DB) airSilentSince ??= now;
      else airSilentSince = null;
      if (db === null) return;
      if (db < ON_AIR_SILENT_DB) airAudibleSince = null;
      else airAudibleSince ??= now;
      if (airAudibleSince !== null && now - airAudibleSince >= timing().recoveredMs) rung = 0;
    },
    check() {
      if (lastReportAt === null) return; // no kiosk ever reported
      const now = deps.now();
      const silent = state === "silent" && since !== null && now - since >= SILENT_RESTART_MS;
      const quiet = deps.connected() && now - lastReportAt >= QUIET_RESTART_MS;
      // The page says it plays, and the air was fully silent (or its context behind) all along since `trouble`.
      const airSince = state === "playing" ? airSilentSince : null;
      const lagSince = state === "playing" ? behindSince : null;
      const trouble = airSince === null ? lagSince : lagSince === null ? airSince : Math.min(airSince, lagSince);
      let air = false;
      if (!silent && !quiet && trouble !== null) {
        const asked = rebuildAt !== null && rebuildAt >= trouble; // a rebuild asked for during this trouble
        if (!asked && deps.requestRebuild && now - trouble >= REBUILD_AFTER_MS && (rebuildAt === null || now - rebuildAt >= REBUILD_EVERY_MS)) {
          rebuildAt = now;
          lastRecovery = { stage: "rebuild", at: now };
          const source = airSince !== null && airSince === trouble ? "on_air" : "behind";
          deps.record({ type: "music_recovery", severity: "high", details: { stage: "rebuild", source, db: source === "on_air" ? (onAir?.db ?? null) : lastDb, silentSeconds: Math.round((now - trouble) / 1000) } });
          deps.log?.(JSON.stringify({ music: "rebuild_requested", source }));
          deps.requestRebuild();
          return;
        }
        air = asked ? now - rebuildAt! >= timing().rebuildGraceMs : now - trouble >= ON_AIR_SILENT_RESTART_MS;
      }
      if (!silent && !quiet && !air) return;
      if (lastRestart !== null && now - lastRestart.at < timing().ladderEveryMs) return;
      const step: RestartStep = air ? RESTART_STEPS[rung] : "browser";
      if (air) rung = Math.min(rung + 1, RESTART_STEPS.length - 1);
      lastRestart = { at: now, source: air ? "on_air" : "page", step };
      lastRecovery = { stage: step, at: now };
      if (air) deps.record({ type: "music_onair_restart", severity: "high", details: { step, db: onAir?.db ?? null, silentSeconds: Math.round((now - trouble!) / 1000), pageState: state, ...(lagSince !== null && { behind: true }) } });
      else deps.record({ type: "music_browser_restart", severity: "high", details: { stage: "browser", db: quiet && !silent ? null : lastDb, silentSeconds: silent ? silentSeconds(now) : Math.round((now - lastReportAt) / 1000) } });
      deps.requestRestart(step);
    },
    status() {
      return { state, since, lastRecovery, onAir, onAirSilentSince: airSilentSince, lastRestart, lateNotes, render };
    },
  };
}

// The trigger: only the time goes in (the root unit that restarts never reads it). A failed write is
// logged, never thrown: the radio goes on.
export function writeRestartTrigger(file: string, now: number, log: (line: string) => void = () => {}): void {
  try {
    fs.writeFileSync(file, `${new Date(now).toISOString()}\n`);
  } catch (err) {
    log(JSON.stringify({ musicRestartTrigger: "failed", error: String(err) }));
  }
}
