// The reading of 2026-12-25 at 20:15 (#634): Open-Meteo's default said storm (and, in a second case, showers) over a
// dry, overcast beach. Through the controller's check (5 of 6 forecast models dry, a recent satellite file with no
// flash) the scene in the browser draws no rain and no lightning, its weather line says "nublado" and Estelita has
// no rain shelter. Read from the scene's own state (FM.weather, FM.debug, #weather-line), never pixels.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  // A reading every second from the fake, so a scenario reaches the scene at once.
  stack = await startStack("development", {}, undefined, () => ({ FM_WEATHER_EVERY_MS: "1000" }));
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
});

test.afterAll(async () => {
  await scene?.close();
  await stack?.stop();
});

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
