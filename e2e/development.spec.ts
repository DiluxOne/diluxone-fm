// Development mode (npm run dev): Laboratorio, with its emulated chat and the scene in its iframe, and the
// operations production refuses: emulated messages, brain down, visits by hand, a fresh-stream reset.
import { test, expect, type Page } from "@playwright/test";
import { REAL_BRAIN, startStack, until, type Stack } from "./stack";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  // Laboratorio: the emulation view, with its own scene and chat.
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  await testInfo.attach("dev-center.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

const stage = () => page.frameLocator("#lab-scene").locator("#stage");

test("Laboratorio embeds the scene in development mode", async () => {
  expect((await stack.config()).mode).toBe("development");
  await expect(stage()).toHaveAttribute("data-connected", "true");
  await expect(stage()).toHaveAttribute("data-dev", "true");
});

test("emulated chat → round → the scene changes and the reply shows in the chat column", async () => {
  await stack.chat([
    { author: "@mar_azul", text: "más olas!!" },
    { author: "@vale", text: "que estelita persiga la espuma" },
  ]);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  if (!REAL_BRAIN) await expect(stage()).toHaveAttribute("data-estelita", "chasing_foam");
  await expect(stage()).toHaveAttribute("data-round", "1");
  const history = (await stack.hello()).history;
  const reply = history.find((m: any) => m.bot);
  expect(reply?.text).toBe(report.decision.chat_reply);
  // Laboratorio's chat shows the viewer messages and the bot's answer.
  await expect(page.locator("#lab-chat")).toContainText("que estelita persiga la espuma");
  await expect(page.locator("#lab-chat")).toContainText(report.decision.chat_reply);
});

test("brain down by hand: three failures hand over to the autopilot and back", async () => {
  await stack.post("/api/brain-down", { down: true });
  for (let i = 0; i < 3; i++) {
    await stack.chat([{ author: `@t${i}`, text: "más olas" }]);
    expect((await stack.round()).errors).toEqual(["simulated failure"]);
  }
  await expect(stage()).toHaveAttribute("data-mode", "autopilot");
  await stack.post("/api/brain-down", { down: false });
  await stack.chat([{ author: "@t9", text: "que duerma estelita" }]);
  await stack.round();
  await expect(stage()).toHaveAttribute("data-mode", "normal");
});

test("a visit by hand plays on the beach", async () => {
  const res = await stack.post("/api/visit", { kind: "treat", name: "Juli" });
  expect(res.status).toBe(200);
  await expect(stage()).toHaveAttribute("data-visit", "treat:Juli");
});

test("a fresh stream clears the chat, the rounds and the scene's round line, and keeps the settings", async () => {
  await stack.post("/api/settings", { rounds: { repliesPerDay: 123 } });
  const res = await stack.post("/api/reset");
  expect(res.status).toBe(200);
  const hello = await stack.hello();
  expect(hello.history).toEqual([]);
  expect(hello.reports).toEqual([]);
  expect(hello.settings.rounds.repliesPerDay).toBe(123);
  await expect(stage()).toHaveAttribute("data-round", "");
  await expect(stage()).toHaveAttribute("data-mode", "normal");

  // The next round is round 1 again.
  await stack.chat([{ author: "@nuevo", text: "más olas" }]);
  expect((await stack.round()).round).toBe(1);
});

test("Laboratorio's round-now button runs a round", async () => {
  await stack.chat([{ author: "@boton", text: "pongan cumbia" }]);
  const before = (await stack.hello()).reports.length;
  await page.getByRole("button", { name: "Ronda ahora" }).click();
  await until(async () => (await stack.hello()).reports.length > before, 20_000);
  if (!REAL_BRAIN) await expect(stage()).toHaveAttribute("data-genre", "cumbia");
});
