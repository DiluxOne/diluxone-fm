// Laboratorio · Hora y clima and Música (#461): the radio's clock by hand, each weather field simulated and then
// "Real", and the music chosen by hand, each reaching the scene, read from what the scene says (FM.debug, the
// reading it received, #stage and its music_state reports), never pixels.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { expectActivity, openLab, openTool, sceneReading, sceneState, stage } from "./helpers/lab";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

test("C1: the radio's clock by hand, its hour, its speed and Ir a esta hora reach the scene within 5 s, with an Actividad line", async () => {
  await openTool(page, "Hora y clima");
  const who = page.locator('[data-who="clock"]');
  const clock = async () => (await sceneState(page)).clock;
  await who.locator('[data-mode="manual"]').click();
  await expect(who.locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
  await expect.poll(clock, { timeout: 5_000 }).toEqual({ hour: 12, speed: 1 });
  await expectActivity(page, /Reloj: forzado a las 12:00/);
  await page.locator("#hour").fill("7.5");
  await expect(page.locator("#hour-out")).toHaveText("7:30");
  await page.locator("#speed").selectOption("10");
  await page.locator("#clock-apply").click();
  await expect.poll(clock, { timeout: 5_000 }).toEqual({ hour: 7.5, speed: 10 });
  await expectActivity(page, /Reloj: forzado a las 7:30 \(×10\)/);
  await expect(page.locator("#lab-badges")).toContainText("Reloj: a mano");
  await who.locator('[data-mode="auto"]').click();
  await expect.poll(clock, { timeout: 5_000 }).toEqual({ hour: null, speed: 1 });
  await expectActivity(page, /Reloj: hora real/);
});

test("C1: each weather field simulates at once and reaches the scene within 5 s, until Real", async () => {
  await openTool(page, "Hora y clima");
  const who = page.locator('[data-who="weather"]');
  const reading = () => sceneReading(page);
  const forced = async () => (await reading())?.forced === true;
  const steps: [string, () => Promise<void>, (r: any) => unknown, unknown][] = [
    ["temperature", () => page.locator("#temperature").fill("31").then(() => page.locator("#temperature").dispatchEvent("change")), (r) => r.temperature, 31],
    ["w-cloud", () => page.locator("#w-cloud").fill("85"), (r) => r.cloud, 85],
    ["w-wind", () => page.locator("#w-wind").fill("40"), (r) => r.wind.speed, 40],
    ["w-dir", () => page.locator("#w-dir").selectOption("180"), (r) => r.wind.direction, 180],
    ["w-moon", () => page.locator("#w-moon").fill("0.25"), (r) => r.moon, 0.25],
    ["w-sunrise", () => page.locator("#w-sunrise").fill("05:30"), (r) => r.sunrise, "05:30"],
    ["w-sunset", () => page.locator("#w-sunset").fill("20:45"), (r) => r.sunset, "20:45"],
    ["w-vis", () => page.locator("#w-vis").fill("0.6"), (r) => [r.visibility, r.description], [600, "niebla"]],
    ["w-rain", () => page.locator("#w-rain").fill("2"), (r) => [r.precipitation.rain, r.description], [2, "lluvia"]],
    ["w-storm", () => page.locator("#w-storm").check(), (r) => r.description, "tormenta"],
  ];
  for (const [id, change, read, wanted] of steps) {
    await change();
    await expect(who.locator('[data-mode="manual"]'), id).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#lab-badges"), id).toContainText("Clima: simulado");
    await expect.poll(async () => { const r = await reading(); return r && r.forced ? read(r) : null; }, { message: id, timeout: 5_000 }).toEqual(wanted);
  }
  await expect(stage(page)).toHaveAttribute("data-weather", "tormenta");
  await expect(stage(page)).toHaveAttribute("data-weather-forced", "true");
  await who.locator('[data-mode="auto"]').click();
  await expect.poll(forced, { timeout: 5_000 }).toBe(false);
  await expect(stage(page)).toHaveAttribute("data-weather-forced", "false");
  await expect(page.locator("#lab-badges")).not.toContainText("Clima: simulado");
});
