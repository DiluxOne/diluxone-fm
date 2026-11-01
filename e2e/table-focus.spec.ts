// Keyboard focus in the paged tables of Seguridad and Registros (#272, UX review F2, F3 and F5), with a real
// keyboard: the detail drawer keeps focus inside it until it closes, and Escape gives it back to the row.
// The records are seeded through the store's own API (e2e/helpers/records.mts): 120 rounds and 120 security
// events from today, so both tables have three pages of 50.
import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures";
import { ROOT, startStack, type Stack } from "./stack";

const HELPER = "e2e/helpers/records.mts";
const PAGES = [
  { name: "Seguridad", hash: "#/seguridad", table: "#security-table" },
  { name: "Registros", hash: "#/registros", table: "#rounds-table" },
];

let stack: Stack;

test.beforeAll(async () => {
  stack = await startStack("production", {}, (dataDir) => {
    execFileSync(process.execPath, [HELPER, "seed", dataDir, ...Array(120).fill("0")], { cwd: ROOT });
  });
});
test.afterAll(async () => stack?.stop());

async function open(page: Page, hash: string, table: string) {
  await page.goto(`${stack.controlUrl}/${hash}`);
  await expect(page.locator(`${table} tbody tr`).first()).toBeVisible();
}

// The row's keyboard control: the one Tab stop that opens its detail.
const rowControl = (page: Page, table: string) => page.locator(`${table} tbody tr`).first();

const focusInDrawer = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest(".drawer")));

for (const { name, hash, table } of PAGES) {
  test(`C1: ${name}: Tab and Shift+Tab ten times each never leave the open drawer; Escape goes back to the row`, async ({ page }) => {
    await open(page, hash, table);
    const control = rowControl(page, table);
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await focusInDrawer(page)).toBe(true);
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press(key);
        expect(await focusInDrawer(page), `${key} ${i + 1}`).toBe(true);
      }
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(control).toBeFocused();
  });
}
