// The closed vote (#486): with a library that plays three genres, the block's vote offers them numbered 1 to 3, the
// chat answers with the number or the name, and the scene shows the options with their live counts (labels and
// counts only) in the vote panel and in the strip's "Votación:" line, in a real Chromium at 1280×720.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

const stripMessages = require("../scene/strip-messages.js");

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz).
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

// Six approved tracks (library.minApproved) for cumbia, rock and pop in every vibe: three eligible genres.
function seedThreeGenres(dataDir: string) {
  const dir = path.join(dataDir, "library");
  const tracks = ["cumbia", "rock", "pop"].flatMap((genre) =>
    ["tranqui", "arriba", "de noche"].flatMap((vibe) =>
      Array.from({ length: 6 }, (_, i) => {
        const id = `${genre}-${vibe.replace(" ", "-")}-0${i + 1}`;
        return {
          id, genre, vibe, file: `${genre}-${vibe.replace(" ", "-")}/${id}.mp3`, durationSeconds: 26.122, bpm: 100, key: null, loudnessLufs: -16, gainDb: 0,
          sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status: "approved", rating: null, importedAt: "2026-12-16T12:00:00.000Z",
          provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: `instrumental ${genre}` },
        };
      }),
    ),
  );
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), mp3(20));
  }
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
}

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

  // #515: the panel only shows at its moments; on a scene with a fake clock, two quiet minutes after the vote opened
  // on it the panel is hidden and the vote is only the band's line.
  test("two quiet minutes into the vote the panel is hidden and the vote is the band's line (#515 C1)", async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await page.clock.install();
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      // The vote opens on this scene: the panel is up for its moment.
      await expect(page.locator("#vote")).toHaveClass(/\bon\b/, { timeout: 15_000 });
      await page.clock.fastForward("02:00");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
      await expect(page.locator("#strip-text")).toHaveText(/^Votación: /, { timeout: 30_000 });
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
    } finally {
      await page.close();
    }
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

  test("while the panel is up the band carries no vote line, and the panel's one countdown is the controller's close (#515 C3)", async () => {
    await stack.chat([{ author: "@cuenta_c3", text: "3" }]);
    await expect(scene.locator("#vote")).toHaveClass(/\bon\b/);
    const closesAt = (await stack.config()).block.closesAt as number;
    for (let i = 0; i < 5; i++) {
      const seen = await scene.evaluate(() => ({
        now: Date.now(),
        panel: document.getElementById("vote")!.classList.contains("on"),
        head: document.querySelector("#vote .vote-head")!.textContent!,
        band: document.getElementById("strip")!.classList.contains("on") ? document.getElementById("strip-text")!.textContent! : "",
      }));
      if (!seen.panel) break;
      expect(seen.band).not.toMatch(/Votación|\d+:\d\d/);
      const m = seen.head.match(/cierra en (\d+):(\d\d)/);
      expect(m, seen.head).not.toBeNull();
      expect(seen.head.match(/\d+:\d\d/g)).toHaveLength(1);
      expect(Math.abs(Number(m![1]) * 60 + Number(m![2]) - (closesAt - seen.now) / 1000)).toBeLessThanOrEqual(1);
      await scene.waitForTimeout(1000);
    }
  });

  test("a vote that moves the count brings the panel up for its moment, and it hides after (#515 C2)", async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await page.clock.install();
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      await expect(page.locator("#vote .vote-options")).toHaveCount(1, { timeout: 15_000 });
      await page.clock.fastForward("01:00");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
      await stack.chat([{ author: "@mueve_uno", text: "1" }]);
      await expect(page.locator("#vote")).toHaveClass(/\bon\b/);
      await page.clock.fastForward("00:25");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
    } finally {
      await page.close();
    }
  });

  test("Votación de la música in Administración switches the next vote to the open one, and back (C5)", async ({ page }) => {
    await page.goto(`${stack.controlUrl}/#/claude`);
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
