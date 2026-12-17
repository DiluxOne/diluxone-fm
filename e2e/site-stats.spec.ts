// The public page's numbers you can click (#491), in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1, fed site-feed.ts's fixed snapshot. Each of the 4 live numbers opens the tab that holds its detail with
// that section in view and in the URL hash (C1).
import { test, expect } from "./fixtures";
import { load, startSite } from "./site-feed";

let site: Awaited<ReturnType<typeof startSite>>;

test.beforeAll(async () => {
  site = await startSite();
});
test.afterAll(async () => {
  await site?.close();
});

const LINKS = [
  ["stat-now", "block", "music"],
  ["stat-vote", "vote", "music"],
  ["stat-spend", "spend", "ai"],
  ["stat-blocked", "blocked", "ai"],
] as const;

test("C1: clicking each of the 4 live numbers opens its tab with the section in view and in the hash", async ({ page }) => {
  await load(page, site.base, 1366, true, 768);
  for (const [tile, section, holder] of LINKS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole("tab", { name: "Cómo funciona" }).click();
    await expect(page.locator(`#${tile} .stat-more`)).toHaveText("Ver más");
    // The whole tile is the link (the link's ::after covers it): a click in its middle follows it.
    await page.locator(`#${tile}`).click();
    await expect(page.locator(`#${holder}`), tile).toBeVisible();
    await expect(page.locator(`#tab-${holder}`)).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(new RegExp(`#${section}$`));
    await expect(page.locator(`#${section}`)).toBeInViewport();
    await expect(page.locator(`#${section}-title`)).toBeFocused();
  }
});

test("C1: on a phone the 'Ver más' link takes the keyboard, and Enter opens its section", async ({ page }) => {
  await load(page, site.base, 390, true, 844);
  await page.locator("#stat-blocked .stat-more").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#ai")).toBeVisible();
  await expect(page).toHaveURL(/#blocked$/);
  await expect(page.locator("#blocked")).toBeInViewport();
});
