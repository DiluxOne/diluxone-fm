// #690: the holiday banner at the top right. The real scene (its own index.html, scripts, styles and fonts) in Chromium
// at 1280×720, with a fake controller on its socket that sends the `banner` message, with and without a weather
// reading. Its days are around today in Argentina, so it passes on any date.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";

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
