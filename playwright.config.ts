// End-to-end suite (npm run e2e): the whole radio on an emulated YouTube stream. See e2e/README.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const realBrain = process.env.FM_E2E_REAL_BRAIN === "1";
// The music engine's spec alone: e2e/lab-time-music.spec.ts ends the same way and stays in the suite.
const MUSIC_SPEC = /(^|[\\/])music\.spec\.ts$/;

// How many spec files run at once: FM_E2E_WORKERS when it is a positive whole number, else three quarters of the
// cores, at least 2 and at most 4 (3 on CI's 4-vCPU runner).
export function e2eWorkers(env: Record<string, string | undefined>, cores: number): number {
  const asked = Number(env.FM_E2E_WORKERS);
  if (Number.isInteger(asked) && asked > 0) return asked;
  return Math.min(4, Math.max(2, Math.floor((cores * 3) / 4)));
}

// Where Playwright writes its own output (traces, screenshots): test-results/ at the root, which CI uploads, unless
// the root cannot be written, as under the Test first check, whose user may write only build/
// (DiluxOne/.github scripts/repro-run.sh): then build/test-results, so the spec runs instead of breaking with EACCES.
export function e2eOutputDir(rootWritable: () => boolean): string {
  let writable = false;
  try {
    writable = rootWritable();
  } catch {
    writable = false;
  }
  return writable ? "test-results" : path.join("build", "test-results");
}

function rootWritable(): boolean {
  fs.accessSync(".", fs.constants.W_OK);
  return true;
}

export default defineConfig({
  testDir: "e2e",
  // Whole spec files run on different workers, each file booting its own stack (e2e/stack.ts: its own ports, data
  // directory and fake brain); the tests inside a file stay serial on that one stack.
  workers: e2eWorkers(process.env, os.availableParallelism()),
  fullyParallel: false,
  timeout: realBrain ? 300_000 : 90_000,
  expect: { timeout: realBrain ? 60_000 : 20_000 },
  retries: process.env.CI ? 1 : 0,
  // FM_JUNIT_DIR (scripts/run-selected.mjs) adds a JUnit report there: scripts/nightly-issue.mjs reads it (#568).
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    ["./e2e/helpers/others-running.ts"],
    ...(process.env.FM_JUNIT_DIR ? [["junit", { outputFile: path.join(process.env.FM_JUNIT_DIR, "e2e.xml") }] as ["junit", { outputFile: string }]] : []),
  ],
  outputDir: e2eOutputDir(rootWritable),
  use: {
    browserName: "chromium",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  // The music engine's spec (#462) measures silences on the browser's audio thread, which other workers' stacks starve,
  // so it is the last project: Playwright hands out spec files in this order, and it waits for the ones still
  // running to end before it starts its stack (e2e/helpers/others-running.ts). It never depends on "suite": with --shard (ci.yml's 3
  // parts, #644) a project another one depends on runs whole in one part and not at all in the rest.
  projects: [
    { name: "suite", testIgnore: MUSIC_SPEC },
    { name: "music", testMatch: MUSIC_SPEC },
  ],
});
