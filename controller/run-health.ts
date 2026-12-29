// The controller's health for the container (#505): FM_RUN_DIR/<station>/health.json, written atomically every 10 s, read by
// infra/container/healthcheck.ts (the image's HEALTHCHECK) and the CI smoke test. No route: a route would have to
// skip the admin guard. It carries states only: when it was written, whether a scene is connected and the kiosk's
// music state, never chat text, authors or anything from YouTube.
import fs from "node:fs";
import path from "node:path";

export type RunHealth = { at: number; sceneConnected: boolean; music: { state: string } };
export type RunHealthSource = { sceneClients(): number; musicHealth(): { state: string } };

export const RUN_HEALTH_MS = 10_000;

export function runHealth(source: RunHealthSource, now: number): RunHealth {
  return { at: now, sceneConnected: source.sceneClients() > 0, music: { state: source.musicHealth().state } };
}

// Written to a temporary file in the same folder and renamed over the old one, so a reader never sees half a file.
export function writeRunHealth(file: string, health: RunHealth, log: (line: string) => void = () => {}): boolean {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(health)}\n`);
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    log(JSON.stringify({ runHealth: "not written", reason: (err as NodeJS.ErrnoException).code || "error" }));
    fs.rmSync(tmp, { force: true });
    return false;
  }
}

// Writes it now and every `everyMs` until stopped; the timer never keeps the process alive.
export function startRunHealth(o: { file: string; source: RunHealthSource; everyMs?: number; now?: () => number; log?: (line: string) => void }): { stop(): void } {
  const now = o.now || Date.now;
  const write = () => writeRunHealth(o.file, runHealth(o.source, now()), o.log);
  write();
  const timer = setInterval(write, o.everyMs ?? RUN_HEALTH_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
