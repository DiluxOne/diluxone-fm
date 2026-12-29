// Chat › Respuestas del bot (#528): an admin edits the "what can be asked" reply and saves it; with Claude failing,
// a viewer who asks through the (fake) YouTube chat gets the new text from the radio. A text with a link is refused
// with its reason next to its field, and "Valores de fábrica" fills the radio's own texts back, saved with the card's Guardar (#527).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, settings } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production");
});
test.afterAll(async () => {
  await stack?.stop();
});
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

const NEW_ASK = "Pedí un género, o que Estelita corra o duerma. ¡También más olas!";

async function open(page: Page) {
  await page.goto(`${stack.controlUrl}/#/chat`);
  const section = page.locator('section.page[data-page="chat"]');
  await expect(section).toBeVisible();
  return section;
}

test("C1: the edited what-can-be-asked reply is what the radio answers in the chat", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  const section = await open(page);
  // Every text shows the radio's own, with its label.
  const defaults = (await stack.config()).settingsDefaults.replies;
  for (const key of Object.keys(defaults).filter((k) => k !== "crowdFrom")) await expect(section.locator(`#reply-${key}`)).toHaveValue(defaults[key]);
  await expect(section.locator("#reply-crowdFrom")).toHaveValue("31");
  const field = section.locator("#reply-whatToAsk");
  await expect(field).toHaveValue(/^Podés pedir música/);
  await expect(section.locator("#reply-whatToAsk-hint")).toBeVisible();
  await field.fill(NEW_ASK);
  await section.locator("#reply-crowdFrom").fill("40");
  await section.locator("#replies-save").click();
  await expect(page.locator("#toasts")).toContainText("Respuestas guardadas");
  await expect.poll(async () => (await settings(stack)).replies.whatToAsk).toBe(NEW_ASK);
  expect((await settings(stack)).replies.crowdFrom).toBe(40);
  const [entry] = await audited(stack, "settings.update");
  expect(entry.actor).toBe(ADMIN);
  expect(entry.details.changed.replies).toMatchObject({ whatToAsk: NEW_ASK, crowdFrom: 40 });

  // Kept after a reload.
  await page.reload();
  await expect(section.locator("#reply-whatToAsk")).toHaveValue(NEW_ASK);

  // Claude fails: the pass answers the question with the template, the new text.
  stack.brain.set("fail");
  await stack.chat([{ author: "@curiosa", text: "¿qué puedo pedir?" }]);
  await stack.round();
  await expect.poll(async () => (await stack.youtube.posts()).map((p) => p.text).join("\n"), { timeout: 30_000 }).toContain(NEW_ASK);
  stack.brain.set("ok");
  expect(errors).toEqual([]);
});

test("C1: a reply with a link is refused next to its field, and the original texts come back", async ({ page }) => {
  const section = await open(page);
  await section.locator("#reply-whatElse").fill("Mirá radio.example.com para más");
  await section.locator("#reply-held").fill("Sigue {actual} un rato más.");
  await section.locator("#replies-save").click();
  await expect(section.locator("#reply-whatElse-error")).toContainText("contains a link");
  await expect(section.locator("#reply-held-error")).toContainText("missing {pedido}");
  expect((await settings(stack)).replies.whatToAsk).toBe(NEW_ASK);

  // Valores de fábrica fills the radio's own texts for review (#527); the card's Guardar saves them.
  await section.locator("#replies-defaults").click();
  await expect(section.locator("#reply-whatToAsk")).toHaveValue(/^Podés pedir música/);
  await expect(section.locator("#reply-whatElse-error")).toBeEmpty();
  expect((await settings(stack)).replies.whatToAsk).toBe(NEW_ASK);
  await section.locator("#replies-save").click();
  await expect(page.locator("#toasts")).toContainText("Respuestas guardadas");
  await expect.poll(async () => (await settings(stack)).replies.crowdFrom).toBe(31);
  expect((await settings(stack)).replies.whatToAsk).toMatch(/^Podés pedir música/);
});
