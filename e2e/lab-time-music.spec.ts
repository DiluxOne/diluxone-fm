// Laboratorio · Hora y clima and Música (#461): the radio's clock by hand, each weather field simulated and then
// "Real", and the music chosen by hand, each reaching the scene, read from what the scene says (FM.debug, the
// reading it received, #stage and its music_state reports), never pixels.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { expectActivity, musicStates, openLab, openTool, reloadScene, sceneEval, sceneReading, sceneState, sceneStep, stage } from "./helpers/lab";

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

test("#558 C5: with the sunrise at 05:25 the fake clock at 04:49 shows no sun, and at 05:40 the sun over the sea", async () => {
  // A clear simulated sky with the sunrise at 05:25, and the radio's clock set to the minute (the Laboratorio's slider
  // moves by half hours; this is the same /api/dev command its "Ir a esta hora" sends).
  await stack.post("/api/weather", { temperature: 20, description: "despejado", code: 0, cloud: 0, sunrise: "05:25", sunset: "20:15" });
  await expect.poll(async () => (await sceneReading(page))?.sunrise, { timeout: 5_000 }).toBe("05:25");
  const sunAt = async (hour: number) => {
    await stack.post("/api/dev", { command: "clock", hour, speed: 1 });
    await expect.poll(async () => (await sceneState(page)).clock.hour, { timeout: 5_000 }).toBe(hour);
    await expect(stage(page)).toHaveAttribute("data-palette-settled", "true", { timeout: 60_000 }); // a 12 s fade
  };
  try {
    await sunAt(4 + 49 / 60);
    await expect(stage(page)).toHaveAttribute("data-sun-shown", "false", { timeout: 10_000 });
    await sunAt(5 + 40 / 60);
    await expect(stage(page)).toHaveAttribute("data-sun-shown", "true", { timeout: 10_000 });
  } finally {
    await stack.post("/api/dev", { command: "clock", hour: null, speed: 1 });
    await stack.post("/api/weather", { real: true });
  }
});

test("C3: the music's A mano, genre, style, vibe and bpm reach the scene's engine and music_state names them; mute works, and Automático hands the music back", async () => {
  const reports = () => musicStates(page);
  await openTool(page, "Música");
  const who = page.locator('[data-who="music"]');
  const held = async () => (await stack.hello()).sceneState?.music;
  await who.locator('[data-mode="manual"]').click();
  await expect(who.locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await held())?.manual, { timeout: 5_000 }).toBe(true);
  // A genre with styles shows its style chips, the first one named as the genre alone.
  // A reload of the scene (its watchdog's, under load) in the middle of these steps runs them again on the new document.
  let attempt = 0;
  const bpm = await sceneStep(page, async () => {
    await page.locator('#genres button[data-value="cumbia"]').click();
    await expect(stage(page)).toHaveAttribute("data-genre", "cumbia", { timeout: 5_000 });
    const styles = page.locator("#styles button:not([hidden])");
    await expect(page.locator("#styles")).toBeVisible();
    await expect(styles.first()).toHaveText("cumbia");
    await expect(styles).toHaveCount((await stack.config()).catalog.styles.cumbia.length);
    await page.locator('#styles button[data-style="cumbia/villera"]').click();
    await expect.poll(async () => (await held())?.style, { timeout: 5_000 }).toBe("villera");
    await expect(page.locator('#styles button[data-style="cumbia/villera"]')).toHaveClass(/held/);
    await expect(page.locator('#styles button[data-style="cumbia/villera"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator('#vibes button[data-value="night"]').click();
    await expect(stage(page)).toHaveAttribute("data-vibe", "night", { timeout: 5_000 });
    await expect(page.locator('#vibes button[data-value="night"]')).toHaveClass(/held/);
    // The bpm moves, inside the range of cumbia villera de noche; the engine takes what it lands on. A second try
    // (after a reload) starts where the first landed, maybe at the range's floor: it moves back up.
    const before = (await held()).bpm;
    await page.locator("#bpm").fill(String(attempt++ === 0 ? before - 3 : before + 3));
    await expect.poll(async () => (await held()).bpm, { timeout: 5_000 }).not.toBe(before);
    const landed = (await held()).bpm;
    await expect(stage(page)).toHaveAttribute("data-bpm", String(landed), { timeout: 5_000 });
    await expectActivity(page, new RegExp(`Música: a mano · cumbia de noche · ${landed} BPM`));
    await expect(page.locator("#lab-badges")).toContainText("Música: a mano · cumbia villera de noche");
    return landed;
  });
  expect(await held()).toEqual({ manual: true, genre: "cumbia", style: "villera", vibe: "night", bpm });
  // The scene reloads: it gets the music a mano back (style included), and its music_state names it. reloadScene
  // returns once the new document said hello.
  await reloadScene(page);
  await expect(stage(page)).toHaveAttribute("data-dev", "true");
  const named = (r: any) => ({ genre: r.genre, style: r.style, vibe: r.vibe, bpm: r.bpm });
  await expect.poll(() => (reports().at(-1) ? named(reports().at(-1)) : null), { timeout: 15_000 }).toEqual({ genre: "cumbia", style: "villera", vibe: "night", bpm });
  expect(reports().at(-1).scene.embed).toBe("lab");
  // Another genre leaves the style behind: reggae has none.
  await page.locator('#genres button[data-value="reggae"]').click();
  await expect(stage(page)).toHaveAttribute("data-genre", "reggae", { timeout: 5_000 });
  await expect(page.locator("#styles")).toBeHidden();
  await expect.poll(async () => (await held())?.style ?? null, { timeout: 5_000 }).toBeNull();
  await expect.poll(() => { const r = reports().at(-1); return r && r.genre === "reggae" ? ("style" in r) : null; }, { timeout: 15_000 }).toBe(false);
  // Mute: the scene's output goes quiet, and back.
  const muted = () => sceneEval(page, () => Boolean((window as any).Tone?.getDestination().mute));
  await page.locator("#mute").click();
  await expect(page.locator("#mute")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#mute")).toHaveText("Activar sonido");
  await expect.poll(muted, { timeout: 5_000 }).toBe(true);
  await page.locator("#mute").click();
  await expect(page.locator("#mute")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(muted, { timeout: 5_000 }).toBe(false);
  // "Automático" hands the music back to the rounds and the autopilot.
  await who.locator('[data-mode="auto"]').click();
  await expect.poll(async () => (await held())?.manual, { timeout: 5_000 }).toBe(false);
  await expectActivity(page, /Música: automática/);
  await expect(page.locator("#lab-badges")).toContainText("Música: automática");
  await expect(page.locator("#genres button.held")).toHaveCount(0);
});
