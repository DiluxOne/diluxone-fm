// Laboratorio · the emulated chat and Audiencia (#461): the chat composer, "Simular caída de Claude", and the
// audience emulator's controls, each producing the pass the rules expect through the fake brain.
import { test, expect, type Page } from "./fixtures";
import { REAL_BRAIN, startStack, until, type Stack } from "./stack";
import { openLab, openTool } from "./helpers/lab";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

test("C1: the chat composer writes as the author chosen, Otra persona picks another, and Enviar puts the line in the chat", async () => {
  const author = page.locator("#author");
  const first = await author.inputValue();
  expect(first).toMatch(/^@/);
  // "Otra persona" draws from a dozen viewers: a few clicks always land on another one.
  await expect.poll(async () => {
    await page.locator("#random-author").click();
    return author.inputValue();
  }, { timeout: 5_000 }).not.toBe(first);
  await author.fill("@lab_e2e");
  await page.locator("#text").fill("hola estelita desde el laboratorio");
  await page.locator("#composer").getByRole("button", { name: "Enviar" }).click();
  await expect(page.locator("#text")).toHaveValue("");
  await expect(page.locator("#lab-chat")).toContainText("hola estelita desde el laboratorio");
  await expect.poll(async () => (await stack.hello()).history.some((m: any) => m.author === "@lab_e2e" && m.text === "hola estelita desde el laboratorio"), { timeout: 5_000 }).toBe(true);
});

test("C1: Simular caída de Claude makes the pass fail on purpose, and a second click brings Claude back", async () => {
  const down = page.locator("#brain-down");
  await down.click();
  await expect(down).toHaveAttribute("aria-pressed", "true");
  await expect(down).toHaveText("Claude caído: tocá para que vuelva");
  await expect(page.locator("#lab-badges")).toContainText("Claude caído (simulado)");
  // Something the classifier cannot read, so the pass calls Claude, which fails.
  await stack.chat([{ author: "@caida", text: "me encanta ver el mar desde acá" }]);
  expect((await stack.round()).errors).toEqual(["simulated failure"]);
  await down.click();
  await expect(down).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#lab-badges")).not.toContainText("Claude caído (simulado)");
  await stack.chat([{ author: "@vuelve", text: "qué lindo atardecer en la playa" }]);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  if (!REAL_BRAIN) expect(report.decision.chat_reply).toBeTruthy();
});
