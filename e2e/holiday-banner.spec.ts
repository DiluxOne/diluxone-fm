// #690: the holiday banner at the top right. The real scene (its own index.html, scripts, styles and fonts) in Chromium
// at 1280×720, with a fake controller on its socket that sends the `banner` message, with and without a weather
// reading. Its days are around today in Argentina, so it passes on any date. And #692, the whole flow: the card
// "Cartel de fiesta" of Administración > Al aire on a production stack, with its real scene on the same controller.
// #699 takes that flow through what goes wrong around it.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { consoleErrors, settings } from "./helpers/admin";
import { startStack } from "./stack";

const SCENE = path.join(__dirname, "..", "scene");
const ORIGIN = "http://scene.e2e";
const TYPES: Record<string, string> = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".json": "application/json",
  ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".png": "image/png", ".svg": "image/svg+xml",
};
const DAY_MS = 24 * 3600_000;
// The Argentina day (UTC−3) `days` from now, YYYY-MM-DD.
const day = (days: number) => new Date(Date.now() - 3 * 3600_000 + days * DAY_MS).toISOString().slice(0, 10);

async function openScene(page: Page, weather: boolean) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = path.join(SCENE, new URL(route.request().url()).pathname.replace(/^\/+/, "") || "index.html");
    if (!file.startsWith(SCENE + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
  });
  await page.routeWebSocket("ws://127.0.0.1:8081/**", (ws) => {
    ws.send(JSON.stringify({ type: "hello", mode: "production" }));
    if (weather) ws.send(JSON.stringify({ type: "weather", temperature: 20, description: "parcialmente nublado", code: 2, cloud: 50, precipitation: { rain: 0, showers: 0, snow: 0 }, wind: { speed: 10, direction: 90, gusts: 15 }, visibility: 20000, isDay: true, sunrise: "05:49", sunset: "20:12", moon: 0.42 }));
    ws.send(JSON.stringify({ type: "banner", enabled: true, texts: ["¡Feliz 2027!"], color: "dorado", from: day(-1), to: day(1) }));
    ws.onMessage(() => {});
  });
  await page.goto(`${ORIGIN}/`);
  await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("#holiday-banner")).toBeVisible();
  await expect(page.locator("#holiday-banner")).toHaveText("¡Feliz 2027!");
  // Its text has entered: some of it is inside the row.
  await expect.poll(async () => (await measure(page)).inside).toBeGreaterThan(5);
}

// The boxes of the top right, in the stage's pixels, and the banner's own look.
function measure(page: Page) {
  return page.evaluate(() => {
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const box = (node: Element) => {
      const r = node.getBoundingClientRect();
      return { left: (r.left - stage.left) / scale, right: (r.right - stage.left) / scale, top: (r.top - stage.top) / scale, bottom: (r.bottom - stage.top) / scale };
    };
    const line = document.getElementById("weather-line")!;
    const row = document.getElementById("holiday-banner")!;
    const style = getComputedStyle(row.firstElementChild!);
    const text = box(row.firstElementChild!);
    const banner = box(row);
    // The tallest and deepest letters a text may have, against the room the font gives a line (the row clips to it).
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ink = ctx.measureText("¡¿ÁÉÍÓÚÑÜgjpqy!?");
    return {
      moons: ["night", "blue"].map((name) => (window as any).FM.frameMath.skyDiscs((window as any).FM.weatherModel.PALETTES[name])[0].y as number),
      pill: box(document.getElementById("live")!), line: box(line), lineShown: !line.hidden, lineColor: getComputedStyle(line).color,
      banner, text, inside: banner.right - text.left,
      size: parseFloat(style.fontSize), color: style.color,
      ink: { above: ink.fontBoundingBoxAscent - ink.actualBoundingBoxAscent, below: ink.fontBoundingBoxDescent - ink.actualBoundingBoxDescent, line: ink.fontBoundingBoxAscent + ink.fontBoundingBoxDescent },
    };
  });
}

test("#690 C2: the holiday banner sits under the weather line, as wide as the pill, and its text moves left", async ({ page }) => {
  await openScene(page, true);
  const at = await measure(page);
  expect(at.lineShown, "the weather line shows").toBe(true);
  expect(at.banner.top, "under the weather line, not over it").toBeGreaterThanOrEqual(at.line.bottom);
  expect(at.banner.top - at.line.bottom, "right under the weather line").toBeLessThanOrEqual(8);
  expect(Math.abs(at.banner.left - at.pill.left), "the left edge on the pill's").toBeLessThanOrEqual(2);
  expect(Math.abs(at.banner.right - at.pill.right), "the right edge on the pill's").toBeLessThanOrEqual(2);
  expect(at.size, "18 px text").toBe(18);
  expect(at.color, "a color of its own").not.toBe(at.lineColor);
  expect(at.banner.bottom, "far from the frame's middle third").toBeLessThan(240);
  // The night's moon, with its margin, is under the three rows, so they stay on all night.
  for (const top of at.moons) expect(top, "the night's moon clear of the banner").toBeGreaterThan(at.banner.bottom);
  // The row clips its text: accents, opening marks and descenders still show whole.
  expect(at.ink.above, "accents inside the row").toBeGreaterThanOrEqual(0);
  expect(at.ink.below, "descenders inside the row").toBeGreaterThanOrEqual(0);
  expect(at.banner.bottom - at.banner.top, "the row holds a whole line").toBeGreaterThanOrEqual(Math.floor(at.ink.line));

  await page.waitForTimeout(2000);
  const later = await measure(page);
  expect(later.text.left, "the text further to the left").toBeLessThan(at.text.left);
});

test("#690 C3: with no weather reading the holiday banner sits right under the pill, where the weather line would", async ({ page }) => {
  await openScene(page, false);
  const at = await measure(page);
  expect(at.lineShown, "no weather line").toBe(false);
  // Where the weather line would be: shown with a reading and measured in one task, then hidden again.
  const line = await page.evaluate(() => {
    const node = document.getElementById("weather-line")!;
    node.textContent = (window as any).FM.weatherModel.lineText({ temperature: 20, description: "parcialmente nublado" });
    node.hidden = false;
    const gap = node.getBoundingClientRect().top - document.getElementById("live")!.getBoundingClientRect().bottom;
    node.hidden = true;
    node.textContent = "";
    return gap / (document.getElementById("stage")!.getBoundingClientRect().width / 1280);
  });
  expect(line, "the weather line is under the pill").toBeGreaterThanOrEqual(0);
  expect(Math.abs(at.banner.top - at.pill.bottom - line), "the weather line's distance under the pill").toBeLessThanOrEqual(0.5);
  expect(Math.abs(at.banner.left - at.pill.left), "the left edge on the pill's").toBeLessThanOrEqual(2);
  expect(Math.abs(at.banner.right - at.pill.right), "the right edge on the pill's").toBeLessThanOrEqual(2);
});

test("#692 C5: Cartel de fiesta puts two texts on the scene in their color with no reload, and Deshacer takes it back to what it was", async ({ browser }, testInfo) => {
  const stack = await startStack("production");
  const scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  try {
    const errors = consoleErrors(page);
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    await scene.evaluate(() => void ((window as any).neverReloaded = true)); // a reload would lose it
    const row = scene.locator("#holiday-banner");
    await expect(row).toBeHidden();

    await page.goto(`${stack.controlUrl}/#/al-aire`);
    const card = page.locator("#holiday-settings");
    await expect.poll(() => page.locator('section.page[data-page="al-aire"] .card h2').allTextContents(), { message: "Al aire's cards" }).toContain("Cartel de fiesta");
    await expect(card).toBeVisible();
    await page.waitForLoadState("networkidle");
    const enabled = card.locator("#holiday-enabled");
    const texts = card.locator("#holiday-texts");
    const color = card.locator("#holiday-color");
    const from = card.locator("#holiday-from");
    const to = card.locator("#holiday-to");
    const save = card.locator("#holiday-save");
    const now = card.locator("#holiday-now");
    // The save's answer came back (the scene can show it a moment before): from here on its Deshacer is the last one.
    const saved = () => expect(card.locator("#holiday-saved")).toHaveText(/^Guardado a las /);
    const undo = page.locator("#toasts .toast").last().getByRole("button", { name: "Deshacer" });
    const stored = async () => (await settings(stack)).holidayBanner;
    const off = await stored();
    expect(off).toEqual({ enabled: false, texts: [], color: "dorado", from: "", to: "" });
    await expect(now).toHaveText("Ahora: apagado, no sale en pantalla.");
    await expect(save).toBeDisabled();

    // Two texts, a color and the days: the scene shows them once saved, never before.
    await enabled.check();
    await texts.fill("¡Feliz 2027!\n\n  ¡Feliz Año Nuevo!  ");
    await color.selectOption({ label: "Celeste" });
    await from.fill(day(-1));
    await to.fill(day(1));
    expect(await stored(), "a change alone saves nothing").toEqual(off);
    await expect(now, "the line tells what is saved, not the draft").toHaveText("Ahora: apagado, no sale en pantalla.");
    await save.click();
    await expect(row).toBeVisible();
    await expect(row).toHaveText("¡Feliz 2027! · ¡Feliz Año Nuevo!");
    await expect(row).toHaveClass(/(^| )color-celeste( |$)/);
    await expect(row).toHaveCSS("color", "rgb(169, 220, 255)");
    await expect(now).toHaveText(/^Ahora: sale en pantalla, hasta el .+ inclusive\.$/);
    await saved();
    await expect(save).toBeDisabled();
    const first = { enabled: true, texts: ["¡Feliz 2027!", "¡Feliz Año Nuevo!"], color: "celeste", from: day(-1), to: day(1) };
    expect(await stored()).toEqual(first);
    await expect.poll(async () => (await measure(scene)).inside, { message: "the text enters, for the screenshot too" }).toBeGreaterThan(150);
    await testInfo.attach("holiday-card.png", { body: await card.screenshot(), contentType: "image/png" });
    await testInfo.attach("holiday-scene.png", { body: await scene.screenshot(), contentType: "image/png" });

    // Deshacer: off again on the scene, in the card and in what is saved.
    await undo.click();
    await expect(row).toBeHidden();
    await expect(enabled).not.toBeChecked();
    await expect(texts).toHaveValue("");
    await expect(color).toHaveValue("dorado");
    await expect(from).toHaveValue("");
    await expect(to).toHaveValue("");
    await expect(now).toHaveText("Ahora: apagado, no sale en pantalla.");
    expect(await stored()).toEqual(off);

    // Over a banner already on, Deshacer brings that one back.
    await enabled.check();
    await texts.fill(first.texts.join("\n"));
    await color.selectOption("celeste");
    await from.fill(first.from);
    await to.fill(first.to);
    await save.click();
    await expect(row).toHaveText("¡Feliz 2027! · ¡Feliz Año Nuevo!");
    await expect(row).toBeVisible();
    await saved();
    await texts.fill("¡Feliz Día de Reyes!");
    await color.selectOption("rosa");
    await save.click();
    await expect(row).toHaveText("¡Feliz Día de Reyes!");
    await expect(row).toHaveCSS("color", "rgb(255, 189, 214)");
    await saved();
    await undo.click();
    await expect(row).toHaveText("¡Feliz 2027! · ¡Feliz Año Nuevo!");
    await expect(row).toHaveCSS("color", "rgb(169, 220, 255)");
    await expect(row).toBeVisible();
    await expect(texts).toHaveValue(first.texts.join("\n"));
    expect(await stored()).toEqual(first);

    // Valores de fábrica fills the card, to save or leave: the banner stays on.
    await card.locator("#holiday-defaults").click();
    await expect(enabled).not.toBeChecked();
    await expect(texts).toHaveValue("");
    await expect(save).toBeEnabled();
    expect(await stored(), "Valores de fábrica saves nothing").toEqual(first);
    await expect(row).toBeVisible();

    expect(await scene.evaluate(() => (window as any).neverReloaded), "the scene never reloaded").toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await scene.close();
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await stack.stop();
  }
});

test("#699 C6, C7, C8: older settings start with no banner, a bad banner is refused and changes nothing, and a scene that connects again shows it the same", async ({ browser }, testInfo) => {
  const stack = await startStack("production");
  const scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  try {
    const row = scene.locator("#holiday-banner");
    const stored = async () => (await settings(stack)).holidayBanner;
    const good = { enabled: true, texts: ["¡Feliz 2027!", "¡Feliz Año Nuevo!"], color: "celeste", from: day(-1), to: day(1) };
    const onScreen = async () => {
      await expect(row).toBeVisible();
      await expect(row).toHaveText("¡Feliz 2027! · ¡Feliz Año Nuevo!");
      await expect(row).toHaveCSS("color", "rgb(169, 220, 255)");
    };
    // The scene's socket goes through the test to the real controller, so the test can cut it. A connection waits for
    // `reopen`, so the time without one lasts as long as the test needs.
    const sockets: { close(): Promise<void> }[] = [];
    let reopen = Promise.resolve();
    await scene.routeWebSocket(`ws://127.0.0.1:${stack.ports.ws}/`, async (ws) => {
      await reopen;
      const server = ws.connectToServer();
      sockets.push({ close: async () => void (await Promise.all([ws.close(), server.close()])) });
    });
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");

    await test.step("C7: settings from before the banner load as they are, with it off and the top right as it was", async () => {
      const older = JSON.parse(fs.readFileSync(path.join(stack.dataDir, "settings.json"), "utf8"));
      expect(older, "the file the radio started over has no banner").not.toHaveProperty("holidayBanner");
      const loaded = await settings(stack);
      expect(loaded.holidayBanner).toEqual({ enabled: false, texts: [], color: "dorado", from: "", to: "" });
      expect(loaded.blocks, "what the file did set, as it was").toMatchObject(older.blocks);
      await expect(scene.locator("#live")).toBeVisible();
      await expect(scene.locator("#weather-line")).toBeVisible();
      await expect(scene.locator("#weather-line")).toContainText("Clima: Open-Meteo.com");
      await expect(row).toBeHidden();
    });

    await test.step("C6: each bad banner is refused saying what is wrong, and nothing changes", async () => {
      const saved = await stack.post("/api/settings", { holidayBanner: good });
      expect(saved.status, JSON.stringify(saved.data)).toBe(200);
      await onScreen();
      await page.goto(`${stack.controlUrl}/#/al-aire`);
      const card = page.locator("#holiday-settings");
      await expect(card.locator("#holiday-texts")).toHaveValue(good.texts.join("\n"));
      const refused: [string, Partial<typeof good>, string][] = [
        ["a link", { texts: ["¡Feliz 2027!", "Mirá www.example.com"] }, "el texto 2 tiene un enlace"],
        ["an artist's name", { texts: ["Feliz año con Amar Azul"] }, "el texto 1 nombra a Amar Azul, y en pantalla no se nombran artistas"],
        ["41 characters", { texts: ["a".repeat(41)] }, "el texto 1 tiene 41 caracteres, el máximo es 40"],
        ["six texts", { texts: ["a", "b", "c", "d", "e", "f"] }, "hay 6 textos, el máximo es 5"],
        ["no text", { texts: [] }, "para prenderlo falta al menos un texto"],
        ["a last day before the first", { from: day(1), to: day(-1) }, "el último día es anterior al primero"],
      ];
      for (const [name, change, sentence] of refused) {
        const draft = { ...good, ...change };
        await card.locator("#holiday-texts").fill(draft.texts.join("\n"));
        await card.locator("#holiday-from").fill(draft.from);
        await card.locator("#holiday-to").fill(draft.to);
        await card.locator("#holiday-save").click();
        // By its own sentence: the toasts of the ones before may still be there.
        await expect(page.locator("#toasts .toast.bad").filter({ hasText: sentence }), name).toHaveText(`No se pudo: Cartel de fiesta: ${sentence}`);
        expect(await stored(), `${name}: nothing saved`).toEqual(good);
        await onScreen();
      }
      // The card's select has only the four colors: a fifth can come only through the route.
      const color = await stack.post("/api/settings", { holidayBanner: { ...good, color: "violeta" } });
      expect(color.status).toBe(400);
      expect(color.data.error).toBe("Cartel de fiesta: el color tiene que ser dorado, celeste, rosa o verde");
      expect(await stored(), "a fifth color: nothing saved").toEqual(good);
      await onScreen();
    });

    await test.step("C8: a scene that loses its connection shows the same banner once it connects again", async () => {
      const stage = scene.locator("#stage");
      expect(sockets, "one connection until here").toHaveLength(1);
      let open = () => {};
      reopen = new Promise((resolve) => (open = resolve));
      await sockets[0].close();
      await expect(stage).toHaveAttribute("data-connected", "false");
      open();
      await expect(stage).toHaveAttribute("data-connected", "true");
      expect(sockets, "a second connection").toHaveLength(2);
      await onScreen();
      // A page that starts again remembers nothing: its banner can only come from the controller.
      await scene.reload();
      await expect(stage).toHaveAttribute("data-connected", "true");
      expect(sockets, "a third connection").toHaveLength(3);
      await onScreen();
    });
  } finally {
    await page.close();
    await scene.close();
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await stack.stop();
  }
});
