// The public page's tabs (#417), measured in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1, no controller or stack. At 360, 768, 1280 and 1920 px wide, with a live feed and every tab open in
// turn, only the open panel shows, full width, and the page never scrolls sideways (the tab bar scrolls inside
// itself); the arrow keys move between tabs; "Cómo funciona" reads in one column on a phone.
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "./fixtures";

type Layout = { main: { left: number; right: number }; shown: { id: string; left: number; right: number }[]; scrollWidth: number; innerWidth: number; list: { scrollWidth: number; clientWidth: number } };

let server: Server;
let base = "";

test.beforeAll(async () => {
  // The site is plain ESM (site/package.json): loaded at run time, not through the spec's transform.
  const { createSite } = await import(pathToFileURL(path.join(__dirname, "..", "site", "server.mjs")).href);
  server = createSite({ token: "e2e-site-layout-token-0123456789abcdef", log: () => {} });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

// What a running radio's /live socket sends first (shapes as in tests/site-render.test.js): the last 10 passes, a
// vote, the block, the blocked attacks, the spend and a few beach lines, so the panels are as tall as on air.
const AT = Date.UTC(2026, 11, 6, 15, 30);
const PASS = {
  pass: 12, skipped: null, messages: 6, accepted: 4, dropped: 1, greetings: 1, byCode: 4, toClaude: 0, called: false, capped: false, fallback: false,
  changes: [{ field: "scene.waves", value: "up", label: "más olas", votes: 3 }],
  decision: { waves: 0.7, estelita: "chasing_foam", genre: "cumbia", style: null, vibe: "upbeat", bpm: 100 },
  brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
};
const DAILY = { date: "2026-12-06", passes: 40, genres: { cumbia: 9, "cumbia/villera": 2 }, vibes: { night: 3 }, genreMinutes: { bossa: 120 }, blocked: { link: 2, injection: 1, impersonation: 0, abuse: 1 }, tokens: { input: 12000, output: 800 }, costUsd: 0.12 };
const SNAPSHOT = {
  v: 1,
  type: "snapshot",
  data: {
    vote: { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }, { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] }] },
    passes: Array.from({ length: 10 }, (_, i) => ({ at: AT - i * 300_000, pass: { ...PASS, pass: 12 - i } })),
    block: { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 },
    blocked24h: { link: 2, injection: 1, impersonation: 0, abuse: 0 },
    spend: { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 },
    brain: { status: "on", reason: null },
    weather: null,
    today: DAILY,
    days: [DAILY],
    beach: Array.from({ length: 8 }, (_, i) => ({ at: AT - i * 60_000, kind: i % 2 ? "bark" : "fisherman", text: i % 2 ? "Estelita ladró" : "Llega un pescador al muelle" })),
    updatedAt: AT,
  },
};

const IDS = ["how", "beach", "vote", "passes", "block", "spend", "blocked", "daily"];

async function load(page: Page, width: number, live: boolean, hash = "") {
  if (live) await page.routeWebSocket("**/live", (ws) => ws.send(JSON.stringify(SNAPSHOT)));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(base + hash);
  if (live) await expect(page.locator("#passes-body li")).toHaveCount(10);
}

function measure(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const main = document.querySelector("main")!;
    const style = getComputedStyle(main);
    const rect = main.getBoundingClientRect();
    const list = document.querySelector('[role="tablist"]')!;
    const shown = [...document.querySelectorAll('[role="tabpanel"]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ id: el.id, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
    return {
      main: { left: rect.left + parseFloat(style.paddingLeft), right: rect.right - parseFloat(style.paddingRight) },
      shown,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      list: { scrollWidth: list.scrollWidth, clientWidth: list.clientWidth },
    };
  });
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

for (const width of [360, 768, 1280, 1920]) {
  test(`C5: at ${width} px with a live feed, every tab shows only its panel, full width, with no sideways page scroll`, async ({ page }) => {
    await load(page, width, true);
    for (const id of IDS) {
      await page.locator(`#tab-${id}`).click();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      const { main, shown, scrollWidth, innerWidth } = await measure(page);
      expect(shown.map((s) => s.id), `the open panels with ${id} chosen`).toEqual([id]);
      expect(near(shown[0].left, main.left) && near(shown[0].right, main.right), `#${id} spans ${shown[0].left}–${shown[0].right}, main ${main.left}–${main.right}`).toBe(true);
      expect(scrollWidth, `the page's width with #${id} open`).toBeLessThanOrEqual(innerWidth);
    }
  });
}

test("C5: at 360 px the tab bar scrolls inside itself and Cómo funciona reads in one column", async ({ page }) => {
  await load(page, 360, false);
  const { list, scrollWidth, innerWidth } = await measure(page);
  expect(list.scrollWidth, "the tabs are wider than the bar").toBeGreaterThan(list.clientWidth);
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
  expect(["auto", "1"]).toContain(await page.locator("#how").evaluate((el) => getComputedStyle(el).columnCount));
});

test("C5: at 1920 px Cómo funciona flows in more than one column", async ({ page }) => {
  await load(page, 1920, false);
  expect(Number(await page.locator("#how").evaluate((el) => getComputedStyle(el).columnCount))).toBeGreaterThan(1);
});

test("C4: in Chromium the right arrow moves focus and selection to the next tab; a reload keeps it (C2)", async ({ page }) => {
  await load(page, 1280, false);
  await page.locator("#tab-how").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#tab-beach")).toBeFocused();
  await expect(page.locator("#tab-beach")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#beach")).toBeVisible();
  await expect(page.locator("#how")).toBeHidden();
  await page.reload();
  await expect(page.locator("#tab-beach")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#how")).toBeHidden();
});

// #445: the blog's look. The computed fonts and accents, and every font and stylesheet the page asks for comes from
// the site's own origin.
const VIOLETS: Record<string, string> = { light: "rgb(124, 58, 237)", dark: "rgb(167, 139, 250)" };

for (const scheme of ["light", "dark"] as const) {
  test(`C1: in ${scheme}, headings are Space Grotesk, text is Inter, both loaded, and the accent is the blog's violet`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await load(page, 1280, false);
    await page.evaluate(() => document.fonts.ready);
    const got = await page.evaluate(() => ({
      body: getComputedStyle(document.body).fontFamily,
      h1: getComputedStyle(document.querySelector("h1")!).fontFamily,
      h2: getComputedStyle(document.querySelector("#how h2")!).fontFamily,
      selected: getComputedStyle(document.querySelector('[role="tab"][aria-selected="true"]')!).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().toUpperCase(),
      loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family.replace(/["']/g, "")} ${f.weight}`),
    }));
    expect(got.body).toMatch(/^"?Inter"?,/);
    expect(got.h1).toMatch(/^"?Space Grotesk"?,/);
    expect(got.h2).toMatch(/^"?Space Grotesk"?,/);
    expect(got.selected).toBe(VIOLETS[scheme]);
    expect(got.accent).toBe(scheme === "light" ? "#7C3AED" : "#A78BFA");
    for (const face of ["Inter 400", "Space Grotesk 700"]) expect(got.loaded).toContain(face);
  });
}

test("C2: every font and stylesheet request comes from the site's own origin", async ({ page }) => {
  const requests: { type: string; url: string }[] = [];
  page.on("request", (r) => requests.push({ type: r.resourceType(), url: r.url() }));
  await load(page, 1280, false);
  await page.evaluate(() => document.fonts.ready);
  const origin = new URL(base).origin;
  const assets = requests.filter((r) => r.type === "font" || r.type === "stylesheet");
  expect(assets.filter((r) => r.type === "font").length, "the fonts load").toBeGreaterThanOrEqual(2);
  expect(assets.filter((r) => r.type === "stylesheet").length).toBe(1);
  for (const r of assets) expect(new URL(r.url).origin, r.url).toBe(origin);
});

test("C3: at 360 px the page never scrolls sideways, the tabs scroll inside their bar and the header fits", async ({ page }) => {
  await load(page, 360, true);
  const got = await page.evaluate(() => {
    const list = document.querySelector('[role="tablist"]')!;
    const link = document.querySelector(".site-header a")!.getBoundingClientRect();
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, list: { scrollWidth: list.scrollWidth, clientWidth: list.clientWidth }, link: { left: link.left, right: link.right } };
  });
  expect(got.scrollWidth).toBeLessThanOrEqual(got.innerWidth);
  expect(got.list.scrollWidth, "the tabs are wider than their bar").toBeGreaterThan(got.list.clientWidth);
  expect(got.link.left).toBeGreaterThanOrEqual(0);
  expect(got.link.right).toBeLessThanOrEqual(got.innerWidth);
});

// The WCAG 2.x contrast of two computed rgb() colours.
function ratio(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const scheme of ["light", "dark"] as const) {
  test(`C4: in ${scheme}, the computed text and control colours pass WCAG AA`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await load(page, 1280, false);
    const c = await page.evaluate(() => {
      const css = (sel: string) => getComputedStyle(document.querySelector(sel)!);
      return {
        bg: css("body").backgroundColor,
        text: css("body").color,
        card: css("#how").backgroundColor,
        cardText: css("#how p").color,
        tag: css(".tag").color,
        link: css(".blog-link").color,
        live: css(".live").color,
        liveBg: css(".live").backgroundColor,
        tab: css('[role="tab"][aria-selected="false"]').color,
        tabBg: css('[role="tab"][aria-selected="false"]').backgroundColor,
        tabBorder: css('[role="tab"][aria-selected="false"]').borderTopColor,
        selected: css('[role="tab"][aria-selected="true"]').color,
        selectedBg: css('[role="tab"][aria-selected="true"]').backgroundColor,
        footer: css(".site-footer").color,
        footerLink: css(".site-footer a").color,
      };
    });
    const pairs: [string, string, number, string][] = [
      [c.text, c.bg, 4.5, "text on the page"],
      [c.cardText, c.card, 4.5, "text on a card"],
      [c.tag, c.bg, 4.5, "the tag line"],
      [c.link, c.bg, 4.5, "the blog link"],
      [c.live, c.liveBg, 4.5, "the live state"],
      [c.tab, c.tabBg, 4.5, "a tab"],
      [c.selected, c.selectedBg, 4.5, "the selected tab"],
      [c.footer, c.bg, 4.5, "the footer"],
      [c.footerLink, c.bg, 4.5, "the footer's link"],
      [c.tabBorder, c.bg, 3, "a tab's border"],
    ];
    for (const [fg, bg, min, what] of pairs) expect(ratio(fg, bg), `${scheme}: ${what}, ${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
    expect(c.bg).toBe(scheme === "light" ? "rgb(244, 242, 236)" : "rgb(11, 11, 18)");
  });
}

// C6 is Dilo's review against pablodiloreto.com: these are the phone and desktop screenshots, light and dark, with a
// live feed, attached to the test (and in its output folder) for the pull request.
for (const scheme of ["light", "dark"] as const) {
  for (const [name, width] of [["phone", 360], ["desktop", 1280]] as const) {
    test(`C6: the ${name} screenshot in ${scheme}, for review against the blog`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await load(page, width, true);
      await page.evaluate(() => document.fonts.ready);
      const file = testInfo.outputPath(`site-${name}-${scheme}.png`);
      const shot = await page.screenshot({ path: file, fullPage: true });
      expect(shot.length).toBeGreaterThan(10_000);
      await testInfo.attach(`site-${name}-${scheme}`, { path: file, contentType: "image/png" });
    });
  }
}
