// Estelita's line (#619): what the chat clearly asks of her starts as soon as the radio reads it, with no pass and no
// call to Claude, and the vote on air carries no count of hers, in a real Chromium at 1280×720.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

test.describe("Estelita's line", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("production");
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await testInfo.attach("scene.png", { body: await scene.screenshot(), contentType: "image/png" });
  });

  test("a viewer asks Estelita to sleep on YouTube and the scene does it at once, with no pass; the vote shows no count of hers (#619)", async () => {
    // No stack.round(): the line starts it as the chat is read.
    await stack.chat([{ author: "@ana", text: "que duerma Estelita" }]);
    await expect(scene.locator("#stage")).toHaveAttribute("data-estelita", "sleeping", { timeout: 10_000 });
    await stack.chat([{ author: "@leo", text: "sentate Estelita" }, { author: "@caro", text: "más olas" }]);
    // Sleeping holds 45 s before the next in line: she is still asleep now.
    await expect(scene.locator("#stage")).toHaveAttribute("data-estelita", "sleeping");
    expect(await scene.locator("#vote").innerText()).not.toMatch(/Estelita/);
  });
});
