// The library-only genres (#575, C6) in a real Chromium at 1280×720: on a development stack whose temporary
// FM_DATA_DIR holds small fixture MP3s and an approved manifest of salsa, rock and pop in every vibe, the vote panel
// offers "Salsa" as a numbered option, and once the chat votes for it and the block ends, a salsa library track is on
// air with its title, the band's "Suena:" and the panel's "ahora" naming it.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { bandTurnMs } from "./helpers/band-turn.mts";

const stripMessages = require("../scene/strip-messages.js");

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz).
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

// Six approved tracks (library.minApproved) of salsa, rock and pop in every vibe, 90 s long (longer than the test, so
// the scene never reports an early end); one small file, hard-linked into every bucket.
const SECONDS = 90;
function seedLibrary(dataDir: string) {
  const dir = path.join(dataDir, "library");
  const tracks = ["salsa", "rock", "pop"].flatMap((genre) =>
    ["tranqui", "arriba", "de noche"].flatMap((vibe) =>
      Array.from({ length: 6 }, (_, i) => {
        const slug = vibe.replace(" ", "-");
        const id = `${genre}-${slug}-0${i + 1}`;
        return {
          id, genre, vibe, file: `${genre}-${slug}/${id}.mp3`, durationSeconds: SECONDS, bpm: 100, key: null, loudnessLufs: -16, gainDb: 0,
          sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status: "approved", rating: null, importedAt: "2026-12-16T12:00:00.000Z",
          provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: `instrumental ${genre}` },
        };
      }),
    ),
  );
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

// A new block shows its moments first ("Arranca un bloque de…", "♪ …"), so its line gets as long as they can take (#646),
// plus what an expect waits on a loaded machine (playwright.config.ts).
const SUENA_MS = bandTurnMs(["round", "track"]) + 20_000;

// The options as the panel paints them: "3 Salsa 0 votos".
const optionTexts = (page: Page) => page.evaluate(() => [...document.querySelectorAll("#vote .vote-option")].map((o) => [...o.children].map((c) => c.textContent).join(" ")));

type OnAir = { genre: string; style?: string; vibe: string; title: string; library: string | null };
const onAir = (page: Page): Promise<OnAir> =>
  page.evaluate(() => {
    const s = (window as any).FM.debug.state();
    return { genre: s.target.genre, style: s.target.style, vibe: s.target.vibe, title: s.track.title, library: s.library?.id ?? null };
  });
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test.describe("the library-only genres on air", () => {
  test.describe.configure({ mode: "serial" });
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", { screenMessages: PLAYING_ONLY }, seedLibrary);
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    // Silent fixtures: muted, so the page's own watchdog never reloads it mid-test.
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

  test("#575 C6: the vote panel offers Salsa as a numbered option, and a vote for it puts a salsa track on air with its title", async () => {
    test.setTimeout(90_000 + SUENA_MS); // the suite's own limit, and the wait for the band's line
    // The vote panel: salsa is one of the three playable genres, numbered in catalog order after rock and pop.
    await expect.poll(() => optionTexts(scene), { timeout: 30_000 }).toEqual(["1 Rock 0 votos", "2 Pop 0 votos", "3 Salsa 0 votos"]);
    await stack.chat([
      { author: "@vota_a", text: "3" },
      { author: "@vota_b", text: "#3" },
      { author: "@vota_c", text: "3" },
    ]);
    await expect.poll(() => optionTexts(scene)).toEqual(["1 Rock 0 votos", "2 Pop 0 votos", "3 Salsa 3 votos"]);

    // The block ends: salsa wins and a salsa library track plays, never composed.
    await stack.endBlock();
    await expect
      .poll(async () => {
        const now = await onAir(scene);
        return now.genre === "salsa" && Boolean(now.library?.startsWith("salsa-")) && now.title.startsWith("Salsa ");
      }, { timeout: 30_000 })
      .toBe(true);
    const now = await onAir(scene);
    const label = String(stripMessages.playingLabel(now));
    expect(label).toMatch(/^salsa (tranqui|arriba|de noche)$/);
    expect(now.title.toLowerCase()).toBe(label);
    // The band's "Suena:" and the panel's "ahora" name the salsa on air.
    await expect(scene.locator("#strip-text")).toHaveText(new RegExp(`^Suena: ${escape(label)}`, "i"), { timeout: SUENA_MS });
    await expect(scene.locator("#vote .vote-now")).toHaveText(`ahora: ${label}`, { timeout: 30_000 });
  });
});
