// Administración's settings in production (#460): every setting of Configuración, En pantalla, Mensajes en pantalla,
// Claude and Costos is changed through the page's own controls, saved, read back from the control after a reload and
// from the stored settings, and audited with who changed it (the stack's admin, through the emergency door).
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, settings } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

// A stack of its own for each test: a page reloaded again and again, with the stored settings polled, makes
// hundreds of requests, and the admin guard's rate limit (600 a minute for one admin) is per control server.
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
  return section;
}

// Reloads the page on `route` and waits for the controls to hold the stored settings again.
async function reload(page: Page, route: string) {
  await page.reload();
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  await page.waitForLoadState("networkidle");
  return section;
}

const toast = (page: Page) => page.locator("#toasts .toast").last();

// Seguridad lists the settings change with who made it (its "Quién"), and the audit keeps what changed.
async function expectAudited(page: Page, section: string) {
  const entries = await audited(stack, "settings.update");
  expect(entries.find((e) => (e.target || "").split(",").includes(section)), `settings.update of ${section}`).toMatchObject({ actor: ADMIN });
  const security = (await stack.get("/api/security?type=admin_settings&pageSize=200")).data.items;
  expect(security.find((e: any) => e.details?.sections?.includes(section)), `admin_settings of ${section}`).toMatchObject({ actor: ADMIN, type: "admin_settings" });
  await open(page, "seguridad");
  const row = page.locator("#security-table tbody tr", { hasText: "Cambio de configuración" }).first();
  await expect(row).toBeVisible();
  await expect(row.locator('td[data-label="Quién"]')).toHaveText(ADMIN);
}

test("C2: Configuración saves the retention and the review cases, keeps them after a reload and audits who changed them", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "datos");
  await section.locator("#ret-rounds").fill("120");
  await section.locator("#ret-security").fill("20");
  await section.locator("#ret-audit").fill("200");
  await section.locator("#retention-save").click();
  await expect(toast(page)).toContainText("Retención guardada");
  await section.locator("#review-enabled").check();
  await section.locator("#review-days").fill("10");
  await section.locator("#review-save").click();
  await expect(toast(page)).toContainText("Los casos que marques se guardan");

  section = await reload(page, "datos");
  await expect(section.locator("#ret-rounds")).toHaveValue("120");
  await expect(section.locator("#ret-security")).toHaveValue("20");
  await expect(section.locator("#ret-audit")).toHaveValue("200");
  await expect(section.locator("#review-enabled")).toBeChecked();
  await expect(section.locator("#review-days")).toHaveValue("10");
  const s = await settings(stack);
  expect(s.retention).toEqual({ roundsDays: 120, securityDays: 20, auditDays: 200 });
  expect(s.review).toEqual({ enabled: true, days: 10 });

  // The saved cases download for the tests, as JSONL.
  const [download] = await Promise.all([page.waitForEvent("download"), section.locator("#review-export").click()]);
  expect(download.suggestedFilename()).toMatch(/\.jsonl$/);

  // Switched off again: no case is kept.
  await section.locator("#review-enabled").uncheck();
  await section.locator("#review-save").click();
  await expect(toast(page)).toContainText("No se guardan casos");
  section = await reload(page, "datos");
  await expect(section.locator("#review-enabled")).not.toBeChecked();
  expect((await settings(stack)).review.enabled).toBe(false);
  await expectAudited(page, "retention");
  await expectAudited(page, "review");
  expect(errors).toEqual([]);
});

test("C2: En pantalla's three categories save with their Guardar, keep after a reload and are audited", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "al-aire");
  const box = (name: string) => section.locator(`[data-screen="${name}"]`);
  // The stack starts with greetings and kind messages on, dedications off: each one flips.
  await expect(box("greetings")).toBeChecked();
  await expect(box("kind")).toBeChecked();
  await expect(box("dedications")).not.toBeChecked();
  for (const name of ["greetings", "kind", "dedications"]) {
    await box(name).click();
    await section.locator("#screen-save").click();
    await expect(section.locator("#screen-saved")).toContainText("Guardado");
    await expect.poll(async () => (await settings(stack)).onScreen[name]).toBe(name === "dedications");
  }
  section = await reload(page, "al-aire");
  await expect(box("greetings")).not.toBeChecked();
  await expect(box("kind")).not.toBeChecked();
  await expect(box("dedications")).toBeChecked();
  // And back to how it started.
  for (const name of ["greetings", "kind", "dedications"]) await box(name).click();
  await section.locator("#screen-save").click();
  await expect.poll(async () => (await settings(stack)).onScreen).toEqual({ greetings: true, kind: true, dedications: false });
  await expectAudited(page, "onScreen");
  expect(errors).toEqual([]);
});

test("C2: Mensajes en pantalla switches a message off and edits a text, kept after a reload and audited", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "al-aire");
  const card = (id: string) => section.locator(`[data-msg-id="${id}"]`);
  await expect(card("nap").locator('[data-field="enabled"]')).toBeChecked();
  await card("nap").locator('[data-field="enabled"]').uncheck();
  await card("ai").locator('[data-field="text"]').fill("Esta música la hace una IA en vivo");
  await expect(section.locator("#sm-saved")).toHaveText("Hay cambios sin guardar.");
  await section.locator("#sm-save").click();
  await expect(section.locator("#sm-saved")).toContainText("Guardado", { timeout: 15_000 });

  section = await reload(page, "al-aire");
  await expect(card("nap").locator('[data-field="enabled"]')).not.toBeChecked();
  await expect(card("ai").locator('[data-field="text"]')).toHaveValue("Esta música la hace una IA en vivo");
  const items = (await settings(stack)).screenMessages.items;
  expect(items.find((m: any) => m.id === "nap").enabled).toBe(false);
  expect(items.find((m: any) => m.id === "ai").texts).toEqual(["Esta música la hace una IA en vivo"]);

  // Switched back on.
  await card("nap").locator('[data-field="enabled"]').check();
  await section.locator("#sm-save").click();
  await expect(section.locator("#sm-saved")).toContainText("Guardado", { timeout: 15_000 });
  section = await reload(page, "al-aire");
  await expect(card("nap").locator('[data-field="enabled"]')).toBeChecked();
  await expectAudited(page, "screenMessages");
  expect(errors).toEqual([]);
});

// #530 (its criterion C3 is proven by tests/simulator-screen-messages.test.js; this is the flow's E2E): each card of Mensajes en pantalla previews its line with the scene's own strip code and styles, as the admin
// types and before saving: no settings request goes out, and a scene connected to the controller gets nothing.
test("#530: the strip's preview shows an edited text before saving, without touching the live scene", async ({ page }) => {
  const errors = consoleErrors(page);
  // A scene's view of the controller: every message it sends after the hello.
  const scene = new WebSocket(`ws://127.0.0.1:${stack.ports.ws}`);
  const heard: string[] = [];
  await new Promise((resolve, reject) => ((scene.onopen = resolve), (scene.onerror = reject)));
  const section = await open(page, "al-aire");
  await page.waitForLoadState("networkidle");
  scene.onmessage = (e) => heard.push(JSON.parse(String(e.data)).type);
  const changes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") changes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  const before = await settings(stack);
  const card = (id: string) => section.locator(`[data-msg-id="${id}"]`);
  const preview = (id: string) => card(id).locator(".sm-preview");

  // The stored text first, in the scene's strip.
  const stored = before.screenMessages.items.find((m: any) => m.id === "ai").texts[0];
  await expect(preview("ai").locator(".strip.on #strip-text")).toHaveText(stored);
  // Painted with the scene's stylesheet: its font and its type scale, the strip's size read from scene/styles.css
  // (`--type-band`, the band's default step, 28 px since #564), so the preview can never drift from the scene's strip.
  const stripSize = readFileSync(path.join(__dirname, "..", "scene", "styles.css"), "utf8").match(/--type-band:\s*(\d+px)/)![1];
  expect(stripSize).toBe("28px");
  await expect(preview("ai").locator(".strip.on")).toHaveCSS("font-size", stripSize);
  await expect(preview("ai").locator(".strip.on")).toHaveCSS("font-family", /Figtree/);
  expect(await page.evaluate((size) => document.fonts.check(`600 ${size} "Figtree"`), stripSize), "the scene's font is loaded").toBe(true);
  // Edited: the preview follows each keystroke, unsaved.
  await card("ai").locator('[data-field="text"]').fill("Probando la vista previa de la radio");
  await expect(preview("ai").locator(".strip.on #strip-text")).toHaveText("Probando la vista previa de la radio");
  await expect(section.locator("#sm-saved")).toHaveText("Hay cambios sin guardar.");
  // The invitations show as the greeting bubble at the bottom right; the tips show their first line.
  await card("invite").locator('[data-field="text"]').fill("Saludá a Estelita desde tu ciudad\nOtra invitación");
  await expect(preview("invite").locator(".greetings .bubble.cta")).toHaveText("Saludá a Estelita desde tu ciudad");
  await card("tips").locator('[data-field="text"]').fill("Un consejo nuevo para el chat");
  await expect(preview("tips").locator(".strip.on #strip-text")).toHaveText("Un consejo nuevo para el chat");
  // Built from live data: what plays reads like the strip's own line.
  await expect(preview("playing").locator(".strip.on #strip-text")).toHaveText(/^Suena: /);
  // Switched off, the preview says so.
  await card("nap").locator('[data-field="enabled"]').uncheck();
  await expect(card("nap").locator(".sm-preview-note")).toContainText("Apagado");

  await page.waitForTimeout(1500);
  expect(changes, "no request changed anything").toEqual([]);
  expect(await settings(stack), "the stored settings did not change").toEqual(before);
  expect(heard.filter((t) => ["messages", "beach"].includes(t)), "the scene got no new list").toEqual([]);
  scene.close();
  expect(errors).toEqual([]);
});

// #530: "Estelita y la playa" saves every value, keeps it after a reload, is audited and reaches a connected scene live;
// a value out of its range is refused with the reason. The "Consejos" sentence follows the saved tips item.
test("C2 (#530): Estelita y la playa saves, reaches the scene and refuses out-of-range values; Consejos follows the tips", async ({ page }) => {
  const errors = consoleErrors(page);
  const scene = new WebSocket(`ws://127.0.0.1:${stack.ports.ws}`);
  const heard: any[] = [];
  scene.onmessage = (e) => heard.push(JSON.parse(String(e.data)));
  await new Promise((resolve, reject) => ((scene.onopen = resolve), (scene.onerror = reject)));
  let section = await open(page, "al-aire");
  await expect(section.locator("#beach-estelita")).toHaveValue("2.5");
  await expect(section.locator("#beach-density")).toHaveValue("1");
  await expect(section.locator("#beach-people")).toHaveValue("2");
  await expect(section.locator("#beach-friends")).toBeChecked();
  await expect(section.locator("#beach-pause")).toHaveValue("6");
  await expect(section.locator("#tips-sentence")).toContainText("Cada unos 3 minutos");

  await section.locator("#beach-estelita").fill("5");
  await section.locator("#beach-density").selectOption("0.5");
  await section.locator("#beach-people").fill("3");
  await section.locator("#beach-pause").fill("20");
  await expect(section.locator("#beach-saved")).toHaveText("Hay cambios sin guardar.");
  await section.locator("#beach-friends").uncheck();
  await expect(section.locator("#beach-pause")).toBeDisabled();
  await section.locator("#beach-save").click();
  await expect(section.locator("#beach-saved")).toContainText("Guardado");
  const saved = { estelitaEverySec: 300, lifeDensity: 0.5, peopleMax: 3, friends: false, friendPauseMin: 20 };
  expect((await settings(stack)).beach).toEqual(saved);
  await expect.poll(() => heard.filter((m) => m.type === "beach").at(-1)).toEqual({ type: "beach", ...saved });

  section = await reload(page, "al-aire");
  await expect(section.locator("#beach-estelita")).toHaveValue("5");
  await expect(section.locator("#beach-density")).toHaveValue("0.5");
  await expect(section.locator("#beach-people")).toHaveValue("3");
  await expect(section.locator("#beach-friends")).not.toBeChecked();
  await expect(section.locator("#beach-pause")).toHaveValue("20");
  await expectAudited(page, "beach");
  // One save model (#527): each saved value that differs from its default says it, and "Valores de fábrica" fills the
  // defaults without saving.
  section = await open(page, "al-aire");
  await expect(section.locator("#beach-save")).toBeDisabled();
  await expect(section.locator('[data-factory-for="beach-people"]')).toHaveText("de fábrica: 2");
  await expect(section.locator('[data-factory-for="beach-estelitaEverySec"]')).toHaveText("de fábrica: 2.5 minutos");
  await section.locator("#beach-defaults").click();
  await expect(section.locator("#beach-people")).toHaveValue("2");
  await expect(section.locator("#beach-pause")).toBeEnabled();
  await expect(section.locator("#beach-save")).toBeEnabled();
  expect((await settings(stack)).beach).toEqual(saved);
  section = await reload(page, "al-aire");

  section = await open(page, "al-aire");
  await section.locator("#beach-people").fill("5");
  await refused(page, () => section.locator("#beach-save").click(), /beach\.peopleMax/);
  section = await reload(page, "al-aire");
  await section.locator("#beach-estelita").fill("0.5");
  await refused(page, () => section.locator("#beach-save").click(), /beach\.estelitaEverySec/);

  // The Consejos sentence: from the saved tips item, in seconds below two minutes, and off when they are off.
  section = await reload(page, "al-aire");
  const tips = section.locator('[data-msg-id="tips"]');
  await tips.locator('[data-field="everySec-unit"]').selectOption("s");
  await tips.locator('[data-field="everySec"]').fill("90");
  await section.locator("#sm-save").click();
  await expect(section.locator("#tips-sentence")).toContainText("Cada unos 90 segundos");
  await tips.locator('[data-field="enabled"]').uncheck();
  await section.locator("#sm-save").click();
  await expect(section.locator("#tips-sentence")).toContainText("Los consejos están apagados");
  scene.close();
  expect(errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
});

test("C2: Claude's switch, schedule, exceptions, blocks, replies, music and audio save, keep after a reload and are audited", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  let section = await open(page, "claude");

  // Prendido o apagado.
  const sw = section.locator("#brain-enabled");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(sw).toContainText("Claude apagado");
  section = await reload(page, "claude");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect((await settings(stack)).brain.enabled).toBe(false);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await settings(stack)).brain.enabled).toBe(true);

  // Excepción por un rato: each button sets its own, "Quitar excepción" clears it.
  for (const [on, hours] of [["on", 1], ["on", 3], ["off", 1], ["off", 8]] as const) {
    const before = Date.now();
    await section.locator(`[data-override="${on}"][data-hours="${hours}"]`).click();
    await expect(section.locator("#override-clear")).toBeEnabled();
    await expect.poll(async () => (await settings(stack)).brain.override?.on).toBe(on === "on");
    const { until } = (await settings(stack)).brain.override;
    expect(until).toBeGreaterThanOrEqual(before + hours * 3_600_000 - 1000);
    expect(until).toBeLessThanOrEqual(Date.now() + hours * 3_600_000 + 1000);
  }
  section = await reload(page, "claude");
  await expect(section.locator("#override-clear")).toBeEnabled();
  await section.locator("#override-clear").click();
  await expect(section.locator("#override-clear")).toBeDisabled();
  expect((await settings(stack)).brain.override).toBeNull();

  // Horario: a second window, Monday off, 08:00 to 12:30; then removed.
  const rows = section.locator("#windows > li");
  await expect(rows).toHaveCount(1);
  await section.locator("#window-add").click();
  await expect(rows).toHaveCount(2);
  const added = rows.nth(1);
  await added.getByRole("button", { name: "Lunes" }).click();
  await expect(added.getByRole("button", { name: "Lunes" })).toHaveAttribute("aria-pressed", "false");
  await added.getByLabel("Desde").fill("08:00");
  await added.getByLabel("Hasta (HH:MM o 24:00)").fill("12:30");
  await added.getByLabel("Hasta (HH:MM o 24:00)").blur();
  await section.locator("#schedule-enabled").check();
  await section.locator("#schedule-save").click();
  await expect(toast(page)).toContainText("Horario guardado");
  section = await reload(page, "claude");
  await expect(section.locator("#schedule-enabled")).toBeChecked();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByLabel("Desde")).toHaveValue("08:00");
  await expect(rows.nth(1).getByLabel("Hasta (HH:MM o 24:00)")).toHaveValue("12:30");
  await expect(rows.nth(1).getByRole("button", { name: "Lunes" })).toHaveAttribute("aria-pressed", "false");
  expect((await settings(stack)).brain.schedule).toEqual({
    enabled: true,
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }, { days: [0, 2, 3, 4, 5, 6], from: "08:00", to: "12:30" }],
  });
  await rows.nth(1).getByRole("button", { name: "Quitar" }).click();
  await expect(rows).toHaveCount(1);
  await section.locator("#schedule-enabled").uncheck();
  await section.locator("#schedule-save").click();
  await expect(toast(page)).toContainText("Horario guardado");
  section = await reload(page, "claude");
  await expect(rows).toHaveCount(1);
  await expect(section.locator("#schedule-enabled")).not.toBeChecked();
  expect((await settings(stack)).brain.schedule).toEqual({ enabled: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] });

  // Bloques y pasadas (Música), and the bot's replies a day (Chat): each card saves with its Guardar.
  section = await open(page, "musica");
  await section.locator("#block-minutes").selectOption("60");
  await section.locator("#pass-minutes").selectOption("10");
  await section.locator("#close-minutes").selectOption("3");
  await section.locator("#blocks-save").click();
  await expect(toast(page)).toContainText("Bloques guardados");
  await expect.poll(async () => (await settings(stack)).blocks).toEqual({ blockMinutes: 60, passMinutes: 10, closeMinutes: 3 });
  section = await reload(page, "musica");
  await expect(section.locator("#block-minutes")).toHaveValue("60");
  await expect(section.locator("#pass-minutes")).toHaveValue("10");
  await expect(section.locator("#close-minutes")).toHaveValue("3");
  section = await open(page, "chat");
  await section.locator("#replies-per-day").fill("250");
  await section.locator("#replies-save").click();
  await expect.poll(async () => (await settings(stack)).rounds.repliesPerDay).toBe(250);
  section = await reload(page, "chat");
  await expect(section.locator("#replies-per-day")).toHaveValue("250");
  section = await open(page, "musica");

  // Música: the sliders, the model and the repertoire.
  await section.locator("#admin-music-creativity").fill("0.8");
  await expect(section.locator("#admin-music-creativity-value")).toHaveText("80%");
  await section.locator("#admin-music-repetition").fill("0.25");
  await section.locator("#admin-music-complexity").fill("0.6");
  await section.locator("#admin-music-model").selectOption("sonnet");
  await section.locator("#admin-music-repertoire-mode").selectOption("share");
  await expect(section.locator("#admin-music-repertoire-share")).toBeEnabled();
  await section.locator("#admin-music-repertoire-share").fill("30");
  await section.locator("#admin-music-repertoire-min-rating").fill("3");
  await section.locator("#admin-music-repertoire-window").fill("12");
  await section.locator("#admin-music-save").click();
  await expect(toast(page)).toContainText("Música guardada");
  section = await reload(page, "musica");
  await expect(section.locator("#admin-music-creativity")).toHaveValue("0.8");
  await expect(section.locator("#admin-music-repetition")).toHaveValue("0.25");
  await expect(section.locator("#admin-music-complexity")).toHaveValue("0.6");
  await expect(section.locator("#admin-music-model")).toHaveValue("sonnet");
  await expect(section.locator("#admin-music-repertoire-mode")).toHaveValue("share");
  await expect(section.locator("#admin-music-repertoire-share")).toHaveValue("30");
  await expect(section.locator("#admin-music-repertoire-min-rating")).toHaveValue("3");
  await expect(section.locator("#admin-music-repertoire-window")).toHaveValue("12");
  expect((await settings(stack)).music).toMatchObject({ creativity: 0.8, repetition: 0.25, complexity: 0.6, model: "sonnet", repertoire: { mode: "share", share: 30, minRating: 3, windowHours: 12 } });

  // Calidad de audio, and its factory values.
  await section.locator("#admin-audio-sampleRate").selectOption("32000");
  await section.locator("#admin-audio-reverb").selectOption("short");
  await section.locator("#admin-audio-oversample").selectOption("2x");
  await section.locator("#admin-audio-shaperPoints").selectOption("1024");
  await section.locator("#admin-audio-plucked").selectOption("synth");
  await section.locator("#admin-audio-maxPolyphony").fill("10");
  await section.locator("#admin-audio-save").click();
  await expect(toast(page)).toContainText("Calidad de audio guardada");
  section = await reload(page, "musica");
  const audio = { sampleRate: 32000, reverb: "short", oversample: "2x", shaperPoints: 1024, plucked: "synth", maxPolyphony: 10 };
  for (const [key, value] of Object.entries(audio)) await expect(section.locator(`#admin-audio-${key}`)).toHaveValue(String(value));
  expect((await settings(stack)).audio).toEqual(audio);
  // "Valores de fábrica" fills the card; its Guardar saves it.
  await section.locator("#admin-audio-defaults").click();
  await section.locator("#admin-audio-save").click();
  await expect(toast(page)).toContainText("Calidad de audio guardada");
  section = await reload(page, "musica");
  const factory = { sampleRate: 44100, reverb: "room", oversample: "4x", shaperPoints: 2048, plucked: "comb", maxPolyphony: 16 };
  for (const [key, value] of Object.entries(factory)) await expect(section.locator(`#admin-audio-${key}`)).toHaveValue(String(value));
  expect((await settings(stack)).audio).toEqual(factory);
  section = await open(page, "claude");

  // Cuenta: production pays by API only; the subscription is not offered and choosing API again changes nothing.
  await expect(section.locator('[data-billing="api"]')).toHaveAttribute("aria-checked", "true");
  await expect(section.locator('[data-billing="subscription"]')).toBeHidden();
  await expect(section.locator("#account-why")).toBeVisible();
  await section.locator('[data-billing="api"]').click();
  await expect(section.locator("#account-confirm")).toBeHidden();
  expect((await stack.get("/api/account")).data).toMatchObject({ billing: "api", allowed: ["api"] });

  for (const s of ["brain", "blocks", "rounds", "music", "audio"]) await expectAudited(page, s);
  expect(errors).toEqual([]);
});

test("C2: Claude's budget saves the daily and monthly budget and the stop switch, kept after a reload and audited", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "claude");
  await expect(section.locator("#budget-daily")).toHaveValue("2");
  await expect(section.locator("#budget-monthly")).toHaveValue("30");
  await expect(section.locator("#budget-stop")).toBeChecked();
  await section.locator("#budget-daily").fill("3.5");
  await section.locator("#budget-monthly").fill("45");
  await section.locator("#budget-stop").uncheck();
  await section.locator("#budget-save").click();
  await expect(toast(page)).toContainText("Presupuesto guardado");

  section = await reload(page, "claude");
  await expect(section.locator("#budget-daily")).toHaveValue("3.5");
  await expect(section.locator("#budget-monthly")).toHaveValue("45");
  await expect(section.locator("#budget-stop")).not.toBeChecked();
  await expect(section.locator("#costs-budgets")).toContainText("de US$ 3,50");
  expect((await settings(stack)).budget).toEqual({ dailyUsd: 3.5, monthlyUsd: 45, stopAtMonthly: false });
  const [entry] = await audited(stack, "costs.budgets");
  expect(entry).toMatchObject({ actor: ADMIN, details: { changed: { dailyUsd: 3.5, monthlyUsd: 45, stopAtMonthly: false } } });

  // The stop switch back on.
  await section.locator("#budget-stop").check();
  await section.locator("#budget-save").click();
  await expect(toast(page)).toContainText("Presupuesto guardado");
  section = await reload(page, "claude");
  await expect(section.locator("#budget-stop")).toBeChecked();
  expect((await settings(stack)).budget.stopAtMonthly).toBe(true);
  expect(errors).toEqual([]);
});

// ---- C3: an invalid value typed in any of those settings is refused, visibly, and nothing stored changes ----------

// The error toast the API helper shows for a refused save ("No se pudo: …"), the newest one.
const refusal = (page: Page) => page.locator("#toasts .toast.bad").last();
const clearToasts = (page: Page) => page.evaluate(() => document.querySelectorAll("#toasts .toast").forEach((t) => t.remove()));

// Runs `act` (a refused save), checks the visible message names `what`, and that the stored settings did not change.
async function refused(page: Page, act: () => Promise<void>, what: RegExp) {
  const before = await settings(stack);
  await clearToasts(page);
  await act();
  await expect(refusal(page)).toBeVisible();
  await expect(refusal(page)).toContainText("No se pudo:");
  await expect(refusal(page)).toContainText(what);
  expect(await settings(stack), "the stored settings did not change").toEqual(before);
}

test("C3: Configuración refuses out-of-range retention and review days with a visible message and keeps the stored values", async ({ page }) => {
  let section = await open(page, "datos");
  const stored = await settings(stack);
  for (const [id, bad, key] of [["ret-rounds", "3", "roundsDays"], ["ret-security", "31", "securityDays"], ["ret-audit", "5", "auditDays"]] as const) {
    await section.locator(`#${id}`).fill(bad);
    await refused(page, () => section.locator("#retention-save").click(), new RegExp(`retention\\.${key}`));
    section = await reload(page, "datos");
    await expect(section.locator(`#${id}`)).toHaveValue(String(stored.retention[key]));
  }
  for (const bad of ["0", "31"]) {
    await section.locator("#review-days").fill(bad);
    await refused(page, () => section.locator("#review-save").click(), /review\.days/);
    section = await reload(page, "datos");
    await expect(section.locator("#review-days")).toHaveValue(String(stored.review.days));
  }
});

test("C3: Mensajes en pantalla refuses a link in a text and a too-short interval with a visible message and keeps the stored messages", async ({ page }) => {
  let section = await open(page, "al-aire");
  const ai = () => section.locator('[data-msg-id="ai"]');
  const stored = (await settings(stack)).screenMessages.items.find((m: any) => m.id === "ai");
  await ai().locator('[data-field="text"]').fill("Escuchala en www.ejemplo.com");
  await refused(page, () => section.locator("#sm-save").click(), /screenMessages/);
  await expect(section.locator("#sm-saved")).toHaveText("Hay cambios sin guardar.");
  section = await reload(page, "al-aire");
  await expect(ai().locator('[data-field="text"]')).toHaveValue(stored.texts[0]);

  await ai().locator('[data-field="everySec-unit"]').selectOption("s");
  await ai().locator('[data-field="everySec"]').fill("5");
  await refused(page, () => section.locator("#sm-save").click(), /everySec/);
  section = await reload(page, "al-aire");
  await expect(ai().locator('[data-field="everySec"]')).toHaveValue(String(stored.everySec % 60 === 0 ? stored.everySec / 60 : stored.everySec));
});

test("C3: Claude refuses out-of-range replies, schedule times, repertoire and polyphony with a visible message and keeps the stored values", async ({ page }) => {
  let section = await open(page, "chat");
  const stored = await settings(stack);

  // Respuestas del bot por día (Chat).
  await section.locator("#replies-per-day").fill("2001");
  await refused(page, () => section.locator("#replies-save").click(), /rounds\.repliesPerDay/);
  section = await reload(page, "chat");
  await expect(section.locator("#replies-per-day")).toHaveValue(String(stored.rounds.repliesPerDay));
  section = await open(page, "claude");

  // Horario: a window with no start, and one that ends at 25:00.
  const row = section.locator("#windows > li").first();
  await row.getByLabel("Desde").fill("");
  await refused(page, () => section.locator("#schedule-save").click(), /windows\[0\]\.from/);
  section = await reload(page, "claude");
  await expect(row.getByLabel("Desde")).toHaveValue(stored.brain.schedule.windows[0].from);
  await row.getByLabel("Hasta (HH:MM o 24:00)").fill("25:00");
  await row.getByLabel("Hasta (HH:MM o 24:00)").blur();
  await refused(page, () => section.locator("#schedule-save").click(), /windows\[0\]\.to/);
  section = await reload(page, "claude");
  await expect(row.getByLabel("Hasta (HH:MM o 24:00)")).toHaveValue(stored.brain.schedule.windows[0].to);

  // Música's repertoire: the share, the rating and the window, each out of its range.
  section = await open(page, "musica");
  await section.locator("#admin-music-repertoire-mode").selectOption("share");
  for (const [id, bad, key] of [["share", "101", "share"], ["min-rating", "6", "minRating"], ["window", "0", "windowHours"]] as const) {
    await section.locator(`#admin-music-repertoire-${id}`).fill(bad);
    await refused(page, () => section.locator("#admin-music-save").click(), new RegExp(`repertoire\\.${key}`));
    section = await reload(page, "musica");
    await expect(section.locator(`#admin-music-repertoire-${id}`)).toHaveValue(String(stored.music.repertoire[key]));
    await section.locator("#admin-music-repertoire-mode").selectOption("share");
  }

  // Calidad de audio: more voices than 16.
  await section.locator("#admin-audio-maxPolyphony").fill("20");
  await refused(page, () => section.locator("#admin-audio-save").click(), /maxPolyphony/);
  section = await reload(page, "musica");
  await expect(section.locator("#admin-audio-maxPolyphony")).toHaveValue(String(stored.audio.maxPolyphony));
});

test("C3: Claude's budget refuses a negative or too-large budget with a visible message and keeps the stored budget", async ({ page }) => {
  let section = await open(page, "claude");
  const stored = (await settings(stack)).budget;
  for (const [id, bad, key] of [["budget-daily", "-1", "dailyUsd"], ["budget-monthly", "200000", "monthlyUsd"]] as const) {
    await section.locator(`#${id}`).fill(bad);
    await refused(page, () => section.locator("#budget-save").click(), new RegExp(`budget\\.${key}`));
    section = await reload(page, "claude");
    await expect(section.locator(`#${id}`)).toHaveValue(String(stored[key]));
  }
  // A refused budget is not audited as a change.
  const changes = (await audited(stack, "costs.budgets")).map((e) => e.details.changed);
  expect(changes.filter((c) => c.dailyUsd === -1 || c.monthlyUsd === 200000)).toEqual([]);
});

// #515 C7: the bottom's timings in Mensajes en pantalla: a vote panel moment's seconds, how often the band shows the vote
// and how long a band line stays reach the scene live, without a restart; a bad value is refused with its reason, and
// the change is audited.
test("C7 (#515): Mensajes en pantalla sets a panel moment, the vote line's frequency and a line's stay, live on the scene, refuses a bad one and audits it", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  // A scene on air, listening to what the controller sends it.
  const scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const frames: any[] = [];
  scene.on("websocket", (ws) => ws.on("framereceived", (f) => {
    try {
      const m = JSON.parse(String(f.payload));
      if (m.type === "messages") frames.push(m);
    } catch {}
  }));
  try {
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    await expect.poll(() => frames.length).toBeGreaterThan(0);
    expect(frames.at(-1).panel.moved).toEqual({ enabled: true, sec: 20 });

    let section = await open(page, "al-aire");
    const moved = section.locator('#sm-panel [data-moment="moved"] [data-field="moment-sec"]');
    await expect(moved).toHaveValue("20");
    await moved.fill("45");
    await section.locator('#sm-panel [data-moment="open"] [data-field="moment-enabled"]').uncheck();
    const vote = section.locator('[data-msg-id="vote"]');
    await vote.locator('[data-field="everySec-unit"]').selectOption("s");
    await vote.locator('[data-field="everySec"]').fill("90");
    const playing = section.locator('[data-msg-id="playing"]');
    await playing.locator('[data-field="showSec-unit"]').selectOption("s");
    await playing.locator('[data-field="showSec"]').fill("12");
    await section.locator('#sm-order [data-kind="howto"] [data-action="order-up"]').click();
    await section.locator("#sm-save").click();
    await expect(section.locator("#sm-saved")).toContainText("Guardado", { timeout: 15_000 });

    // Stored, and on the scene at once: the same socket, no reload.
    const sm = (await settings(stack)).screenMessages;
    expect(sm.panel.moved).toEqual({ enabled: true, sec: 45 });
    expect(sm.panel.open).toEqual({ enabled: false, sec: 15 });
    expect(sm.items.find((m: any) => m.id === "vote").everySec).toBe(90);
    expect(sm.items.find((m: any) => m.id === "playing").showSec).toBe(12);
    expect(sm.order).toEqual(["playing", "howto", "vote"]);
    await expect.poll(() => frames.at(-1).panel.moved.sec).toBe(45);
    const last = frames.at(-1);
    expect(last.items.find((m: any) => m.id === "vote").everySec).toBe(90);
    expect(last.items.find((m: any) => m.id === "playing").showSec).toBe(12);
    // The scene takes it: its own validation keeps the new values.
    const kept = await scene.evaluate((m) => (window as any).FM.messages.validate(m), last);
    expect(kept.panel.moved.sec).toBe(45);
    expect(kept.order).toEqual(["playing", "howto", "vote"]);

    section = await reload(page, "al-aire");
    await expect(section.locator('#sm-panel [data-moment="moved"] [data-field="moment-sec"]')).toHaveValue("45");
    await expectAudited(page, "screenMessages");
    expect(errors).toEqual([]);

    // Out of range: refused with its reason (the page's 400), nothing stored, nothing sent.
    section = await open(page, "al-aire");
    const sent = frames.length;
    await section.locator('#sm-panel [data-moment="moved"] [data-field="moment-sec"]').fill("4");
    await refused(page, () => section.locator("#sm-save").click(), /screenMessages\.panel\.moved\.sec: whole seconds from 5 to 300/);
    expect(frames.length).toBe(sent);
  } finally {
    await scene.close();
  }
});

test("C4 (#556): Al aire sets how lively Estelita is on her own, live on the scene, kept after a reload and audited", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  const scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const frames: any[] = [];
  scene.on("websocket", (ws) => ws.on("framereceived", (f) => {
    try {
      const m = JSON.parse(String(f.payload));
      if (m.type === "liveliness") frames.push(m);
    } catch {}
  }));
  try {
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    await expect.poll(() => frames.length).toBeGreaterThan(0);
    expect(frames.at(-1)).toEqual({ type: "liveliness", level: "normal" });
    await expect.poll(() => scene.evaluate(() => (window as any).FM.estelita.liveliness())).toBe("normal");

    let section = await open(page, "al-aire");
    const select = section.locator("#estelita-liveliness");
    await expect(select).toHaveValue("normal");
    // One save model (#527): nothing is saved until "Guardar", which is enabled only while the card has changes.
    const save = section.locator("#estelita-liveliness-save");
    await expect(save).toBeDisabled();
    for (const [level, said] of [["calm", "tranquila"], ["lively", "animada"]]) {
      const sentBefore = frames.length;
      await select.selectOption(level);
      await expect(save).toBeEnabled();
      await expect(section.locator("#estelita-liveliness-saved")).toHaveText("Hay cambios sin guardar.");
      expect(frames.length).toBe(sentBefore);
      await save.click();
      await expect(toast(page)).toContainText(`Estelita sola: ${said}`);
      await expect(save).toBeDisabled();
      await expect(section.locator("#estelita-liveliness-saved")).toContainText("Guardado");
      await expect.poll(async () => (await settings(stack)).estelita.liveliness).toBe(level);
      // On the scene at once: the same socket, no reload.
      await expect.poll(() => frames.at(-1).level).toBe(level);
      await expect.poll(() => scene.evaluate(() => (window as any).FM.estelita.liveliness())).toBe(level);
    }
    section = await reload(page, "al-aire");
    await expect(section.locator("#estelita-liveliness")).toHaveValue("lively");
    await expect(section.locator('[data-factory-for="estelita-liveliness"]')).toHaveText("de fábrica: normal");
    await expectAudited(page, "estelita");
    // "Valores de fábrica" fills the default without saving it.
    section = await open(page, "al-aire");
    await section.locator("#estelita-liveliness-defaults").click();
    await expect(section.locator("#estelita-liveliness")).toHaveValue("normal");
    await expect(section.locator("#estelita-liveliness-save")).toBeEnabled();
    expect((await settings(stack)).estelita.liveliness).toBe("lively");
    expect(errors).toEqual([]);
  } finally {
    await scene.close();
  }
});

// #564 C4: the band's size in Mensajes en pantalla (Normal, Grande, Muy grande): saved, audited, and applied on the scene
// live (the same socket, no reload); a size the list does not have is refused and nothing is sent.
test("C4 (#564): Mensajes en pantalla sets the band's size, live on the scene, refuses an unknown one and audits it", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  const scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const frames: any[] = [];
  scene.on("websocket", (ws) => ws.on("framereceived", (f) => {
    try {
      const m = JSON.parse(String(f.payload));
      if (m.type === "messages") frames.push(m);
    } catch {}
  }));
  const bandSize = () => scene.evaluate(() => ({ cls: document.getElementById("strip")!.className, font: parseFloat(getComputedStyle(document.getElementById("strip-text")!).fontSize) }));
  try {
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    await expect.poll(() => frames.length).toBeGreaterThan(0);
    expect(frames.at(-1).size).toBe("large");
    await expect.poll(async () => (await bandSize()).font).toBe(28);

    let section = await open(page, "al-aire");
    const select = section.locator('#sm-size [data-field="size"]');
    await expect(select).toHaveValue("large");
    await expect(section.locator("#sm-size")).toContainText("Tamaño de la franja");
    await select.selectOption({ label: "Muy grande" });
    await expect(section.locator("#sm-saved")).toHaveText("Hay cambios sin guardar.");
    await section.locator("#sm-save").click();
    await expect(section.locator("#sm-saved")).toContainText("Guardado", { timeout: 15_000 });

    expect((await settings(stack)).screenMessages.size).toBe("xlarge");
    await expect.poll(() => frames.at(-1).size).toBe("xlarge");
    // On the scene at once, interpolated to the extra large step.
    await expect.poll(async () => (await bandSize()).cls).toMatch(/\bsize-xlarge\b/);
    await expect.poll(async () => (await bandSize()).font).toBe(32);

    section = await reload(page, "al-aire");
    await expect(section.locator('#sm-size [data-field="size"]')).toHaveValue("xlarge");
    await expectAudited(page, "screenMessages");
    const [entry] = (await audited(stack, "settings.update")).filter((e) => (e.target || "").split(",").includes("screenMessages")).slice(-1);
    expect(JSON.stringify(entry.details)).toContain("screenMessages");

    // A size the list does not have: refused with its reason, nothing stored, nothing sent.
    const sent = frames.length;
    const res = await stack.post("/api/settings", { screenMessages: { size: "huge" } });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toMatch(/screenMessages\.size: normal, large or xlarge/);
    expect((await settings(stack)).screenMessages.size).toBe("xlarge");
    expect(frames.length).toBe(sent);
    expect(errors).toEqual([]);
  } finally {
    await scene.close();
  }
});
