// The "Secciones" menu at a phone size (390×844), in both modes: closed, it is out of the Tab order and the
// accessibility tree; "Menú" opens it on its first link, and closing it brings focus back to "Menú" (#242).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Mode, type Stack } from "./stack";

const PHONE = { width: 390, height: 844 };

// Whether the focused element is inside the "Secciones" menu (`#sidebar`).
const focusInMenu = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest("#sidebar")));

for (const mode of ["production", "development"] as Mode[]) {
  test.describe(`phone menu · ${mode}`, () => {
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode);
    });
    test.afterAll(async () => stack?.stop());

    async function home(browser: import("@playwright/test").Browser) {
      const context = await browser.newContext({ viewport: PHONE });
      const page = await context.newPage();
      await page.goto(`${stack.controlUrl}/#/inicio`);
      await expect(page.getByRole("main")).toBeVisible();
      return { context, page };
    }

    test("C1: Tab from Menú with the menu closed never lands on a link of the menu", async ({ browser }) => {
      const { context, page } = await home(browser);
      const menu = page.getByRole("button", { name: "Menú" });
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      const links = await page.locator("#sidebar a").count();
      expect(links).toBeGreaterThan(3);
      await menu.focus();
      for (let i = 0; i < links + 3; i++) {
        await page.keyboard.press("Tab");
        expect(await focusInMenu(page), `Tab ${i + 1} from Menú`).toBe(false);
      }
      await context.close();
    });

    test("C2: closed, the menu's links are not in the accessibility tree; opened, they are back", async ({ browser }) => {
      const { context, page } = await home(browser);
      const total = await page.locator("#sidebar a").count();
      const links = page.locator("#sidebar").getByRole("link");
      await expect(links).toHaveCount(0);
      expect(await page.getByRole("navigation", { name: "Secciones" }).count()).toBe(0);
      expect(await page.locator("body").ariaSnapshot()).not.toContain('navigation "Secciones"');
      await page.getByRole("button", { name: "Menú" }).click();
      await expect(links).toHaveCount(total);
      await expect(page.getByRole("navigation", { name: "Secciones" }).getByRole("link")).toHaveCount(total);
      expect(await page.locator("body").ariaSnapshot()).toContain('navigation "Secciones"');
      await context.close();
    });

    test("C3: Menú opens the menu on its first link, and closing it brings focus back to Menú", async ({ browser }) => {
      const { context, page } = await home(browser);
      const menu = page.getByRole("button", { name: "Menú" });
      const first = page.locator("#sidebar a").first();
      await menu.click();
      await expect(first).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeFocused();
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      await page.keyboard.press("Enter");
      await expect(first).toBeFocused();
      await menu.click();
      await expect(menu).toBeFocused();
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      // Navigating from the menu still takes focus to the page's content.
      await menu.click();
      await page.locator("#sidebar a").nth(1).click();
      await expect(page.locator("#content")).toBeFocused();
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      await context.close();
    });
  });
}
