// Administración > Sala de escucha (#457): every demo the page lists, and a track from the list, plays in a real
// Chromium with the scene's engine, in both modes. The button goes to "■ Detener", the page's audio graph is not
// silent, and it stops when pressed again or after the demo's 30 seconds.
import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "./fixtures";
import { ROOT, startStack, type Mode, type Stack } from "./stack";

// One track that played, so the list has something to play (e2e/helpers/records.mts track).
const seedTrack = (dataDir: string) => {
  execFileSync(process.execPath, ["e2e/helpers/records.mts", "track", dataDir], { cwd: ROOT });
};

// The loudest level (dBFS) the page's output reaches over `ms`, read with a Tone.Meter on the destination.
async function level(page: Page, ms = 3000): Promise<number> {
  return page.evaluate(async (ms) => {
    const Tone = (window as any).Tone;
    const meter = new Tone.Meter();
    Tone.getDestination().connect(meter);
    let max = -Infinity;
    for (let t = 0; t < ms; t += 100) {
      await new Promise((r) => setTimeout(r, 100));
      const v = meter.getValue();
      max = Math.max(max, ...(Array.isArray(v) ? v : [v]));
      if (max > -40) break;
    }
    Tone.getDestination().disconnect(meter);
    meter.dispose();
    return max;
  }, ms);
}

// The seeded track's ▶ (the radio may have recorded others since it started).
const TRACK = `#listening-table tbody tr:has-text("Cumbia de prueba") [data-play]`;

async function openRoom(page: Page, url: string) {
  await page.goto(`${url}/#/escucha`);
  await expect(page.locator("[data-demo]").first()).toBeVisible();
  await expect(page.locator(TRACK).first()).toBeVisible();
}

// Plays what the button plays, checks it sounds, and stops it with the same button.
async function playsAndStops(page: Page, button: string) {
  const b = page.locator(button);
  await b.click();
  await expect(b).toHaveText("■ Detener", { timeout: 10_000 });
  expect(await level(page), `${button} is not silent`).toBeGreaterThan(-70);
  await b.click();
  await expect(b).toHaveText("▶ Escuchar");
}

// The page's "[listening] load failed" records: what the console got, step and file.
function loadFailures(page: Page): Record<string, unknown>[] {
  const seen: Record<string, unknown>[] = [];
  page.on("console", async (msg) => {
    if (msg.type() === "warning" && msg.text().startsWith("[listening] load failed")) seen.push(await msg.args()[1].jsonValue());
  });
  return seen;
}

// A button that gave up loading: it went through "Cargando…" and is back to "▶ Escuchar" within 15 s of the click.
async function givesUp(page: Page, button: string) {
  const b = page.locator(button);
  const clicked = Date.now();
  await b.click();
  await expect(b).toHaveText("Cargando…");
  await expect(b).toHaveText("▶ Escuchar", { timeout: 16_000 });
  expect(Date.now() - clicked).toBeLessThan(16_500);
}

// Tone.start() that never resolves, and an audio context that never says it runs: Tone is wrapped as the page
// defines it (its exports are getters, so a Proxy, not an assignment).
async function stubToneStart(page: Page) {
  await page.addInitScript(() => {
    let tone: any;
    Object.defineProperty(window, "Tone", {
      configurable: true,
      get: () => tone,
      set(real: any) {
        const context = Object.getPrototypeOf(real.getContext());
        Object.defineProperty(context, "state", { configurable: true, get: () => "suspended" });
        tone = new Proxy(real, { get: (target, key) => (key === "start" ? () => new Promise(() => {}) : Reflect.get(target, key)) });
      },
    });
  });
}

for (const mode of ["development", "production"] as Mode[]) {
  test.describe(`Sala de escucha · ${mode}`, () => {
    test.describe.configure({ mode: "serial" });
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode, {}, seedTrack);
    });

    test.afterAll(async () => {
      await stack?.stop();
    });

    test.afterEach(async ({}, testInfo) => {
      if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    });

    test("C1: every demo listed plays within 10 s, is not silent, and stops when pressed again or at 30 s", async ({ page }) => {
      test.setTimeout(240_000);
      await openRoom(page, stack.controlUrl);
      const keys = await page.locator("[data-demo]").evaluateAll((all) => all.map((b) => (b as HTMLElement).dataset.demo!));
      expect(keys.length).toBeGreaterThanOrEqual(9);
      for (const key of keys) await playsAndStops(page, `[data-demo="${key}"]`);
      // The demo's own stop, 30 seconds after it starts.
      const first = page.locator(`[data-demo="${keys[0]}"]`);
      await first.click();
      await expect(first).toHaveText("■ Detener", { timeout: 10_000 });
      await expect(first).toHaveText("▶ Escuchar", { timeout: 35_000 });
    });

    test("C2: with 7 other control-center pages open in the same browser, each with its live state up, a demo still plays", async ({ page }) => {
      const others: Page[] = [];
      try {
        for (let i = 0; i < 7; i++) {
          const other = await page.context().newPage();
          await other.goto(`${stack.controlUrl}/#/inicio`);
          others.push(other);
        }
        for (const other of others) await expect.poll(() => other.evaluate(() => (window as any).FMLiveEvents.status().events)).toBeGreaterThan(0);
        await openRoom(page, stack.controlUrl);
        await playsAndStops(page, `[data-demo="cumbia/clasica"]`);
        const roles = await Promise.all([page, ...others].map((p) => p.evaluate(() => (window as any).FMLiveEvents.status().role)));
        expect(roles.filter((r) => r === "leader")).toHaveLength(1);
      } finally {
        for (const other of others) await other.close();
      }
    });

    test("C3: an engine script that never answers gives up within 15 s, names the file, and Reintentar plays once it goes through", async ({ page }) => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let requests = 0;
      await page.route("**/scene/genres.js", async (route) => {
        if (requests++ === 0) await gate;
        await route.continue().catch(() => {});
      });
      const failures = loadFailures(page);
      await openRoom(page, stack.controlUrl);
      const button = `[data-demo="zamba"]`;
      await givesUp(page, button);
      const item = page.locator("#listening-demos li", { has: page.locator(button) });
      await expect(item.getByRole("alert")).toHaveText("No se pudo escuchar: no se pudo cargar /scene/genres.js (se cortó a los 15 segundos)");
      await expect.poll(() => failures).toContainEqual(expect.objectContaining({ step: "script", file: "/scene/genres.js" }));
      release();
      await item.getByRole("button", { name: "Reintentar" }).click();
      await expect(page.locator(button)).toHaveText("■ Detener", { timeout: 10_000 });
      expect(await level(page)).toBeGreaterThan(-70);
      await expect(item.getByRole("alert")).toHaveCount(0);
      await page.locator(button).click();
    });

    test("C4: Tone.start() that never resolves gives up within 15 s and says the browser did not let the audio start", async ({ page }) => {
      await stubToneStart(page);
      const failures = loadFailures(page);
      await openRoom(page, stack.controlUrl);
      const button = `[data-demo="chacarera"]`;
      await givesUp(page, button);
      const item = page.locator("#listening-demos li", { has: page.locator(button) });
      await expect(item.getByRole("alert")).toHaveText("No se pudo escuchar: el navegador no dejó arrancar el audio");
      await expect(item.getByRole("button", { name: "Reintentar" })).toBeVisible();
      await expect.poll(() => failures).toContainEqual(expect.objectContaining({ step: "start" }));
    });

    test("C5: a track from the list plays within 10 s, is not silent, and stops when pressed again", async ({ page }) => {
      await openRoom(page, stack.controlUrl);
      await playsAndStops(page, TRACK);
    });

    test("C5: a track whose engine script never answers gives up within 15 s on its row, and Reintentar plays it", async ({ page }) => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let requests = 0;
      await page.route("**/scene/genres.js", async (route) => {
        if (requests++ === 0) await gate;
        await route.continue().catch(() => {});
      });
      await openRoom(page, stack.controlUrl);
      const button = TRACK;
      await givesUp(page, button);
      const row = page.locator("#listening-table tbody tr", { hasText: "Cumbia de prueba" });
      await expect(row.getByRole("alert")).toHaveText("No se pudo escuchar: no se pudo cargar /scene/genres.js (se cortó a los 15 segundos)");
      release();
      await row.getByRole("button", { name: "Reintentar" }).click();
      await expect(page.locator(button)).toHaveText("■ Detener", { timeout: 10_000 });
      expect(await level(page)).toBeGreaterThan(-70);
      await page.locator(button).click();
    });

    test("C5: a track whose Tone.start() never resolves gives up within 15 s and says the browser did not let the audio start", async ({ page }) => {
      await stubToneStart(page);
      await openRoom(page, stack.controlUrl);
      const button = TRACK;
      await givesUp(page, button);
      const row = page.locator("#listening-table tbody tr", { hasText: "Cumbia de prueba" });
      await expect(row.getByRole("alert")).toHaveText("No se pudo escuchar: el navegador no dejó arrancar el audio");
      await expect(row.getByRole("button", { name: "Reintentar" })).toBeVisible();
    });
  });
}
