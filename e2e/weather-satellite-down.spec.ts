// The storm of 2026-12-25 with the lightning satellite down (#658): Open-Meteo's default says storm and the bucket
// answers 404, so nobody can confirm it. The scene in the browser draws no storm and no rain (5 of 6 forecast models
// are dry), its weather line says "nublado" and Estelita has no rain shelter. A stack of its own: an ask is kept for
// 5 minutes, so the bucket has to be down from the first storm.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

test.beforeAll(async ({ browser }) => {
  // The fake answers 404 on a path it does not know.
  stack = await startStack("development", {}, undefined, (ports) => ({ FM_WEATHER_EVERY_MS: "1000", FM_GLM_BASE: `http://127.0.0.1:${ports.youtube}/no-satellite` }));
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

const seen = () =>
  scene.evaluate(() => {
    const FM = (window as any).FM;
    const w = FM.weather.current();
    return { rain: w.precipitation as number, storm: w.storm as boolean, sheltering: FM.debug.state().sheltering as boolean };
  });
// The checks the controller logged of a reading whose default was a storm.
const stormChecks = () => stack.logs.filter((l) => l.includes('"weather_check"') && l.includes('"default":"tormenta"'));

test("C5: a storm with the lightning satellite down reaches the scene as nublado, with no storm, no rain and no shelter", async () => {
  await expect(scene.locator("#weather-line")).toHaveText("17 °C · parcialmente nublado · Clima: Open-Meteo.com", { timeout: 20_000 });
  expect((await stack.youtube.weather("2026-12-25-storm")).status).toBe(200);
  await expect(scene.locator("#weather-line")).toHaveText("22 °C · nublado · Clima: Open-Meteo.com", { timeout: 20_000 });
  await expect.poll(async () => (await seen()).rain, { timeout: 15_000 }).toBeLessThanOrEqual(0.03);
  // Held for a few readings more, the ones that reuse the failed ask included.
  await expect.poll(() => stormChecks().filter((l) => l.includes('"satellite":"cached"')).length, { timeout: 15_000 }).toBeGreaterThan(1);
  const now = await seen();
  expect(now.storm, "no storm").toBe(false);
  expect(now.rain, "no rain").toBeLessThanOrEqual(0.03);
  expect(now.sheltering, "Estelita has no rain shelter").toBe(false);
  await expect(scene.locator("#weather-line")).toHaveText("22 °C · nublado · Clima: Open-Meteo.com");
  // The satellite was asked and could not confirm it: that is what the log says.
  expect(stormChecks()[0]).toContain('"satellite":"asked"');
  for (const line of stormChecks()) expect(line).toContain('"storm":"unchecked"');
});
