// Development mode (npm run dev): Laboratorio, with its emulated chat and the scene in its iframe, and the
// operations production refuses: emulated messages, brain down, visits by hand, a fresh-stream reset.
import { test, expect, type Page } from "./fixtures";
import { REAL_BRAIN, startStack, until, type Stack } from "./stack";
import { reloadScene, sceneEval, watchScene } from "./helpers/lab";
import { SUN_POINTS, sunHidden } from "./helpers/sun-hidden.mts";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  watchScene(page); // the scene's frame is read through e2e/helpers/lab.ts, after its hello
  // Laboratorio: the emulation view, with its own scene and chat.
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  await testInfo.attach("dev-center.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

const stage = () => page.frameLocator("#lab-scene").locator("#stage");

test("Laboratorio embeds the scene in development mode", async () => {
  expect((await stack.config()).mode).toBe("development");
  await expect(stage()).toHaveAttribute("data-connected", "true");
  await expect(stage()).toHaveAttribute("data-dev", "true");
});

test("emulated chat → round → the scene changes and the reply shows in the chat column", async () => {
  await stack.chat([
    { author: "@mar_azul", text: "más olas!!" },
    { author: "@vale", text: "que estelita persiga la espuma" },
  ]);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  if (!REAL_BRAIN) await expect(stage()).toHaveAttribute("data-estelita", "chasing_foam");
  await expect(stage()).toHaveAttribute("data-round", "1");
  const history = (await stack.hello()).history;
  const reply = history.find((m: any) => m.bot);
  expect(reply?.text).toBe(`🤖 Dilo Radio (IA): ${report.decision.chat_reply}`);
  // Laboratorio's chat shows the viewer messages and the bot's answer.
  await expect(page.locator("#lab-chat")).toContainText("que estelita persiga la espuma");
  await expect(page.locator("#lab-chat")).toContainText(report.decision.chat_reply);
});

test("a round with chat messages leaves no chat text, author or reply in the controller's output (C3)", async () => {
  const messages = [
    { author: "@gaviota_rulo", text: "pongan bossa para la tía Herminia" },
    { author: "@pinamar_sabri", text: "hola desde Tandil!!" },
    { author: "@troll_xyz", text: "matate estelita" },
  ];
  await stack.chat(messages);
  const report = await stack.round();
  expect(report.accepted.length).toBeGreaterThan(0);
  // The controller's stdout and stderr (journald on the VM), not the fake YouTube's.
  const out = stack.logs.filter((l) => l.startsWith("[dev]")).join("\n").toLowerCase();
  expect(out).toContain('"accepted":');
  const secrets = [...messages.flatMap((m) => [m.author, m.author.slice(1), m.text]), "Herminia", "Tandil"];
  if (report.decision?.chat_reply) secrets.push(report.decision.chat_reply);
  for (const secret of secrets) expect(out, secret).not.toContain(secret.toLowerCase());
});

test("brain down by hand: three failures hand over to the autopilot and back", async () => {
  await stack.post("/api/brain-down", { down: true });
  for (let i = 0; i < 3; i++) {
    // Something the classifier cannot read, so the pass calls Claude.
    await stack.chat([{ author: `@t${i}`, text: "me encanta ver el mar desde acá" }]);
    expect((await stack.round()).errors).toEqual(["simulated failure"]);
  }
  await expect(stage()).toHaveAttribute("data-mode", "autopilot");
  await stack.post("/api/brain-down", { down: false });
  await stack.chat([{ author: "@t9", text: "que duerma estelita" }, { author: "@t8", text: "¿qué puedo pedir?" }]);
  await stack.round();
  await expect(stage()).toHaveAttribute("data-mode", "normal");
});

test("a visit by hand plays on the beach", async () => {
  const res = await stack.post("/api/visit", { kind: "treat", name: "Juli" });
  expect(res.status).toBe(200);
  await expect(stage()).toHaveAttribute("data-visit", "treat:Juli");
});

test("C7: Empezar transmisión nueva restarts the scene and the chat, clears the rounds, and keeps every setting", async () => {
  await stack.post("/api/settings", { rounds: { repliesPerDay: 123 }, blocks: { blockMinutes: 90, closeMinutes: 10 } });
  // Something to clear: a pass on screen and a line in the chat.
  await stack.chat([{ author: "@antes", text: "más olas" }]);
  await stack.round();
  await expect(stage()).not.toHaveAttribute("data-round", "");
  const saved = (await stack.hello()).settings;
  // The button asks once more before wiping everything.
  const reset = page.locator("#reset");
  await reset.click();
  await expect(reset).toHaveText("¿Seguro? Tocá de nuevo para borrar todo");
  expect((await stack.hello()).reports.length, "nothing happens on the first click").toBeGreaterThan(0);
  await reset.click();
  await expect(reset).toHaveText("Empezar transmisión nueva");
  await expect(page.locator("#toasts")).toContainText("Transmisión nueva: todo de cero (los ajustes se mantienen)");
  await expect.poll(async () => (await stack.hello()).reports, { timeout: 5_000 }).toEqual([]);
  const hello = await stack.hello();
  expect(hello.history).toEqual([]);
  // Every saved setting is kept, the block settings saved in Administración included, and the first block uses them.
  expect(hello.settings).toEqual(saved);
  expect(hello.settings.rounds.repliesPerDay).toBe(123);
  expect(hello.settings.blocks).toEqual({ blockMinutes: 90, passMinutes: 30, closeMinutes: 10 });
  expect(hello.block.endsAt - hello.block.startedAt).toBe(90 * 60_000);
  // The scene starts over: no round line, normal mode; the page's chat starts over too.
  await expect(stage()).toHaveAttribute("data-round", "");
  await expect(stage()).toHaveAttribute("data-mode", "normal");
  await expect(page.locator("#lab-chat li")).toHaveCount(0);

  // The next round is round 1 again.
  await stack.chat([{ author: "@nuevo", text: "más olas" }]);
  expect((await stack.round()).round).toBe(1);
});

test("Laboratorio's pass-now and block-now buttons run a pass and end the block", async () => {
  await stack.chat([{ author: "@boton", text: "pongan cumbia" }]);
  const before = (await stack.hello()).reports.length;
  await page.getByRole("button", { name: "Pasada ahora" }).click();
  await until(async () => (await stack.hello()).reports.length > before, 20_000);
  // The music waits for the block's end.
  await page.getByRole("button", { name: "Fin de bloque ahora" }).click();
  if (!REAL_BRAIN) await expect(stage()).toHaveAttribute("data-genre", "cumbia");
});

// Pixels of the scene's canvas: [r, g, b] at points, or one column's luminance from y0 to y1.
const pixels = (points: [number, number][]) =>
  sceneEval(page, (pts) => pts.map(([x, y]) => Array.from((document.getElementById("canvas") as HTMLCanvasElement).getContext("2d")!.getImageData(x, y, 1, 1).data.slice(0, 3))), points);
const column = (x: number, y0: number, y1: number) =>
  sceneEval(page, ([x, y0, y1]) => {
    const d = (document.getElementById("canvas") as HTMLCanvasElement).getContext("2d")!.getImageData(x, y0, 1, y1 - y0).data;
    const out: number[] = [];
    for (let i = 0; i < d.length; i += 4) out.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    return out;
  }, [x, y0, y1]);
const sat = ([r, g, b]: number[]) => {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  return max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
};
const lum = ([r, g, b]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

test("Hora y clima: every weather preset switches to Simulado at once and reaches the scene, until Real", async () => {
  test.setTimeout(300_000); // the full night fade, then each preset eases in and is sampled
  await page.getByRole("tab", { name: "Hora y clima" }).click();
  const presets = (await stack.config()).weatherPresets as Record<string, { label: string; description: string; hour?: number }>;
  const who = page.locator('[data-who="weather"]');
  // The hour the scene's clock was moved to: the buttons move the clock (data-time-of-day stays "auto"), and the scene
  // marks its palette unsettled in the same step that applies it.
  const clockHour = () => sceneEval(page, () => (window as unknown as { FM?: { debug?: { state(): { clock: { hour: number | null } } } } }).FM?.debug?.state().clock.hour ?? null);
  // Night first, painted, so the step to noon is always the night→day fade, whatever the real hour.
  const times = page.locator("#times");
  await times.getByRole("button", { name: "Noche", exact: true }).click();
  await page.locator("#lab-scene").scrollIntoViewIfNeeded();
  // The scene says when its light has stopped changing (#454): a loaded runner paints fewer frames, so no fixed wait.
  await expect.poll(clockHour, { timeout: 10_000 }).toBe(23);
  await expect(stage()).toHaveAttribute("data-palette-settled", "true", { timeout: 60_000 });
  // Noon, so the sun is up where the presets can hide it (560, 96 in the scene).
  await times.getByRole("button", { name: "Día", exact: true }).click();
  await expect.poll(clockHour, { timeout: 10_000 }).toBe(13);
  // #465: the scene reloads in the middle (its music watchdog does under load): the controller replays the forced
  // noon right after hello, so the sky still fades to day whatever the real hour.
  const noon = await clockHour();
  await reloadScene(page); // its new document said hello
  await expect(stage()).toHaveAttribute("data-dev", "true");
  await expect.poll(clockHour, { timeout: 2_000 }).toBe(noon);
  await page.locator("#lab-scene").scrollIntoViewIfNeeded();
  await expect(stage()).toHaveAttribute("data-palette-settled", "true", { timeout: 60_000 }); // a 12 s fade
  const SKY: [number, number] = [200, 60];
  for (const [id, preset] of Object.entries(presets)) {
    await page.locator("#weather-presets").getByRole("button", { name: preset.label, exact: true }).click();
    await expect(who.locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#lab-badges")).toContainText("Clima: simulado");
    await expect(stage()).toHaveAttribute("data-weather", preset.description, { timeout: 2_000 });
    await expect(stage()).toHaveAttribute("data-weather-forced", "true");
    if (typeof preset.hour === "number") continue; // a night preset: nothing to sample against the noon sun
    // A simulation eases in over a second or two, more on a loaded runner; a preset with an hour may have moved the
    // clock. The scene goes back into view first: clicking a preset can scroll it off, and Chromium stops painting an
    // unseen frame.
    // A scene that reloads between the settled state and the sample (its watchdog does under load) paints its sky
    // afresh: the sample counts only when it was taken in the document that said it was settled.
    let sun: number[][] = []; // the points of SUN_POINTS, the sun's centre first
    let sky: number[] = [];
    for (let epoch = -1; epoch !== watchScene(page).epoch;) {
      epoch = watchScene(page).epoch;
      await page.locator("#lab-scene").scrollIntoViewIfNeeded();
      await expect(stage()).toHaveAttribute("data-weather-settled", "true", { timeout: 30_000 });
      await expect(stage()).toHaveAttribute("data-palette-settled", "true", { timeout: 30_000 });
      [sky, ...sun] = await pixels([SKY, ...SUN_POINTS]);
    }
    if (id === "dia_soleado") {
      expect(lum(sun[0]), "the sun shines on a clear day").toBeGreaterThan(0.9);
      // A drifting cloud can sit on any single pixel, so the sky is blue if the clear parts of it are.
      const open = await pixels([20, 100, 200, 340, 480, 640, 760, 900].map((x) => [x, 30] as [number, number]));
      expect(Math.max(...open.map(sat)), "a blue sky").toBeGreaterThan(0.35);
    }
    if (id === "llovizna" || id === "tormenta" || id === "niebla" || id === "nublado") {
      // The sun's own row, spread across the frame away from the sun: a drifting band or cloud on one pixel cannot
      // decide it, the row's median does (#454), and neither can one on a point of where the sun was: at least 3 of
      // the 5 look like the row (#646).
      const row = await pixels([40, 160, 280, 400, 720, 840, 960, 1080, 1200].map((x) => [x, 96] as [number, number]));
      const rowLum = median(row.map(lum));
      const spots = sun.map(lum);
      expect(sunHidden(spots, rowLum), `${id}: no sun, where it was looks like the rest of the sky (${spots.map((l) => l.toFixed(3)).join(", ")} against ${rowLum.toFixed(3)})`).toBe(true);
      expect(sat(sky), `${id}: a grey sky`).toBeLessThan(0.18);
    }
    if (id === "tormenta") expect(lum(sky), "a storm at noon is dark").toBeLessThan(0.45);
    if (id === "niebla") {
      // No hard line anywhere from the top of the sky to the far sea: neighbouring rows differ only a little. In the
      // open sky, clear of the pier: a near pile stands in front of the fog, and its block has edges of its own (#674).
      const lums = await column(700, 0, 360);
      const jump = Math.max(...lums.slice(1).map((v, i) => Math.abs(v - lums[i])));
      expect(jump, "fog has no hard horizontal line").toBeLessThan(8);
      expect(lum(sky), "a white-grey sky").toBeGreaterThan(0.55);
    }
  }
  // A field by hand simulates too: fog on screen, not only the word.
  await page.locator("#sky").selectOption("niebla");
  await expect(stage()).toHaveAttribute("data-weather", "niebla", { timeout: 2_000 });
  await who.locator('[data-mode="auto"]').click();
  await expect(who.locator('[data-mode="auto"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#lab-badges")).not.toContainText("Clima: simulado");
});
