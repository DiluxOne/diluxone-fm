// A greeting to Estelita (#514): through the fake YouTube it becomes a bubble at the bottom right, and the scene has
// her react (read from the development scene's FM.debug, which production never defines).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

test.describe.configure({ mode: "serial" });

let stack: Stack | undefined;
let scene: Page | undefined;

test.afterEach(async ({}, testInfo) => {
  if (stack && testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  if (scene) await testInfo.attach("scene.png", { body: await scene.screenshot(), contentType: "image/png" });
  await scene?.close();
  await stack?.stop();
  scene = undefined;
  stack = undefined;
});

async function open(browser: any, mode: "production" | "development"): Promise<Page> {
  stack = await startStack(mode, { onScreen: { greetings: true, kind: true, dedications: false } });
  scene = (await browser.newPage({ viewport: { width: 1280, height: 720 } })) as Page;
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  return scene;
}

test("a greeting to Estelita through the fake YouTube shows as a bubble at the bottom right (#514 C4)", async ({ browser }) => {
  const page = await open(browser, "production");
  await stack!.chat([{ author: "@ana", text: "hola Estelita!" }]);
  const report = await stack!.round();
  expect(report.greetings.length + (report.greetingsShown ?? 0)).toBeGreaterThan(0);
  const bubble = page.locator("#greetings", { hasText: "hola Estelita!" });
  await expect(bubble).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#greetings")).toContainText("@ana");
  const box = (await page.locator("#greetings").getByText("hola Estelita!").boundingBox())!;
  expect(box.x).toBeGreaterThan(640);
  expect(box.y).toBeGreaterThan(480);
});

test("a greeting to Estelita has her react in the scene: FM.debug reports it while she is awake (#514 C4)", async ({ browser }) => {
  const page = await open(browser, "development");
  await stack!.post("/api/dev", { command: "estelita_state", state: "watching_sea" });
  await expect.poll(async () => page.evaluate(() => (window as any).FM.debug?.state().estelita.asleep), { timeout: 30_000 }).toBe(false);
  // The reaction is short: watch every frame for it before the greeting arrives.
  await page.evaluate(() => {
    const w = window as any;
    w.__greeted = false;
    const watch = () => {
      if (w.FM.debug?.state().estelita.greeted) w.__greeted = true;
      if (!w.__greeted) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  expect(await page.evaluate(() => (window as any).FM.debug.state().estelita.greeted)).toBe(false);
  await stack!.chat([{ author: "@ana", text: "hola Estelita!" }]);
  await stack!.round();
  await expect(page.locator("#greetings")).toContainText("hola Estelita!", { timeout: 30_000 });
  await expect.poll(async () => page.evaluate(() => (window as any).__greeted), { timeout: 15_000 }).toBe(true);
});
