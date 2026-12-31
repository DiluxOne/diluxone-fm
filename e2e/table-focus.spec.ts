// Keyboard focus in the paged tables of Seguridad and Registros (#272, UX review F2, F3 and F5), with a real
// keyboard and the accessibility tree: each row is announced as a button that opens its detail, the detail
// drawer keeps focus inside it until it closes, Escape gives it back to the row's button, and a page change
// keeps focus on the pager.
// The records are seeded through the store's own API (e2e/helpers/records.mts): 60 rounds and 60 security
// events from today, so both tables have three pages of 25 (the control center's page size).
import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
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
    execFileSync(process.execPath, [HELPER, "seed", dataDir, ...Array(60).fill("0")], { cwd: ROOT });
  });
});
test.afterAll(async () => stack?.stop());

async function open(page: Page, hash: string, table: string) {
  await page.goto(`${stack.controlUrl}/${hash}`);
  await expect(page.locator(`${table} tbody tr`).first()).toBeVisible();
}

// The row's keyboard control: the one Tab stop that opens its detail.
const rowControl = (page: Page, table: string) => page.locator(`${table} tbody tr`).first().getByRole("button", { name: /^Ver detalle: / });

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

test("C2: Registros: Siguiente pressed with the keyboard shows page 2 and keeps focus on it in the pager", async ({ page }) => {
  await open(page, "#/registros", "#rounds-table");
  const pager = page.locator("#rounds-table .pager");
  await expect(pager).toContainText("Página 1 de 3");
  const next = pager.getByRole("button", { name: "Siguiente" });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(pager).toContainText("26–50 de 60");
  await expect(pager).toContainText("Página 2 de 3");
  await expect(next).toBeFocused();
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".pager")))).toBe(true);
});

for (const { name, hash, table } of PAGES) {
  test(`C3: ${name}: every row is announced as a button that opens its detail`, async ({ page }) => {
    await open(page, hash, table);
    const rows = page.locator(`${table} tbody tr`);
    const count = await rows.count();
    expect(count).toBe(25);
    for (let i = 0; i < count; i++) {
      const control = rows.nth(i).getByRole("button", { name: /^Ver detalle: \S/ });
      await expect(control, `row ${i + 1}`).toHaveCount(1);
      await expect(control).toHaveAttribute("aria-haspopup", "dialog");
    }
    // The first one's name is its first cell's text (the date and time).
    const first = await rows.first().locator("td").first().textContent();
    await expect(rowControl(page, table)).toHaveAccessibleName(`Ver detalle: ${first}`);
  });
}

// axe-core: no serious or critical issue on either page, with its rows and with a row's drawer open.
async function axe(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).exclude("iframe").analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
  expect(serious, label).toEqual([]);
}

for (const { name, hash, table } of PAGES) {
  test(`C4: ${name}: axe finds no serious issue with the rows nor with the drawer open`, async ({ page }) => {
    await open(page, hash, table);
    await axe(page, `${name} with rows`);
    await rowControl(page, table).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await axe(page, `${name} with the drawer open`);
  });
}

// #531 (A22, A23): "Ver detalle" shows its own focus ring in Seguridad and Registros, wide and with stacked rows.
for (const { name, hash, table } of PAGES) {
  for (const width of [1280, 900]) {
    test(`#531: ${name}: Ver detalle shows a visible focus ring at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, hash, table);
      const control = rowControl(page, table);
      await control.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      const ring = await control.evaluate((b) => {
        const s = getComputedStyle(b);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      expect(ring.style).toBe("solid");
      expect(ring.width).toBeGreaterThanOrEqual(2);
    });
  }
}
