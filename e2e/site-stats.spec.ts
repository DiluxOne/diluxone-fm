// The public page's numbers you can click (#491), in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1, fed site-feed.ts's fixed snapshot. Each of the 4 live numbers opens the tab that holds its detail with
// that section in view and in the URL hash (C1); "Hoy"'s charts open a bar's detail with the mouse and the keyboard,
// one at a time, and Escape closes it (C3).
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

const chart = (page: import("./fixtures").Page, title: string) => page.locator("#history figure").filter({ has: page.locator("figcaption", { hasText: title }) });

test("C3: with the mouse, a bar opens its detail, another bar moves it, a second click and Escape close it", async ({ page }) => {
  await load(page, site.base, 1366, true, 768);
  await page.getByRole("tab", { name: "Hoy" }).click();
  const minutes = chart(page, "Minutos al aire por género");
  const passes = chart(page, "Pasadas por día");
  await expect(minutes.locator(".hbar")).toHaveCount(7);
  await expect(passes.locator(".hbar")).toHaveCount(7);
  const lofi = minutes.locator(".hbar").first();
  await expect(lofi).toHaveText("lofi · 300 min");
  await lofi.click();
  await expect(lofi).toHaveAttribute("aria-expanded", "true");
  const detail = minutes.locator(".bar-detail");
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Minutos al aire: 300");
  await expect(detail).toContainText("Votos del chat: 0");

  const today = passes.locator(".hbar").first();
  await today.click();
  await expect(detail, "one detail open at a time").toBeHidden();
  await expect(passes.locator(".bar-detail")).toContainText("Pasadas: 40");
  await expect(passes.locator(".bar-detail")).toContainText("Tokens: 12.000 de entrada · 800 de salida");
  await today.click();
  await expect(passes.locator(".bar-detail")).toBeHidden();
  await expect(today).toHaveAttribute("aria-expanded", "false");

  await today.click();
  await page.keyboard.press("Escape");
  await expect(passes.locator(".bar-detail")).toBeHidden();
  await expect(today).toBeFocused();
});

test("C3: with the keyboard, Enter on a focused bar opens its detail and Escape closes it, keeping the focus on the bar", async ({ page }) => {
  await load(page, site.base, 390, true, 844);
  await page.getByRole("tab", { name: "Hoy" }).click();
  const attacks = chart(page, "Ataques bloqueados por día");
  const day = attacks.locator(".hbar").nth(2);
  await expect(day).toHaveText(/^vie 4\/12 · 4 \(manipulación 3 · imitación 1\)$/);
  await day.focus();
  await page.keyboard.press("Enter");
  await expect(day).toHaveAttribute("aria-expanded", "true");
  await expect(attacks.locator(".bar-detail")).toContainText("Ataques bloqueados: 4");
  await expect(attacks.locator(".bar-detail")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(attacks.locator(".bar-detail")).toBeHidden();
  await expect(day).toBeFocused();
  await page.keyboard.press("Space");
  await expect(day, "Space opens it too").toHaveAttribute("aria-expanded", "true");
});
