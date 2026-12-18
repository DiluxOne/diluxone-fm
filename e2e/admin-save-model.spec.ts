// Administración's one save model (#527) in production: each settings card has a "Guardar" enabled only while it has
// changes, a save shows a toast and disables it again, leaving with unsaved changes asks first, the defaults show
// next to what differs and "Valores de fábrica" fills them, and the save toast's "Deshacer" saves the previous values
// back, audited like any change.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { consoleErrors, settings } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeEach(async () => {
  stack = await startStack("production");
});
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  await stack?.stop();
});

async function open(page: Page, route: string) {
  await page.goto(`${stack.controlUrl}/#/${route}`);
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  await page.waitForLoadState("networkidle");
  return section;
}
const toast = (page: Page) => page.locator("#toasts .toast").last();

test("C1: Bloques y pasadas (Música) and Retención (Datos y retención) save with their Guardar, enabled only while changed", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "musica");
  const blocks = section.locator("#blocks-save");
  const stored = (await settings(stack)).blocks.blockMinutes;
  await expect(blocks).toBeDisabled();
  await section.locator("#block-minutes").selectOption("45");
  await expect(blocks).toBeEnabled();
  expect((await settings(stack)).blocks.blockMinutes, "a change alone saves nothing").toBe(stored);
  await blocks.click();
  await expect(toast(page)).toContainText("Bloques guardados");
  await expect(blocks).toBeDisabled();
  await expect.poll(async () => (await settings(stack)).blocks.blockMinutes).toBe(45);

  section = await open(page, "datos");
  const retention = section.locator("#retention-save");
  await expect(retention).toBeDisabled();
  await section.locator("#ret-rounds").fill("90");
  await expect(retention).toBeEnabled();
  await retention.click();
  await expect(toast(page)).toContainText("Retención guardada");
  await expect(retention).toBeDisabled();
  await expect.poll(async () => (await settings(stack)).retention.roundsDays).toBe(90);
  expect(errors).toEqual([]);
});
