// The bottom strip shows every message whole (#318), rendered: the scene's own index.html and styles.css in Chromium
// at 1280×720 with the real Figtree font. The scene's scripts are left out (served empty) so nothing else writes in
// the strip while each text is put in it the way scene/overlay.js does (textContent, with the block's countdown on
// the right). For each text it checks that nothing is cut, how many lines it takes, and where the strip sits.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack } from "./stack";

const ROOT = path.join(__dirname, "..");
const SCENE = path.join(ROOT, "scene");
const ORIGIN = "http://scene.e2e";
const stripMessages = require("../scene/strip-messages.js");

const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".woff2": "font/woff2" };
const COUNTDOWN = "la música cambia en 29:59";

async function openScene(page: Page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = path.join(SCENE, new URL(route.request().url()).pathname.replace(/^\/+/, "") || "index.html");
    if (!file.startsWith(SCENE + path.sep) || !fs.existsSync(file) || file.endsWith(".js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
  });
  await page.goto(`${ORIGIN}/`);
  // What main.js does at 1280×720 (scale 1), and no transition so the box is where it ends.
  await page.addStyleTag({ content: "#stage { transform: translate(-50%, -50%); } .strip { transition: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
}

type Shown = { scrollW: number; clientW: number; scrollH: number; clientH: number; ellipsis: string; lineHeight: number; left: number; right: number; top: number; bottom: number; textRight: number; font: boolean };

async function show(page: Page, text: string, kind: string): Promise<Shown> {
  return page.evaluate(
    async ([text, kind, countdown]) => {
      const strip = document.getElementById("strip")!;
      const t = document.getElementById("strip-text")!;
      t.textContent = text;
      document.getElementById("strip-extra")!.textContent = countdown;
      strip.className = `strip on ${kind}`;
      await document.fonts.ready;
      const stage = document.getElementById("stage")!.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      const css = getComputedStyle(t);
      return {
        scrollW: t.scrollWidth, clientW: t.clientWidth, scrollH: t.scrollHeight, clientH: t.clientHeight,
        ellipsis: css.textOverflow, lineHeight: parseFloat(getComputedStyle(strip).lineHeight),
        left: box.left - stage.left, right: box.right - stage.left, top: box.top - stage.top, bottom: box.bottom - stage.top,
        textRight: Math.max(t.getBoundingClientRect().right, t.getBoundingClientRect().left + t.scrollWidth) - stage.left,
        font: document.fonts.check(`600 24px Figtree`),
      };
    },
    [text, kind, COUNTDOWN] as const,
  );
}

function wholeIn(shown: Shown, text: string, lines: number) {
  expect(shown.font, "Figtree is loaded").toBe(true);
  expect(shown.scrollW, `${text}: not cut sideways`).toBeLessThanOrEqual(shown.clientW);
  expect(shown.scrollH, `${text}: not cut below`).toBeLessThanOrEqual(shown.clientH);
  expect(shown.ellipsis, `${text}: no ellipsis`).not.toBe("ellipsis");
  expect(Math.round(shown.clientH / shown.lineHeight), `${text}: lines`).toBeLessThanOrEqual(lines);
}

// At #373's 24px the AI disclosure takes two lines; the others are short enough for one.
test("C1: every default message shows whole, in at most two lines, at 1280×720", async ({ page }) => {
  await openScene(page);
  const kinds: Record<string, string> = { ai: "tip", tips: "tip", nap: "nap" };
  for (const item of stripMessages.defaults()) {
    for (const text of item.texts) wholeIn(await show(page, text, kinds[item.kind]), text, item.kind === "ai" ? 2 : 1);
  }
});

test("C2: a custom message at the form's maximum length shows whole, in at most two lines", async ({ page }) => {
  await openScene(page);
  const max = stripMessages.LIMITS.textMax;
  const texts = [
    "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar esta noche en la playa",
    "¡Hola, Córdoba, Rosario y Montevideo! Estelita les manda un lengüetazo; pedile que juegue, que corra o que mire el mar",
  ].map((t) => t.padEnd(max, ".").slice(0, max));
  for (const text of texts) {
    expect(text.length).toBe(max);
    // A message from the control center rotates as a tip, and the nap note's weight is the heavier one: try both.
    for (const kind of ["tip", "nap"]) wholeIn(await show(page, text, kind), text, 2);
  }
});

test("C3: whatever it shows, the strip stays in the bottom-left corner, within the left two thirds", async ({ page }) => {
  await openScene(page);
  const max = stripMessages.LIMITS.textMax;
  const texts = [
    ...stripMessages.defaults().flatMap((m: { texts: string[] }) => m.texts),
    "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar".padEnd(max, ".").slice(0, max),
    // One long word: it must wrap inside the box, never push it past the corner.
    "Saludos".padEnd(max, "o"),
  ];
  for (const text of texts) {
    const shown = await show(page, text, "tip");
    expect(shown.scrollW, `${text}: not cut sideways`).toBeLessThanOrEqual(shown.clientW);
    expect(shown.left, `${text}: left`).toBeGreaterThanOrEqual(0);
    expect(shown.right, `${text}: right edge`).toBeLessThanOrEqual(853);
    expect(shown.textRight, `${text}: the text stays inside the strip`).toBeLessThanOrEqual(shown.right);
    expect(shown.top, `${text}: bottom half`).toBeGreaterThanOrEqual(360);
    expect(shown.bottom, `${text}: on screen`).toBeLessThanOrEqual(720);
  }
});

// #501: a library track's "Suena:" line carries its name after the template; the longest template with a name at its
// 40-character maximum still shows whole, in at most two lines, inside the strip's corner.
test("C4: the playing line with a library track's name shows whole", async ({ page }) => {
  await openScene(page);
  const named = stripMessages.playingText({ genre: "pop", vibe: "chill" }, "Brisa en la rambla");
  expect(named).toMatch(/^Suena: \S+ tranqui · Brisa en la rambla$/i);
  const longest = stripMessages.playingText({ genre: "cumbia", style: "santafesina", vibe: "night" }, "Médanos de la medianoche al sur del muelle".slice(0, 40));
  for (const text of [named, longest]) {
    const shown = await show(page, text, "playing");
    wholeIn(shown, text, 2);
    expect(shown.right, `${text}: right edge`).toBeLessThanOrEqual(853);
    expect(await page.locator("#strip-text").textContent()).toBe(text);
  }
});

// #530 C1: an invitation to greet saved in Mensajes en pantalla ("Invitaciones a saludar") reaches the live scene from
// the controller and shows as the bubble at the bottom right with its text, first at `firstSec` and then every
// `everySec`, for `showSec`. The scene runs on a paused fake clock moved one second at a time.
test("C1 (#530): a saved invitation shows with its text at its frequency", async ({ browser }) => {
  const text = "Saludá a Estelita y contanos desde dónde mirás";
  const items = stripMessages.defaults().map((m: any) => (m.kind === "invite" ? { ...m, texts: [text], firstSec: 20, everySec: 60, showSec: 10, quietSec: 0 } : m));
  const stack = await startStack("production", { screenMessages: { items } });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.clock.install();
    // Headless audio under a fake clock looks silent to the music watchdog, whose last step reloads the page: a fresh
    // reload stamp (scene/main.js) keeps it from reloading for the 100 s this test moves the clock.
    await page.addInitScript(() => sessionStorage.setItem("fm.musicReload", String(Date.now())));
    await page.goto(stack.sceneUrl);
    await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
    // The controller sends its list right after the scene's hello; a moment for it to arrive, then time stops.
    await page.waitForTimeout(1000);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const seconds: (string | null)[] = [];
    for (let s = 0; s < 100; s++) {
      await page.clock.fastForward(1000);
      seconds.push(await page.evaluate(() => {
        const node = document.querySelector("#greetings .bubble.cta:not(.out)");
        return node ? node.textContent : null;
      }));
    }
    const shown = seconds.flatMap((t, s) => (t && !seconds[s - 1] ? [s] : []));
    expect(seconds.filter(Boolean).every((t) => t === text), "the saved text, never the factory phrases").toBe(true);
    expect(shown.length, `invitations at ${shown}`).toBe(2);
    expect(shown[0], "the first one near firstSec").toBeLessThanOrEqual(22);
    expect(shown[1] - shown[0], "then every everySec").toBeGreaterThanOrEqual(59);
    expect(shown[1] - shown[0], "then every everySec").toBeLessThanOrEqual(61);
    const lasted = seconds.slice(shown[0]).findIndex((t) => !t);
    expect(lasted, "each one for showSec").toBeGreaterThanOrEqual(9);
    expect(lasted, "each one for showSec").toBeLessThanOrEqual(11);
  } finally {
    await page.close();
    await stack.stop();
  }
});
