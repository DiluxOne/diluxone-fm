// Estelita's line (#619): what the chat clearly asks of her starts as soon as the radio reads it, with no pass and no
// call to Claude, and the vote on air carries no count of hers, in a real Chromium at 1280×720.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { sceneReceived, sceneState, watchScene } from "./helpers/lab";
import { seedThreeGenres } from "./helpers/three-genres";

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

// #697: what the tips and the bot now suggest. On a beach where nobody comes by themselves, asked in the emulated chat,
// a friend's visit starts at once and the vote on air keeps its counts.
test.describe("Estelita plays with another dog", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", {}, seedThreeGenres);
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    watchScene(scene, "page");
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    // The library's fixtures are silent: muted, the page's watchdog never reloads the scene mid-test.
    await stack.post("/api/dev", { command: "mute", muted: true });
    await expect.poll(() => scene.evaluate(() => Boolean((window as any).Tone?.getDestination().mute)), { timeout: 20_000 }).toBe(true);
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await testInfo.attach("scene.png", { body: await scene.screenshot(), contentType: "image/png" });
  });

  test("C6 (#697): \"Estelita, jugá con otro perro\" in the chat starts a visit with a dog on the beach, and the vote's count does not change", async () => {
    const counts = () => scene.evaluate(() => [...document.querySelectorAll("#vote .vote-option")].map((o) => [...o.children].map((c) => c.textContent).join(" ")));
    // Nobody on the beach, and nobody comes by themselves: the dog that arrives is the one the chat asked for.
    expect((await stack.post("/api/dev", { command: "life_density", value: 0 })).status).toBe(200);
    expect((await stack.post("/api/dev", { command: "life_clear" })).status).toBe(200);
    await expect.poll(async () => { const s = await sceneState(scene); return [s.density, s.friend]; }).toEqual([0, null]);
    // One vote already counted.
    await stack.chat([{ author: "@vota_rock", text: "2" }]);
    await expect.poll(counts, { timeout: 15_000 }).toEqual(["1 Cumbia 0 votos", "2 Rock 1 voto", "3 Pop 0 votos"]);
    expect(sceneReceived(scene, "interaction")).toEqual([]);

    await stack.chat([{ author: "@ana", text: "Estelita, jugá con otro perro" }]);
    await expect.poll(() => sceneReceived(scene, "interaction").map((m) => m.kind), { timeout: 10_000 }).toEqual(["play_friend"]);
    await expect.poll(async () => (await sceneState(scene)).friend !== null, { timeout: 20_000 }).toBe(true);
    expect(await counts()).toEqual(["1 Cumbia 0 votos", "2 Rock 1 voto", "3 Pop 0 votos"]);
    // The next vote is the only thing that moves the count: the request added nothing that was still on its way.
    await stack.chat([{ author: "@vota_pop", text: "3" }]);
    await expect.poll(counts).toEqual(["1 Cumbia 0 votos", "2 Rock 1 voto", "3 Pop 1 voto"]);
    expect(await scene.locator("#vote .vote-row").count(), "no vibe, speed or anything else was voted").toBe(0);
  });
});
