// End-to-end suite (npm run e2e): the whole radio on an emulated YouTube stream. See e2e/README.md.
import { defineConfig } from "@playwright/test";

const realBrain = process.env.FM_E2E_REAL_BRAIN === "1";

export default defineConfig({
  testDir: "e2e",
  // One stack at a time: the scene renders in a real Chromium and the rounds share the machine.
  workers: 1,
  fullyParallel: false,
  timeout: realBrain ? 300_000 : 90_000,
  expect: { timeout: realBrain ? 60_000 : 20_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    browserName: "chromium",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
