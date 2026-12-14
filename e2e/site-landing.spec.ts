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
