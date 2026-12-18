// Claude off from Administración > Claude in production (#460): switched off by hand, by a schedule window away from
// now and by an exception ("Apagar 1 hora"), a pass with something the classifier cannot read skips the brain (the
// fake `claude` receives no call); switched back on with the page's own controls, the next pass calls it once.
import { test, expect, type Page } from "./fixtures";
import { REAL_BRAIN, startStack, type Stack } from "./stack";
import { consoleErrors, settings } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production");
});
test.afterAll(async () => stack?.stop());
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

async function open(page: Page) {
  await page.goto(`${stack.controlUrl}/#/claude`);
  const section = page.locator('section.page[data-page="claude"]');
  await expect(section).toBeVisible();
  return section;
}

let viewer = 0;
// A viewer writes something the classifier cannot read, so a pass with Claude on calls it; returns the pass's report
// and how many calls the fake brain got during it.
async function pass(): Promise<{ report: any; calls: number }> {
  const before = stack.brain.calls().length;
  await stack.chat([{ author: `@oyente${++viewer}`, text: "me encanta ver el mar desde acá" }]);
  const report = await stack.round();
  return { report, calls: stack.brain.calls().length - before };
}

async function expectOff(section: ReturnType<Page["locator"]>) {
  await expect.poll(async () => (await stack.config()).brain.on).toBe(false);
  await expect(section.locator("#brain-now")).toContainText("apagado");
  const { report, calls } = await pass();
  expect(report.skipped).toBe("brain-off");
  expect(calls, "the fake brain got no call").toBe(0);
}

async function expectOn(section: ReturnType<Page["locator"]>) {
  await expect.poll(async () => (await stack.config()).brain.on).toBe(true);
  await expect(section.locator("#brain-now")).not.toContainText("apagado");
  const { report, calls } = await pass();
  expect(report.skipped ?? null).toBeNull();
  expect(report.errors ?? []).toEqual([]);
  expect(calls, "the fake brain got one call").toBe(1);
}

test("C5: Claude switched off by hand, by schedule and by an exception gets no call; switched back on, the next pass calls it", async ({ page }) => {
  test.skip(REAL_BRAIN, "counts the fake brain's calls");
  test.setTimeout(150_000);
  const errors = consoleErrors(page);
  const section = await open(page);
  await expectOn(section);

  // By hand: the switch.
  const sw = section.locator("#brain-enabled");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expectOff(section);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expectOn(section);

  // By schedule: only a window six hours away from now in Argentina (UTC−3), added with the page's controls.
  const hh = String((new Date().getUTCHours() + 21 + 6) % 24).padStart(2, "0");
  const rows = section.locator("#windows > li");
  await section.locator("#window-add").click();
  await expect(rows).toHaveCount(2);
  await rows.first().getByRole("button", { name: "Quitar" }).click();
  await expect(rows).toHaveCount(1);
  await rows.first().getByLabel("Desde").fill(`${hh}:00`);
  await rows.first().getByLabel("Hasta (HH:MM o 24:00)").fill(`${hh}:30`);
  await rows.first().getByLabel("Hasta (HH:MM o 24:00)").blur();
  await section.locator("#schedule-enabled").check();
  await section.locator("#schedule-save").click();
  await expect(page.locator("#toasts")).toContainText("Horario guardado");
  expect((await settings(stack)).brain.schedule.windows).toEqual([{ days: [0, 1, 2, 3, 4, 5, 6], from: `${hh}:00`, to: `${hh}:30` }]);
  await expectOff(section);
  await section.locator("#schedule-enabled").uncheck();
  await section.locator("#schedule-save").click();
  await expect.poll(async () => (await settings(stack)).brain.schedule.enabled).toBe(false);
  await expectOn(section);

  // By an exception: "Apagar 1 hora", then "Quitar excepción".
  await section.locator('[data-override="off"][data-hours="1"]').click();
  await expect(section.locator("#override-clear")).toBeEnabled();
  await expectOff(section);
  await section.locator("#override-clear").click();
  await expect(section.locator("#override-clear")).toBeDisabled();
  await expectOn(section);

  // Usage today counts the passes it skipped with Claude off.
  await expect(section.locator("#usage-today")).toContainText("Pasadas con Claude apagado");
  expect((await stack.get("/api/usage")).data.today.skippedOff).toBe(3);
  expect(errors).toEqual([]);
});

// #531 C1: the daily budget is edited next to Claude's on/off, saved, and Costos shows it read-only with a link back.
test("#531 C1: the daily budget saves on Claude's page and Costos shows it read-only with a link to Claude", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page);
  const card = section.locator("#budget-card");
  await expect(card.locator("#costs-budgets")).toContainText("Claude hoy");
  await card.locator("#budget-daily").fill("3");
  await card.locator("#budget-save").click();
  await expect(page.locator("#toasts")).toContainText("Presupuesto guardado");
  await expect.poll(async () => (await settings(stack)).budget.dailyUsd).toBe(3);
  await expect(card.locator("#costs-budgets")).toContainText("de US$ 3,00");

  await page.goto(`${stack.controlUrl}/#/costos`);
  const costos = page.locator('section.page[data-page="costos"]');
  const view = costos.locator("#costs-budget-card");
  await expect(view).toContainText("Claude hoy");
  await expect(view).toContainText("de US$ 3,00");
  await expect(view.locator("input, select, textarea, button")).toHaveCount(0);
  const link = view.getByRole("link", { name: "Cambiar el presupuesto en Claude" });
  await expect(link).toHaveAttribute("href", "#/claude");
  await link.click();
  await expect(page.locator('section.page[data-page="claude"]')).toBeVisible();
  await expect(page.locator("#budget-daily")).toHaveValue("3");
  expect(errors).toEqual([]);
});
