// The public page as a landing page (#477), in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1. Above the fold at 1366×768 come the one sentence, the video and the 4 live numbers.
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
