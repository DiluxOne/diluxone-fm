// The public page as a landing page (#477), in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1. Above the fold at 1366×768 come the one sentence, the video and the 4 live numbers (C1); the header's
// switch picks light or dark, kept over a reload, and with no choice the system decides (C2); nothing scrolls
// sideways at 360 to 1908 px (C3); the dev site's feed (npm run dev:site) changes the 4 numbers live (C4); and the
// fonts and link colours are the blog's (C5).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test, expect } from "./fixtures";
import { load, startSite } from "./site-feed";

let site: Awaited<ReturnType<typeof startSite>>;

test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(async () => {
  await site?.close();
});

const STATS = ["#stat-now", "#stat-vote", "#stat-spend", "#stat-blocked"];

test("C1: at 1366×768 in light mode the sentence, the video, the live state and the 4 live numbers are inside the first viewport", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await load(page, site.base, 1366, true, 768);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  for (const sel of ["h1", ".video", "#live-status", ".cta-chat", ...STATS]) {
    const box = await page.locator(sel).boundingBox();
    expect(box, sel).not.toBeNull();
    expect(box!.y, `${sel} top`).toBeGreaterThanOrEqual(0);
    expect(box!.x, `${sel} left`).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, `${sel} bottom`).toBeLessThanOrEqual(768);
    expect(box!.x + box!.width, `${sel} right`).toBeLessThanOrEqual(1366);
  }
  await expect(page.locator("h1")).toHaveText("Una radio con IA: escribís en el chat de YouTube y la música cambia");
  await expect(page.locator("#live-status")).toContainText("En vivo");
  await expect(page.locator(".cta-chat")).toHaveAttribute("href", /^https:\/\/www\.youtube\.com\//);
});

test("#697: Cómo pedir música shows the genres and the vibes, and offers no change of speed", async ({ page }) => {
  await load(page, site.base, 1366, true, 768);
  const ask = page.locator("#ask");
  await expect(ask).toBeVisible();
  await expect(ask.locator(".ask-key")).toHaveText(["Género:", "Onda:"]);
  await expect(ask).toContainText("tranqui, arriba, de noche");
  await expect(ask).not.toContainText(/velocidad|rápido|lento/i);
});

const DARK_BG = "rgb(11, 11, 18)";
const bg = (page: import("./fixtures").Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("C2: with no choice the page follows prefers-color-scheme; picking dark in the header switches it and survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await load(page, site.base, 1366, false, 768);
  expect(await page.locator("html").getAttribute("data-theme"), "no choice made").toBeNull();
  expect(await bg(page), "the system's dark").toBe(DARK_BG);
  await expect(page.locator("#theme-toggle")).toHaveAttribute("aria-pressed", "true");

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("#theme-toggle")).toHaveAttribute("aria-pressed", "false");
  expect(await bg(page), "the system's light").not.toBe(DARK_BG);

  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#theme-toggle")).toHaveAttribute("aria-label", "Modo claro");
  expect(await bg(page), "picked dark on a light system").toBe(DARK_BG);
  expect(await page.evaluate(() => localStorage.getItem("dilofm-theme"))).toBe("dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#theme-toggle")).toHaveAttribute("aria-pressed", "true");
  expect(await bg(page), "the choice survives a reload").toBe(DARK_BG);

  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await bg(page)).not.toBe(DARK_BG);
});

for (const width of [360, 390, 768, 1366, 1908]) {
  test(`C3: at ${width} px with a live feed the page never scrolls sideways, and no element has a horizontal scrollbar`, async ({ page }) => {
    await load(page, site.base, width);
    await page.evaluate(() => document.fonts.ready);
    const got = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      // An element scrolls sideways when its content is wider than its box and its overflow-x lets it scroll.
      scrollers: [...document.querySelectorAll("body *")]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(el).overflowX))
        .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${el.className}`),
      outside: [...document.querySelectorAll("body *")]
        .filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().right > window.innerWidth + 1)
        .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}`),
    }));
    expect(got.scrollWidth, "the page's width").toBe(got.innerWidth);
    expect(got.scrollers, "elements with a horizontal scrollbar").toEqual([]);
    expect(got.outside, "elements past the right edge").toEqual([]);
  });
}

// The blog's link colours (pablodiloreto.com, measured on 2026-12-14).
const LINK: Record<string, string> = { light: "rgb(91, 33, 182)", dark: "rgb(167, 139, 250)" };

for (const scheme of ["light", "dark"] as const) {
  test(`C5: in ${scheme}, headings are Space Grotesk 700, body text Inter, both loaded, and links are the blog's colour`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await load(page, site.base, 1366, false, 768);
    await page.evaluate(() => document.fonts.ready);
    const got = await page.evaluate(() => {
      const css = (sel: string) => getComputedStyle(document.querySelector(sel)!);
      return {
        body: css("body").fontFamily,
        bodyWeight: css("body").fontWeight,
        h1: css("h1").fontFamily,
        h1Weight: css("h1").fontWeight,
        h2: css("#how h2").fontFamily,
        h2Weight: css("#how h2").fontWeight,
        link: css(".site-footer a").color,
        loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family.replace(/["']/g, "")} ${f.weight}`),
      };
    });
    expect(got.body).toMatch(/^"?Inter"?,/);
    expect(got.bodyWeight).toBe("400");
    for (const [family, weight] of [[got.h1, got.h1Weight], [got.h2, got.h2Weight]]) {
      expect(family).toMatch(/^"?Space Grotesk"?,/);
      expect(weight).toBe("700");
    }
    expect(got.link).toBe(LINK[scheme]);
    for (const face of ["Inter 400", "Space Grotesk 700"]) expect(got.loaded).toContain(face);
  });
}

test("C5: a dark theme picked on a light system gives the dark link colour, and light on a dark system the light one", async ({ page }) => {
  for (const [system, picked] of [["light", "dark"], ["dark", "light"]] as const) {
    await page.emulateMedia({ colorScheme: system });
    await load(page, site.base, 1366, false, 768);
    await page.evaluate((t) => localStorage.setItem("dilofm-theme", t), picked);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", picked);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".site-footer a")!).color)).toBe(LINK[picked]);
    await page.evaluate(() => localStorage.removeItem("dilofm-theme"));
  }
});

// The dev site (scripts/dev-site.mjs, what `npm run dev:site` runs) in a temp dir on a free port, and a signed push to
// its /ingest as the radio's feed sends it (site/ingest.mjs).
async function devSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dilofm-e2e-dev-site-"));
  const { startDevSite } = await import(pathToFileURL(path.join(__dirname, "..", "scripts", "dev-site.mjs")).href);
  const { signature } = await import(pathToFileURL(path.join(__dirname, "..", "site", "ingest.mjs")).href);
  const dev = await startDevSite({ dir, port: 0, log: () => {} });
  let seq = 0;
  const push = async (type: string, data: unknown) => {
    const body = JSON.stringify({ v: 1, messages: [{ v: 1, type, at: Date.now(), seq: ++seq, data }] });
    const ts = String(Date.now());
    const r = await fetch(`http://127.0.0.1:${dev.port}/ingest`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${dev.token}`, "X-FM-Timestamp": ts, "X-FM-Signature": signature(dev.token, ts, body) }, body });
    expect(r.status, `${type} accepted`).toBe(202);
  };
  return {
    base: `http://127.0.0.1:${dev.port}/`,
    push,
    close: async () => {
      await dev.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("C4: the dev site's feed changes the 4 live numbers without a reload, each with its freshness", async ({ page }) => {
  const dev = await devSite();
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(dev.base);
    const value = (id: string) => page.locator(`#${id} .stat-value`);
    const age = (id: string) => page.locator(`#${id} .stat-age`);
    // The socket is open once the empty snapshot has painted the blocked count.
    await expect(value("stat-blocked")).toHaveText("0");
    const navigations: string[] = [];
    page.on("framenavigated", (f) => navigations.push(f.url()));

    await dev.push("block", { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 });
    await expect(value("stat-now")).toHaveText("cumbia villera · de noche");
    await dev.push("vote", { fields: [{ field: "music.genre", onAir: { value: "cumbia/villera", label: "cumbia villera" }, values: [{ value: "reggae", label: "reggae", count: 5 }, { value: "jazz", label: "jazz", count: 2 }] }] });
    await expect(value("stat-vote")).toHaveText("reggae · 5 votos");
    await dev.push("spend", { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 });
    await expect(value("stat-spend")).toHaveText("US$ 0,50 de US$ 2,00");
    await dev.push("blocked", { kinds: { link: 2, injection: 1, impersonation: 0, abuse: 0 } });
    await expect(value("stat-blocked")).toHaveText("3");
    for (const id of ["stat-now", "stat-vote", "stat-spend", "stat-blocked"]) await expect(age(id)).toHaveText(/^hace \d+ s$/);

    await dev.push("vote", { fields: [{ field: "music.genre", onAir: { value: "cumbia/villera", label: "cumbia villera" }, values: [{ value: "reggae", label: "reggae", count: 5 }, { value: "jazz", label: "jazz", count: 7 }] }] });
    await expect(value("stat-vote")).toHaveText("jazz · 7 votos");
    expect(navigations, "no reload").toEqual([]);
  } finally {
    await dev.close();
  }
});
