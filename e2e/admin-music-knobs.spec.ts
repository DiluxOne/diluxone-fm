// The music knobs that were fixed or hidden (#529): the composer's settings on Música, saved through the page's own
// controls, read back after a reload and from the stored settings, and audited with who changed them.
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

async function reload(page: Page, route: string) {
  await page.reload();
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  await page.waitForLoadState("networkidle");
  return section;
}

const toast = (page: Page) => page.locator("#toasts .toast").last();

test("C1: Música saves the composer's track length, surprises, wait, hourly cap and chat window, and keeps them after a reload", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "musica");
  await section.locator("#admin-music-surprises").fill("0.6");
  await expect(section.locator("#admin-music-surprises-value")).toHaveText("60%");
  await section.locator("#admin-music-trackMinutes").fill("8");
  await section.locator("#admin-music-composerTimeoutSeconds").fill("90");
  await section.locator("#admin-music-maxCompositionsPerHour").fill("12");
  await section.locator("#admin-music-claudeOnlyWithChat").uncheck();
  await expect(section.locator("#admin-music-chatWindowMinutes")).toBeDisabled();
  await section.locator("#admin-music-claudeOnlyWithChat").check();
  await expect(section.locator("#admin-music-chatWindowMinutes")).toBeEnabled();
  await section.locator("#admin-music-chatWindowMinutes").fill("30");
  await section.locator("#admin-music-save").click();
  await expect(toast(page)).toContainText("Música guardada");

  section = await reload(page, "musica");
  await expect(section.locator("#admin-music-surprises")).toHaveValue("0.6");
  await expect(section.locator("#admin-music-trackMinutes")).toHaveValue("8");
  await expect(section.locator("#admin-music-composerTimeoutSeconds")).toHaveValue("90");
  await expect(section.locator("#admin-music-maxCompositionsPerHour")).toHaveValue("12");
  await expect(section.locator("#admin-music-claudeOnlyWithChat")).toBeChecked();
  await expect(section.locator("#admin-music-chatWindowMinutes")).toHaveValue("30");
  expect((await settings(stack)).music).toMatchObject({ surprises: 0.6, trackMinutes: 8, composerTimeoutSeconds: 90, maxCompositionsPerHour: 12, claudeOnlyWithChat: true, chatWindowMinutes: 30 });
  const entries = await audited(stack, "settings.update");
  expect(entries.find((e) => (e.target || "").split(",").includes("music"))).toMatchObject({ actor: ADMIN });
  expect(errors).toEqual([]);
});
