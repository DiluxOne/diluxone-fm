// A greeting to Estelita (#514): through the fake YouTube it becomes a bubble at the bottom right, and the scene has
// her react (read from the development scene's FM.debug, which production never defines).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

const GREETINGS_ON = { onScreen: { greetings: true, kind: true, dedications: false } };

async function openScene(browser: any, stack: Stack): Promise<Page> {
  const scene = (await browser.newPage({ viewport: { width: 1280, height: 720 } })) as Page;
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  return scene;
}

test.describe("production", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("production", GREETINGS_ON);
    scene = await openScene(browser, stack);
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await testInfo.attach("scene.png", { body: await scene.screenshot(), contentType: "image/png" });
  });

  test("a greeting to Estelita through the fake YouTube shows as a bubble at the bottom right (#514 C4)", async () => {
    await stack.chat([{ author: "@ana", text: "hola Estelita!" }]);
    await stack.round();
    const words = scene.locator("#greetings").getByText("hola Estelita!");
    await expect(words).toBeVisible({ timeout: 30_000 });
    await expect(scene.locator("#greetings")).toContainText("@ana");
    const box = (await words.boundingBox())!;
    expect(box.x).toBeGreaterThan(640);
    expect(box.y).toBeGreaterThan(480);
  });
});

test.describe("development", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", GREETINGS_ON);
    scene = await openScene(browser, stack);
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  });

  test("a greeting to Estelita has her react in the scene: FM.debug reports it while she is awake (#514 C4)", async () => {
    await stack.post("/api/dev", { command: "estelita_state", state: "watching_sea" });
    await expect.poll(async () => scene.evaluate(() => (window as any).FM.debug?.state().estelita.asleep), { timeout: 30_000 }).toBe(false);
    // The reaction is short: watch every frame for it before the greeting arrives.
    await scene.evaluate(() => {
      const w = window as any;
      w.__greeted = false;
      const watch = () => {
        if (w.FM.debug?.state().estelita.greeted) w.__greeted = true;
        if (!w.__greeted) requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    expect(await scene.evaluate(() => (window as any).FM.debug.state().estelita.greeted)).toBe(false);
    await stack.chat([{ author: "@ana", text: "hola Estelita!" }]);
    await stack.round();
    await expect(scene.locator("#greetings")).toContainText("hola Estelita!", { timeout: 30_000 });
    await expect.poll(async () => scene.evaluate(() => (window as any).__greeted), { timeout: 15_000 }).toBe(true);
  });
});
