// Administración's one save model (#527) in production: each settings card has a "Guardar" enabled only while it has
// changes, a save shows a toast and disables it again, leaving with unsaved changes asks first, the defaults show
// next to what differs and "Valores de fábrica" fills them, and the save toast's "Deshacer" saves the previous values
// back, audited like any change.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, settings } from "./helpers/admin";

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

test("C2: leaving a page with unsaved changes asks first, by the menu and by reloading", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "datos");
  const dialogs: string[] = [];
  let accept = false;
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type());
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await section.locator("#ret-rounds").fill("91");

  // The menu: "Cancelar" stays on the page with the draft, on its own history entry (the link's step taken back,
  // never a copy of the page pushed over it); confirming leaves it.
  const entry = await page.evaluate(() => history.state);
  expect(entry).toEqual({ fmAt: expect.any(Number) });
  await page.locator('#sidebar a[data-page="inicio"]').click();
  await expect.poll(() => dialogs).toEqual(["confirm"]);
  await expect(page).toHaveURL(/#\/datos$/);
  await expect.poll(() => page.evaluate(() => history.state)).toEqual(entry);
  await expect(section).toBeVisible();
  await expect(section.locator("#ret-rounds")).toHaveValue("91");
  accept = true;
  await page.locator('#sidebar a[data-page="inicio"]').click();
  await expect(page.locator('section.page[data-page="inicio"]')).toBeVisible();
  expect(dialogs).toEqual(["confirm", "confirm"]);
  expect((await settings(stack)).retention.roundsDays, "leaving saved nothing").not.toBe(91);

  // Back with nothing unsaved: no question. Then a change, and a reload asks through the browser's own dialog.
  const again = await open(page, "datos");
  await expect(again.locator("#ret-rounds")).not.toHaveValue("91");
  await again.locator("#ret-rounds").fill("92");
  await page.reload();
  await expect.poll(() => dialogs).toEqual(["confirm", "confirm", "beforeunload"]);
  await expect(page.locator('section.page[data-page="datos"]')).toBeVisible();
  expect((await settings(stack)).retention.roundsDays).not.toBe(92);
  expect(errors).toEqual([]);
});

test("C3: a changed setting shows its factory value, and every card's Valores de fábrica fills its defaults without saving", async ({ page }) => {
  const errors = consoleErrors(page);
  page.on("dialog", (dialog) => dialog.accept()); // leaving pages the defaults filled
  let section = await open(page, "musica");
  const hint = section.locator('[data-factory-for="block-minutes"]');
  await section.locator("#block-minutes").selectOption("45");
  await section.locator("#blocks-save").click();
  await expect(toast(page)).toContainText("Bloques guardados");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("de fábrica: 30 minutos (al aire)");
  // Only where the saved value differs: the pass shows one exactly when it is not the factory 5 minutes.
  const pass = section.locator('[data-factory-for="pass-minutes"]');
  if ((await settings(stack)).blocks.passMinutes === 5) await expect(pass).toBeHidden();
  else await expect(pass).toHaveText("de fábrica: 5 minutos (al aire)");
  await page.reload();
  section = page.locator('section.page[data-page="musica"]');
  await expect(section.locator('[data-factory-for="block-minutes"]')).toHaveText("de fábrica: 30 minutos (al aire)");

  // Valores de fábrica: the card holds 30 again, to save or leave; nothing is stored yet.
  await section.locator("#blocks-defaults").click();
  await expect(section.locator("#block-minutes")).toHaveValue("30");
  await expect(section.locator("#blocks-save")).toBeEnabled();
  const stored = await settings(stack);
  expect(stored.blocks.blockMinutes).toBe(45);

  // Every other card's button fills, and saves nothing either.
  const buttons: Record<string, string[]> = {
    musica: ["#ann-defaults", "#admin-music-defaults", "#admin-audio-defaults"],
    claude: ["#schedule-defaults", "#budget-defaults"],
    "al-aire": ["#screen-defaults", "#sm-reset"],
    chat: ["#replies-defaults", "#moderation-defaults"],
    datos: ["#retention-defaults", "#review-defaults"],
  };
  for (const [route, ids] of Object.entries(buttons)) {
    section = await open(page, route);
    for (const id of ids) {
      await expect(section.locator(id)).toHaveText("Valores de fábrica");
      await section.locator(id).click();
    }
  }
  await page.waitForLoadState("networkidle");
  expect(await settings(stack), "Valores de fábrica saves nothing").toEqual(stored);
  expect(errors).toEqual([]);
});

test("C4: Deshacer on the save toast saves the previous values back, kept after a reload and audited", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "datos");
  const before = (await settings(stack)).retention.roundsDays;
  await section.locator("#ret-rounds").fill("120");
  await section.locator("#retention-save").click();
  await expect(toast(page)).toContainText("Retención guardada");
  await expect.poll(async () => (await settings(stack)).retention.roundsDays).toBe(120);
  await toast(page).getByRole("button", { name: "Deshacer" }).click();
  await expect(toast(page)).toContainText("Deshecho");
  await expect(section.locator("#ret-rounds")).toHaveValue(String(before));
  await expect.poll(async () => (await settings(stack)).retention.roundsDays).toBe(before);

  await page.reload();
  section = page.locator('section.page[data-page="datos"]');
  await page.waitForLoadState("networkidle");
  await expect(section.locator("#ret-rounds")).toHaveValue(String(before));
  // Audited like any change, with who made it: the undo is the newest retention change, back to the old value.
  const changes = (await audited(stack, "settings.update")).filter((e) => e.details?.changed?.retention);
  expect(changes[0]).toMatchObject({ actor: ADMIN, details: { changed: { retention: { roundsDays: before } } } });
  expect(changes[1]).toMatchObject({ actor: ADMIN, details: { changed: { retention: { roundsDays: 120 } } } });
  expect(errors).toEqual([]);
});
