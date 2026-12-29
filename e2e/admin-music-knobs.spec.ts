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
const refusal = (page: Page) => page.locator("#toasts .toast.bad").last();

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

test("C2: Piloto automático saves cumbia from 20 to 23 h and the waves, keeps them after a reload, refuses a gap and goes back to factory", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "musica");
  const slots = section.locator("#admin-autopilot-slots li");
  await expect(slots).toHaveCount(4);
  // 18:30 to 20:00 jazz; 20:00 to 23:00 cumbia arriba; 23:00 to 06:00 lofi de noche.
  await slots.nth(2).getByLabel("Hasta (HH:MM o 24:00)").fill("20:00");
  await slots.nth(3).getByLabel("Desde (HH:MM)").fill("20:00");
  await slots.nth(3).getByLabel("Hasta (HH:MM o 24:00)").fill("23:00");
  await slots.nth(3).getByLabel("Género 1").selectOption("cumbia");
  await slots.nth(3).getByLabel("Género 2").selectOption("");
  await slots.nth(3).getByLabel("Onda").selectOption("upbeat");
  // "Agregar franja" fills the gap the edits left (23:00 to 06:00).
  await section.locator("#admin-autopilot-add").click();
  await expect(slots).toHaveCount(5);
  await expect(slots.nth(4).getByLabel("Desde (HH:MM)")).toHaveValue("23:00");
  await expect(slots.nth(4).getByLabel("Hasta (HH:MM o 24:00)")).toHaveValue("06:00");
  await slots.nth(4).getByLabel("Desde (HH:MM)").fill("23:00");
  await slots.nth(4).getByLabel("Hasta (HH:MM o 24:00)").fill("06:00");
  await slots.nth(4).getByLabel("Onda").selectOption("night");
  await section.locator("#admin-autopilot-waves-night").fill("0.2");
  await expect(section.locator("#admin-autopilot-waves-night-value")).toHaveText("20%");
  await section.locator("#admin-autopilot-save").click();
  await expect(toast(page)).toContainText("Piloto automático guardado");

  section = await reload(page, "musica");
  await expect(slots).toHaveCount(5);
  await expect(slots.nth(3).getByLabel("Género 1")).toHaveValue("cumbia");
  await expect(slots.nth(3).getByLabel("Desde (HH:MM)")).toHaveValue("20:00");
  await expect(section.locator("#admin-autopilot-waves-night")).toHaveValue("0.2");
  const stored = (await settings(stack)).autopilot;
  expect(stored.slots[3]).toEqual({ from: "20:00", to: "23:00", genres: ["cumbia"], vibe: "upbeat" });
  expect(stored.waves.night).toBe(0.2);
  const entries = await audited(stack, "settings.update");
  expect(entries.find((e) => (e.target || "").split(",").includes("autopilot"))).toMatchObject({ actor: ADMIN });

  // A gap from 23:00 to 23:30 is refused, with its reason, and nothing changes.
  await slots.nth(4).getByLabel("Desde (HH:MM)").fill("23:30");
  await section.locator("#admin-autopilot-save").click();
  await expect(refusal(page)).toContainText("gap at 23:00");
  expect((await settings(stack)).autopilot).toEqual(stored);

  // A slot is removed, and the factory values come back.
  await slots.nth(4).getByRole("button", { name: "Quitar" }).click();
  await expect(slots).toHaveCount(4);
  // Valores de fábrica fills the card for review; Guardar saves it (#527's one save model).
  await section.locator("#admin-autopilot-defaults").click();
  await expect(slots).toHaveCount(4);
  await expect(slots.nth(3).getByLabel("Género 1")).toHaveValue("lofi");
  expect((await settings(stack)).autopilot).toEqual(stored);
  await section.locator("#admin-autopilot-save").click();
  await expect(page.locator("#toasts .toast", { hasText: "Piloto automático guardado" })).toBeVisible();
  expect((await settings(stack)).autopilot.slots[3]).toEqual({ from: "20:30", to: "06:00", genres: ["lofi", "electronic"], vibe: "night" });
  // The refused save's 400 is the only error the page logs.
  expect(errors.filter((e) => !e.includes("status of 400"))).toEqual([]);
});

test("C3: Música says when a block, vote or composer setting reaches the air, from the live block clock", async ({ page }) => {
  const section = await open(page, "musica");
  for (const id of ["#blocks-apply", "#admin-music-apply"]) await expect(section.locator(id)).toHaveText(/^Se aplica en \d+:\d\d$/);
  // Within the longest block (2 hours), and counting down.
  const left = async () => {
    const [m, sec] = ((await section.locator("#blocks-apply").textContent()) || "").replace("Se aplica en ", "").split(":").map(Number);
    return m * 60 + sec;
  };
  const first = await left();
  expect(first).toBeLessThanOrEqual(120 * 60);
  await expect.poll(left, { timeout: 5000 }).toBeLessThan(first);
});

test("C4: the volumes and Claude's Ajustes finos save, keep after a reload, refuse a value out of range with its range and go back to factory", async ({ page }) => {
  let section = await open(page, "musica");
  await section.locator("#admin-mix-musicDb").fill("-6");
  await expect(section.locator("#admin-mix-musicDb-value")).toHaveText("−6 dB");
  await section.locator("#admin-mix-effectsDb").fill("3");
  await section.locator("#admin-mix-save").click();
  await expect(toast(page)).toContainText("Volumen guardado");
  section = await reload(page, "musica");
  await expect(section.locator("#admin-mix-musicDb")).toHaveValue("-6");
  await expect(section.locator("#admin-mix-effectsDb")).toHaveValue("3");
  expect((await settings(stack)).mix).toEqual({ musicDb: -6, effectsDb: 3 });
  await section.locator("#admin-mix-defaults").click();
  await expect(section.locator("#admin-mix-musicDb")).toHaveValue("0");
  await section.locator("#admin-mix-save").click();
  await expect(toast(page)).toContainText("Volumen guardado");
  expect((await settings(stack)).mix).toEqual({ musicDb: 0, effectsDb: 0 });

  section = await open(page, "claude");
  await expect(section.locator("#admin-tuning-clearConfidence")).toBeHidden();
  await section.locator("#admin-tuning > summary").click();
  await section.locator("#admin-tuning-clearConfidence").fill("0.7");
  await section.locator("#admin-tuning-brainTimeoutSeconds").fill("30");
  await section.locator("#admin-tuning-failuresToAutopilot").fill("5");
  await section.locator("#admin-tuning-holdMinutes").fill("10");
  await section.locator("#admin-tuning-save").click();
  await expect(toast(page)).toContainText("Ajustes finos guardados");
  const saved = { clearConfidence: 0.7, brainTimeoutSeconds: 30, failuresToAutopilot: 5, holdMinutes: 10 };
  expect((await settings(stack)).tuning).toEqual(saved);
  section = await reload(page, "claude");
  await section.locator("#admin-tuning > summary").click();
  await expect(section.locator("#admin-tuning-brainTimeoutSeconds")).toHaveValue("30");

  // Out of range: refused with its range, and nothing changes.
  await section.locator("#admin-tuning-brainTimeoutSeconds").fill("61");
  await section.locator("#admin-tuning-save").click();
  await expect(refusal(page)).toContainText("tuning.brainTimeoutSeconds: an integer from 5 to 60");
  expect((await settings(stack)).tuning).toEqual(saved);
  await section.locator("#admin-tuning-defaults").click();
  await expect(section.locator("#admin-tuning-brainTimeoutSeconds")).toHaveValue("20");
  await section.locator("#admin-tuning-save").click();
  await expect(page.locator("#toasts .toast", { hasText: "Ajustes finos guardados" })).toBeVisible();
  expect((await settings(stack)).tuning).toEqual({ clearConfidence: 0.8, brainTimeoutSeconds: 20, failuresToAutopilot: 3, holdMinutes: 3 });
  const entries = await audited(stack, "settings.update");
  for (const sectionName of ["mix", "tuning"]) expect(entries.find((e) => (e.target || "").split(",").includes(sectionName))).toMatchObject({ actor: ADMIN });
});

test("C5: at 390 px, every option of Votación de la música and Calidad de audio fits its select", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const section = await open(page, "musica");
  const ids = ["vote-mode", "admin-audio-sampleRate", "admin-audio-reverb", "admin-audio-oversample", "admin-audio-shaperPoints", "admin-audio-plucked"];
  for (const id of ids) {
    const select = section.locator(`#${id}`);
    await select.scrollIntoViewIfNeeded();
    await expect(select).toBeVisible();
    // Each option's text, in the select's own font, against the room inside it (its padding and the arrow left out).
    const cut = await select.evaluate((el: HTMLSelectElement) => {
      const style = getComputedStyle(el);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16;
      const box = el.getBoundingClientRect();
      const outside = box.right > document.documentElement.clientWidth + 0.5;
      return [...el.options].filter((o) => outside || context.measureText(o.text).width > room).map((o) => `${o.text} (${Math.round(context.measureText(o.text).width)} px in ${Math.round(room)} px)`);
    });
    expect(cut, `#${id}: options cut at 390 px`).toEqual([]);
    for (const value of await select.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))) {
      await select.selectOption(value);
      expect(await select.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `#${id} = ${value}`).toBe(true);
    }
  }
  // Nothing on the page scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
});
