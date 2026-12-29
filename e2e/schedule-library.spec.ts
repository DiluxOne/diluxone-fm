// With no vote the schedule plays the library (#561, C5): on a development stack whose library has cumbia, rock and
// pop approved in "arriba" and "tranqui", the radio's clock forced to 13:00 (a reggae hour of the schedule) puts a
// library track on air instead of composed reggae, and the track's title, the band's "Suena:" and the vote panel's
// "ahora" and options all name the genre really on air, in a real Chromium at 1280×720.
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

// Six approved tracks (library.minApproved) of cumbia, rock and pop in "arriba" and "tranqui": no reggae, no "de noche".
// Each lasts 90 s, longer than the test, so the scene never reports an early end that turns the library off for the
// block (controller.ts LIBRARY_MAX_EARLY_ENDS); one file, hard-linked into every bucket, keeps the folder small.
const SECONDS = 90;
function seedLibrary(dataDir: string) {
  const dir = path.join(dataDir, "library");
  const tracks = ["cumbia", "rock", "pop"].flatMap((genre) =>
    ["tranqui", "arriba"].flatMap((vibe) =>
      Array.from({ length: 6 }, (_, i) => {
        const id = `${genre}-${vibe}-0${i + 1}`;
        return {
          id, genre, vibe, file: `${genre}-${vibe}/${id}.mp3`, durationSeconds: SECONDS, bpm: 100, key: null, loudnessLufs: -16, gainDb: 0,
          sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status: "approved", rating: null, importedAt: "2026-12-16T12:00:00.000Z",
          provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: `instrumental ${genre}` },
        };
      }),
    ),
  );
  // 1152 samples a frame at 44.1 kHz.
  const source = path.join(dir, "source.mp3");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(source, mp3(Math.ceil((SECONDS * 44_100) / 1152)));
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.linkSync(source, path.join(dir, t.file));
  }
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
}

// The band with only "Suena:" on, every 10 s, so the test reads it without waiting for the whole rotation.
const PLAYING_ONLY = { items: stripMessages.defaults().map((m: any) => (m.id === "playing" ? { ...m, everySec: 10, showSec: 60 } : { ...m, enabled: false })) };

type OnAir = { genre: string; style?: string; vibe: string; title: string; library: string | null };
const onAir = (page: Page): Promise<OnAir> =>
  page.evaluate(() => {
    const s = (window as any).FM.debug.state();
    return { genre: s.target.genre, style: s.target.style, vibe: s.target.vibe, title: s.track.title, library: s.library?.id ?? null };
  });

test.describe("with no vote the schedule plays the library", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", { screenMessages: PLAYING_ONLY }, seedLibrary);
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
    // The fixtures are silent frames: muted, the page's watchdog (scene/director.js) never climbs to its reload, which
    // on a slow machine came mid-test and left the scene on its own schedule while it reconnected.
    await stack.post("/api/dev", { command: "mute", muted: true });
    await expect.poll(() => scene.evaluate(() => Boolean((window as any).Tone?.getDestination().mute)), { timeout: 20_000 }).toBe(true);
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  });

  test("at 13:00, a reggae hour, a library track plays and its title, Suena: and the vote panel agree (C5)", async () => {
    await stack.post("/api/dev", { command: "clock", hour: 13, speed: 1 });
    // A library genre on air, not the schedule's reggae, with a library track of that genre and vibe.
    await expect
      .poll(async () => {
        const now = await onAir(scene);
        const label = stripMessages.playingLabel(now);
        return now.genre !== "reggae" && Boolean(now.library?.startsWith(`${now.genre}-${now.vibe === "upbeat" ? "arriba" : "tranqui"}-`)) && now.title.toLowerCase() === String(label).toLowerCase();
      }, { timeout: 30_000 })
      .toBe(true);
    const now = await onAir(scene);
    expect(["cumbia", "rock", "pop"]).toContain(now.genre);
    const label = stripMessages.playingLabel(now);
    // The band's "Suena:" names the same music.
    await expect(scene.locator("#strip-text")).toHaveText(new RegExp(`^Suena: ${String(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i"), { timeout: 30_000 });
    // The vote panel: "ahora" is the music on air, and the options are the library's genres, the one on air among them.
    await expect(scene.locator("#vote .vote-now")).toHaveText(`ahora: ${label}`, { timeout: 30_000 });
    const options = await scene.locator("#vote .vote-option .vote-label").allTextContents();
    expect(options.map((o) => o.toLowerCase()).sort()).toEqual(["cumbia", "pop", "rock"]);
    // Nothing on the scene names reggae.
    expect(await scene.locator("#strip").innerText()).not.toMatch(/reggae/i);
    expect(await scene.locator("#vote").textContent()).not.toMatch(/reggae/i);
  });
});
