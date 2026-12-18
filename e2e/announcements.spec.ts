// The bot's vote announcements (#518) from Administración > Claude > Avisos en el chat, in production on the fake
// YouTube: a template with a link is refused with its reason, a kind turned off, the reminder's minutes and an edited
// template are saved, audited and kept after a reload, and the next announcement the fake YouTube receives follows
// them. The block is short (its vote closes 2 minutes after the start), so the close comes within the test.
import { test, expect, type Page } from "./fixtures";
import { startStack, until, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, settings } from "./helpers/admin";
import { seedThreeGenres } from "./helpers/three-genres";

const ON = {
  opening: { enabled: true, text: "Arrancó la votación: escribí {opciones}. Cierra en {cierra} min" },
  reminder: { enabled: true, everyMinutes: 10, lastCallMinutes: 5, text: "Faltan {faltan} min: {conteo}. Escribí el número" },
  result: { enabled: true, text: "Ganó {genero} con {votos} votos: empieza a las {hora}", tieText: "Empate en {votos} votos: sigue {genero}, empieza a las {hora}" },
};

let stack: Stack;
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production", { blocks: { blockMinutes: 10, passMinutes: 10, closeMinutes: 8 }, announcements: ON }, seedThreeGenres);
});
test.afterAll(async () => stack?.stop());
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

async function open(page: Page) {
  await page.goto(`${stack.controlUrl}/#/claude`);
  const card = page.locator("#announcements-card");
  await expect(card).toBeVisible();
  await page.waitForLoadState("networkidle");
  return card;
}

test("C5: Avisos en el chat refuses a link, saves a kind off, the reminder's minutes and a new text with the audit, and the fake YouTube gets the next announcement", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = consoleErrors(page);
  let card = await open(page);
  await expect(card.locator("#ann-opening-text")).toHaveValue(ON.opening.text);
  await expect(card.locator("#ann-result-enabled")).toBeChecked();
  await expect(card.locator("#ann-reminder-every")).toHaveValue("10");

  // A template with a link: refused with its reason, nothing stored.
  const before = await settings(stack);
  await card.locator("#ann-opening-text").fill("Votá en www.ejemplo.com: {opciones}");
  await card.locator("#ann-save").click();
  const refusal = page.locator("#toasts .toast.bad").last();
  await expect(refusal).toContainText("No se pudo:");
  await expect(refusal).toContainText("announcements.opening.text: contains a link");
  expect(await settings(stack)).toEqual(before);

  // The result off, the reminder every 15 minutes with no last call, every text edited.
  await card.locator("#ann-opening-text").fill("Votá ya: {opciones}. Cierra en {cierra} min");
  await card.locator("#ann-result-enabled").uncheck();
  await card.locator("#ann-reminder-every").fill("15");
  await card.locator("#ann-reminder-last").fill("0");
  await card.locator("#ann-reminder-text").fill("Quedan {faltan} min: {conteo}");
  await card.locator("#ann-result-text").fill("Ganó {genero} ({votos} votos), a las {hora}");
  await card.locator("#ann-result-tie").fill("Empate a {votos}: sigue {genero}, a las {hora}");
  await card.locator("#ann-reminder-enabled").uncheck();
  await card.locator("#ann-opening-enabled").check();
  await card.locator("#ann-save").click();
  await expect(page.locator("#toasts")).toContainText("Avisos guardados");
  const stored = (await settings(stack)).announcements;
  expect(stored).toMatchObject({ opening: { enabled: true, text: "Votá ya: {opciones}. Cierra en {cierra} min" }, reminder: { enabled: false, everyMinutes: 15, lastCallMinutes: 0 }, result: { enabled: false } });
  const [entry] = (await audited(stack, "settings.update")).filter((e) => e.target === "announcements");
  expect(entry).toMatchObject({ actor: ADMIN, details: { changed: { announcements: { result: { enabled: false }, reminder: { everyMinutes: 15 } } } } });

  // Kept after a reload.
  await page.reload();
  card = await open(page);
  await expect(card.locator("#ann-opening-text")).toHaveValue("Votá ya: {opciones}. Cierra en {cierra} min");
  await expect(card.locator("#ann-result-enabled")).not.toBeChecked();
  await expect(card.locator("#ann-reminder-every")).toHaveValue("15");

  // Pop ahead when the vote closes: no result (off), then the next vote's opening with the new text.
  await stack.chat([{ author: "@vota_a", text: "3" }, { author: "@vota_b", text: "3" }]);
  let posts: { text: string }[] = [];
  await until(async () => (posts = await stack.youtube.posts()).some((p) => p.text.includes("Votá ya:")), 180_000, 1_000);
  expect(posts.find((p) => p.text.includes("Votá ya:"))!.text).toMatch(/^🤖 .*Votá ya: 1 Cumbia, 2 Rock o 3 Pop\. Cierra en 10 min$/);
  expect(posts.some((p) => p.text.includes("Ganó")), "the result is off").toBe(false);
  expect(posts.some((p) => /Faltan|Quedan/.test(p.text)), "the reminders are off").toBe(false);
  // The refused save answered 400 on purpose; nothing else went wrong on the page.
  expect(errors.filter((e) => !e.includes("status of 400"))).toEqual([]);
});
