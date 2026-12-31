// #636: the bottom band never goes empty while Estelita stands near it. The real scene (its own index.html, scripts,
// styles and fonts) in Chromium at 1280×720, with a fake controller on its socket that sends the default messages and
// a closed vote with three options, and `FM.frameMath.guards` wrapped so Estelita's box is a fixed one right where
// today's two-line vote line would cover her (the drawn dog keeps walking; pinning her box keeps the run the same each
// time). Over 60 s, sampled five times a second, the band shows the options'
// numbers, no visible line overlaps her box, and it is never without a visible line for more than 3 s.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";

const ROOT = path.join(__dirname, "..");
const SCENE = path.join(ROOT, "scene");
const ORIGIN = "http://scene.e2e";
const stripMessages = require("../scene/strip-messages.js");

const TYPES: Record<string, string> = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".json": "application/json",
  ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".png": "image/png", ".svg": "image/svg+xml",
};
// Estelita's box on the 1280×720 stage: near the bottom left, where the band's two lines reach.
const ESTELITA = { x: 400, y: 600, w: 220, h: 100 };

async function openScene(page: Page) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = path.join(SCENE, new URL(route.request().url()).pathname.replace(/^\/+/, "") || "index.html");
    if (!file.startsWith(SCENE + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
  });
  // The fake controller: a production hello, the default messages and a closed vote with three options, nobody voted.
  await page.routeWebSocket("ws://127.0.0.1:8081/**", (ws) => {
    const now = Date.now();
    const options = [["bossa", "Bossa"], ["reggae", "Reggae"], ["bachata", "Bachata"]].map(([value, label], i) => ({ n: i + 1, value, label, votes: 0 }));
    ws.send(JSON.stringify({ type: "hello", mode: "production" }));
    ws.send(JSON.stringify({ type: "messages", items: stripMessages.defaults() }));
    ws.send(JSON.stringify({ type: "vote", fields: [], options, closesAt: now + 20 * 60_000, endsAt: now + 25 * 60_000 }));
    ws.onMessage(() => {});
  });
  await page.goto(`${ORIGIN}/`);
  await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
  await page.evaluate(async (box) => {
    const FM = (window as any).FM;
    FM.frameMath.guards = () => [box];
    await document.fonts.ready;
  }, ESTELITA);
  // The overlay reads the guards five times a second: a line on before the wrap is hidden by its next read.
  await page.waitForTimeout(1000);
}

test("#636 C6: with Estelita near the band and a 3-option vote, the band shows the options and is never empty over 3 s", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openScene(page);
  const samples: { t: number; on: boolean; text: string; box: { x: number; y: number; w: number; h: number } }[] = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const out: unknown[] = [];
        const stage = document.getElementById("stage")!.getBoundingClientRect();
        const strip = document.getElementById("strip")!;
        const started = performance.now();
        const sample = () => {
          const r = strip.getBoundingClientRect();
          const on = strip.classList.contains("on") && !strip.classList.contains("dodge");
          out.push({ t: performance.now() - started, on, text: document.getElementById("strip-text")!.textContent, box: { x: r.left - stage.left, y: r.top - stage.top, w: r.width, h: r.height } });
          if (performance.now() - started < 60_000) setTimeout(sample, 200);
          else resolve(out);
        };
        sample();
      }),
  );
  expect(samples.length).toBeGreaterThan(250);
  const overlaps = (a: typeof ESTELITA, b: typeof ESTELITA) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  let emptySince: number | null = null;
  let longest = 0;
  for (const s of samples) {
    if (s.on) {
      expect(overlaps(s.box, ESTELITA), `"${s.text}" covers Estelita at ${Math.round(s.t)} ms: ${JSON.stringify(s.box)}`).toBe(false);
      emptySince = null;
    } else {
      emptySince ??= s.t;
      longest = Math.max(longest, s.t - emptySince);
    }
  }
  expect(longest, "the longest stretch with no visible line, in ms").toBeLessThanOrEqual(3000);
  const voteLines = samples.filter((s) => s.on && ["[1]", "[2]", "[3]"].every((n) => s.text.includes(n)));
  expect(voteLines.length, "the band showed the options with their numbers").toBeGreaterThan(0);
});
