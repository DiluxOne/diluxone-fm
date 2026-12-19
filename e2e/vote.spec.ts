// The closed vote (#486): with a library that plays three genres, the block's vote offers them numbered 1 to 3, the
// chat answers with the number or the name, and the scene shows the options with their live counts (labels and
// counts only) in the vote panel and in the strip's "Votación:" line, in a real Chromium at 1280×720.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { seedThreeGenres } from "./helpers/three-genres";

const stripMessages = require("../scene/strip-messages.js");

// The strip with only the vote line on, every 10 s, so the test reads it without waiting for the whole rotation.
const VOTE_ONLY = { items: stripMessages.defaults().map((m: any) => (m.id === "vote" ? { ...m, everySec: 10, showSec: 60 } : { ...m, enabled: false })) };

test.describe("the closed vote on air", () => {
  test.describe.configure({ mode: "serial" });
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", { screenMessages: VOTE_ONLY }, seedThreeGenres);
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
  });

  test("the vote panel and the strip show the numbered options with their live counts and no author (C3)", async () => {
    // From the moment the vote opens, before anyone votes: the three options at 0.
    await expect(scene.locator("#vote .vote-options")).toHaveText("1 Cumbia 0 · 2 Rock 0 · 3 Pop 0", { timeout: 15_000 });
    await stack.chat([
      { author: "@vota_dos", text: "2" },
      { author: "@vota_rock", text: "rock" },
      { author: "@vota_tres", text: "#3" },
      { author: "@vota_reggae", text: "reggae" },
    ]);
    await expect(scene.locator("#vote .vote-options")).toHaveText("1 Cumbia 0 · 2 Rock 2 · 3 Pop 1");
    await expect(scene.locator("#strip-text")).toHaveText(/^Votación: 1 Cumbia 0 · 2 Rock 2 · 3 Pop 1 · cierra en \d+:\d\d$/, { timeout: 30_000 });
    // Labels and counts only: no handle, no message, and reggae (not an option) nowhere.
    for (const text of [await scene.locator("#vote").innerText(), await scene.locator("#strip").innerText()]) {
      expect(text).not.toMatch(/vota_|@|reggae/i);
    }
  });

  test("Votación de la música in Administración switches the next vote to the open one, and back (C5)", async ({ page }) => {
    await page.goto(`${stack.controlUrl}/#/musica`);
    const select = page.locator("#vote-mode");
    await expect(select).toHaveValue("closed");
    await select.selectOption("open");
    await expect(page.locator("#vote-note")).toContainText("cualquier género");
    await expect.poll(() => JSON.parse(fs.readFileSync(path.join(stack.dataDir, "settings.json"), "utf8")).vote).toEqual({ mode: "open" });
    // The vote already open keeps its options until it closes; the next one is today's open vote.
    await expect(scene.locator("#vote .vote-options")).toHaveCount(1);
    await stack.endBlock();
    await expect(scene.locator("#vote .vote-options")).toHaveCount(0);
    await stack.chat([{ author: "@abierta", text: "reggae" }]);
    await expect(scene.locator("#vote")).toContainText("reggae");
    // Closed again: the options come back at the next opening.
    await select.selectOption("closed");
    await expect(page.locator("#vote-note")).toContainText("3 géneros");
    await stack.endBlock();
    await expect(scene.locator("#vote .vote-options")).toHaveText(/^1 \S+ 0 · 2 \S+ 0 · 3 \S+ 0$/);
  });
});
