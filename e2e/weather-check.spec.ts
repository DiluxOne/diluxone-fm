// The readings Open-Meteo's default got wrong, through the controller's check and into the scene in the browser:
//   - 2026-12-25 at 20:15 (#634): it said storm (and, in a second case, showers) over a dry, overcast beach. With 5 of 6
//     forecast models dry and a recent satellite file with no flash, the scene draws no rain and no lightning, its
//     weather line says "nublado" and Estelita has no rain shelter.
//   - 2026-12-29 at 17:40 (#660): it said storm under a full sun, with the lightning satellite down. The measured sun
//     makes it "despejado", with no rain, no storm and no shelter.
// Read from the scene's own state (FM.weather, FM.debug, #weather-line), never pixels. Each day has a stack of its own:
// the satellite's answer is kept 5 minutes, so one day's would be the other's.
import type { Browser } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

// A reading every second from the fake, so a scenario reaches the scene at once.
const everySecond = () => ({ FM_WEATHER_EVERY_MS: "1000" });

async function openScene(browser: Browser) {
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
}

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

type Seen = { line: string; rain: number; drizzle: boolean; snow: number; storm: boolean; description: string | null; sheltering: boolean };
const seen = () =>
  scene.evaluate((): Seen => {
    const FM = (window as any).FM;
    const w = FM.weather.current();
    return {
      line: document.getElementById("weather-line")!.textContent || "",
      rain: w.precipitation,
      drizzle: w.drizzle,
      snow: w.snow,
      storm: w.storm,
      description: w.description,
      sheltering: FM.debug.state().sheltering,
    };
  });

test.describe("2026-12-25 at 20:15", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", {}, undefined, everySecond);
    await openScene(browser);
  });
  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  for (const [scenario, label] of [["2026-12-25-storm", "storm (code 95)"], ["2026-12-25-showers", "showers (code 80)"]] as const) {
    test(`C7: the recorded 2026-12-25 ${label} reaches the scene with no rain, no lightning, nublado and no shelter`, async () => {
      // From the fake's default afternoon first, so the line below is this scenario's reading.
      // The fake's default is 17 °C, under the beach groups' 18 °C (#577).
      await stack.youtube.weather("default");
      await expect(scene.locator("#weather-line")).toHaveText("17 °C · parcialmente nublado · Clima: Open-Meteo.com", { timeout: 20_000 });
      const before = (await stack.youtube.stats()).weather;
      expect((await stack.youtube.weather(scenario)).status).toBe(200);
      // The recorded reading (22 °C) on the weather line, checked: overcast, not a storm or rain.
      await expect(scene.locator("#weather-line")).toHaveText("22 °C · nublado · Clima: Open-Meteo.com", { timeout: 20_000 });
      // The scene settles toward its target: give it a few seconds, then read what it draws.
      await expect.poll(async () => (await seen()).rain, { timeout: 15_000 }).toBeLessThanOrEqual(0.03);
      const now = await seen();
      expect(now.description).toBe("nublado");
      expect(now.storm, "no lightning").toBe(false);
      expect(now.drizzle, "no drizzle").toBe(false);
      expect(now.snow).toBe(0);
      expect(now.sheltering, "Estelita has no rain shelter").toBe(false);
      const after = (await stack.youtube.stats()).weather;
      expect(after.models, "the forecast models were asked").toBeGreaterThan(before.models);
      // With the fake's empty series there is no measurement, so the line above is still the forecast's sky (#659).
      expect(after.radiation, "the measured sun was asked").toBeGreaterThan(before.radiation);
      // The satellite is asked only while Open-Meteo says storm.
      if (scenario === "2026-12-25-storm") expect(after.glmListings, "the satellite was asked").toBeGreaterThan(before.glmListings);
      // Held for a few readings more: it stays dry.
      await scene.waitForTimeout(3000);
      const later = await seen();
      expect(later.storm).toBe(false);
      expect(later.rain).toBeLessThanOrEqual(0.03);
      expect(later.sheltering).toBe(false);
      await expect(scene.locator("#weather-line")).toHaveText("22 °C · nublado · Clima: Open-Meteo.com");
    });
  }
});

test.describe("2026-12-29 at 17:40", () => {
  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", {}, undefined, everySecond);
    await openScene(browser);
  });
  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test("C8: the storm of 2026-12-29 under a full sun, with the satellite down, reaches the scene as despejado, dry and with no shelter", async ({}, testInfo) => {
    const LINE = "28 °C · despejado · Clima: Open-Meteo.com";
    // Only for the screenshot: the afternoon it was, whatever the hour of the run. The check keeps the real clock.
    await stack.post("/api/dev", { command: "clock", hour: 17 + 40 / 60, speed: 1 });
    await expect(scene.locator("#weather-line")).toHaveText("17 °C · parcialmente nublado · Clima: Open-Meteo.com", { timeout: 20_000 });
    const before = (await stack.youtube.stats()).weather;
    expect((await stack.youtube.weather("2026-12-29-storm")).status).toBe(200);
    await expect(scene.locator("#weather-line")).toHaveText(LINE, { timeout: 20_000 });
    await expect(scene.locator("#weather-line")).toBeVisible();
    // The scene settles toward its target, then holds it for a few readings more, the ones that reuse the failed ask
    // included.
    await expect.poll(async () => (await seen()).rain, { timeout: 15_000 }).toBeLessThanOrEqual(0.03);
    // What the controller logged of each reading whose default was a storm.
    const checks = () => stack.logs.filter((l) => l.includes('"weather_check"') && l.includes('"default":"tormenta"'));
    await expect.poll(() => checks().filter((l) => l.includes('"satellite":"cached"')).length, { timeout: 15_000 }).toBeGreaterThan(2);
    const now = await seen();
    expect(now.line).toBe(LINE);
    expect(now.description).toBe("despejado");
    expect(now.rain, "no rain").toBeLessThanOrEqual(0.03);
    expect(now.drizzle, "no drizzle").toBe(false);
    expect(now.snow, "no snow").toBe(0);
    expect(now.storm, "no storm").toBe(false);
    expect(now.sheltering, "Estelita has no rain shelter").toBe(false);
    const after = (await stack.youtube.stats()).weather;
    expect(after.glmListings, "the satellite was asked").toBeGreaterThan(before.glmListings);
    expect(after.radiation, "the measured sun was asked").toBeGreaterThan(before.radiation);
    expect(checks()[0]).toContain('"satellite":"asked"');
    for (const line of checks()) {
      expect(line, "the satellite confirmed nothing").toContain('"storm":"unchecked"');
      expect(line, "the sky is the measured sun's").toContain('"sky":"sun"');
    }
    await testInfo.attach("weather-2026-12-29.png", { body: await scene.screenshot(), contentType: "image/png" });
  });
});
