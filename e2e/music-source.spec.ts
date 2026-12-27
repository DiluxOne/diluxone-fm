// "Qué música suena" (#569, C6 and C7) in a real Chromium: Administración > Música changes where the music comes from,
// validated and audited, the scene's track is replaced within 10 s in both directions, and the page shows the source
// and the title on air; with no track that can be played, the radio composes and Música and Inicio say why.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { audited, consoleErrors, settings } from "./helpers/admin";

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz).
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

// Six approved tracks of cumbia, rock and pop in every vibe, 90 s long (longer than a test step, so the scene never
// reports an early end); `files`: false leaves the manifest without its files (C7's "Faltan los archivos").
const SECONDS = 90;
function seedLibrary(files: boolean) {
  return (dataDir: string) => {
    const dir = path.join(dataDir, "library");
    const tracks = ["cumbia", "rock", "pop"].flatMap((genre) =>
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
    fs.mkdirSync(dir, { recursive: true });
    if (files) {
      const source = path.join(dir, "source.mp3");
      fs.writeFileSync(source, mp3(Math.ceil((SECONDS * 44_100) / 1152)));
      for (const t of tracks) {
        fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
        fs.linkSync(source, path.join(dir, t.file));
      }
    }
    fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
  };
}

const onAir = (page: Page) => page.evaluate(() => (window as any).FM.debug.state().library?.id ?? null);

async function open(page: Page, stack: Stack, route: string) {
  await page.goto(`${stack.controlUrl}/#/${route}`);
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  return section;
}

test.describe("Qué música suena: switching the source", () => {
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", {}, seedLibrary(true));
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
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

  test("C6: an admin turns Qué música suena to Compuesta en tiempo real and back; the scene follows within 10 s and the page names the source and title", async ({ page }) => {
    const errors = consoleErrors(page);
    const section = await open(page, stack, "musica");
    const select = section.locator("#music-source");
    const now = section.locator("#music-source-now");
    await expect(select).toHaveValue("library");
    await expect.poll(() => onAir(scene), { timeout: 30_000 }).not.toBeNull();
    await expect(now).toHaveText(/^Ahora suena: Tema ya creado · (Cumbia|Rock|Pop) /);
    await expect(section.locator("#music-source-reason")).toBeHidden();

    // To live: saved with its Guardar, audited, and the library track gives way to a composed one within 10 s.
    await select.selectOption("live");
    await section.locator("#music-source-save").click();
    await expect(page.locator("#toasts .toast").last()).toContainText("Compuesta en tiempo real");
    await expect.poll(async () => (await settings(stack)).library.source).toBe("live");
    await expect.poll(() => onAir(scene), { timeout: 10_000 }).toBeNull();
    await expect(now).toHaveText(/^Ahora suena: Compuesta en tiempo real · .+/, { timeout: 10_000 });
    const title = (await now.textContent())!.replace(/^Ahora suena: Compuesta en tiempo real · /, "");
    await expect.poll(() => scene.evaluate(() => (window as any).FM.debug.state().track.title), { timeout: 10_000 }).toBe(title);
    const audit = (await audited(stack, "settings.update")).find((a) => a.details?.changed?.library?.source === "live");
    expect(audit?.actor, "audited with who made it").toBeTruthy();

    // Back to library: the scene plays a library track within 10 s, and the page names it.
    await select.selectOption("library");
    await section.locator("#music-source-save").click();
    await expect.poll(async () => (await settings(stack)).library.source).toBe("library");
    await expect.poll(() => onAir(scene), { timeout: 10_000 }).not.toBeNull();
    await expect(now).toHaveText(/^Ahora suena: Tema ya creado · (Cumbia|Rock|Pop) /, { timeout: 10_000 });
    expect((await audited(stack, "settings.update")).some((a) => a.details?.changed?.library?.source === "library")).toBe(true);

    // Valores de fábrica fills "Temas ya creados" without saving: a draft for live goes back, nothing to save.
    await select.selectOption("live");
    await expect(section.locator("#music-source-save")).toBeEnabled();
    await section.locator("#music-source-defaults").click();
    await expect(select).toHaveValue("library");
    await expect(section.locator("#music-source-save")).toBeDisabled();

    // A bad value never reaches the settings.
    const bad = await stack.post("/api/settings", { library: { source: "radio" } });
    expect(bad.status).toBe(400);
    expect((await settings(stack)).library.source).toBe("library");
    expect(errors).toEqual([]);
  });
});

test.describe("Qué música suena: nothing the library can play", () => {
  let stack: Stack;

  test.beforeAll(async () => {
    stack = await startStack("production", {}, seedLibrary(false));
  });
  test.afterAll(async () => {
    await stack?.stop();
  });
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  });

  test("C7: with the tracks' files missing the radio composes, and Música and Inicio say why", async ({ page }) => {
    const errors = consoleErrors(page);
    const section = await open(page, stack, "musica");
    await expect(section.locator("#music-source")).toHaveValue("library");
    await expect(section.locator("#music-source-now")).toHaveText(/^Ahora suena: Compuesta en tiempo real · /, { timeout: 20_000 });
    await expect(section.locator("#music-source-reason")).toHaveText("Se compone en tiempo real: Faltan los archivos de los temas.");
    const home = await open(page, stack, "inicio");
    const card = home.locator("#home-cards .card", { hasText: "Qué música suena" });
    await expect(card).toContainText("Compuesta en tiempo real");
    await expect(card).toContainText("Faltan los archivos de los temas");
    expect(errors).toEqual([]);
  });
});
