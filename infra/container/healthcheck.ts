// The image's HEALTHCHECK (#505): healthy while the station's health.json (controller/run-health.ts, at
// controller/paths.ts' runHealthFile) and the on-air frame (infra/stream.sh, at processes.ts' onairFrameFile) are
// both younger than 30 s. It reads files only: no route, no guard to skip.
import fs from "node:fs";
import { DEFAULT_RUN_DIR, runDir, runHealthFile } from "../../controller/paths.ts";
import { onairFrameFile } from "./processes.ts";

export const FRESH_MS = 30_000;

function age(file: string, now: number): number | null {
  try {
    return now - fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

// null when healthy, else the reason (paths and ages only).
export function healthProblem(env: Record<string, string | undefined>, now = Date.now()): string | null {
  const run = { ...env, FM_RUN_DIR: runDir(env) };
  const healthFile = runHealthFile(run)!;
  let at: number;
  try {
    at = Number(JSON.parse(fs.readFileSync(healthFile, "utf8")).at);
  } catch {
    return "health.json missing or unreadable";
  }
  if (!Number.isFinite(at) || now - at > FRESH_MS) return "health.json older than 30 s";
  const frame = age(onairFrameFile(run.FM_RUN_DIR), now);
  if (frame === null) return "no on-air frame";
  if (frame > FRESH_MS) return "on-air frame older than 30 s";
  return null;
}

if (import.meta.main) {
  const problem = healthProblem({ ...process.env, FM_RUN_DIR: process.env.FM_RUN_DIR || DEFAULT_RUN_DIR });
  if (problem) console.error(`unhealthy: ${problem}`);
  process.exit(problem ? 1 : 0);
}
