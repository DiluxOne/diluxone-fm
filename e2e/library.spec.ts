// Administración > Sala de escucha > Temas nuevos (#485): the library's pending tracks by bucket, each played in the
// page only (from the control server, behind the guard, started by a click), and Aprobar, Descartar and 1 to 5
// changing the manifest, in a real Chromium, in both modes.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ROOT, startStack, type Mode, type Stack } from "./stack";

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz): an MP3 Chromium plays.
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

function track(id: string, status: string) {
  const [genre, vibe] = [id.split("-")[0], id.split("-")[1]];
  return {
    id, genre, vibe, file: `${genre}-${vibe}/${id}.mp3`, durationSeconds: 26.122, bpm: 92, key: "A minor", loudnessLufs: -18, gainDb: 2,
    sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status, rating: null, importedAt: "2026-12-16T12:00:00.000Z",
    provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: "instrumental cumbia, accordion" },
  };
}

// These tracks in FM_DATA_DIR/library, each with a small MP3.
const seed = (tracks: ReturnType<typeof track>[]) => (dataDir: string) => {
  const dir = path.join(dataDir, "library");
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), mp3(1000));
  }
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
};
// Three pending cumbias, an approved reggae and a discarded one.
const seedLibrary = seed([track("cumbia-tranqui-01", "pending"), track("cumbia-tranqui-02", "pending"), track("cumbia-tranqui-03", "pending"), track("reggae-arriba-01", "approved"), track("reggae-arriba-02", "discarded")]);
// 90 pending tracks, 30 in each of three buckets.
const BUCKETS = ["cumbia-tranqui", "rock-arriba", "reggae-arriba"];
const seedNinety = seed(Array.from({ length: 90 }, (_, i) => track(`${BUCKETS[i % 3]}-${String(Math.floor(i / 3) + 1).padStart(2, "0")}`, "pending")));

// The station's tracks as the records hold them (#596: rows in the database, read with the store's own API).
const manifest = (stack: Stack) => JSON.parse(execFileSync(process.execPath, ["e2e/helpers/library-seed.mts", "view", stack.dataDir], { cwd: ROOT, encoding: "utf8" })) as { id: string; status: string; rating: number | null; name: string | null }[];
const item = (id: string) => `[data-library-track="${id}"]`;
const rowIds = (page: Page) => page.locator("#library-tracks [data-library-track]").evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.libraryTrack));

for (const mode of ["development", "production"] as Mode[]) {
  test.describe(`Temas nuevos · ${mode}`, () => {
    test.describe.configure({ mode: "serial" });
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode, {}, seedLibrary);
    });

    test.afterAll(async () => {
      await stack?.stop();
    });

    test.afterEach(async ({}, testInfo) => {
      if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    });

    test("Temas nuevos opens on Pendientes, and each of the four filters shows exactly its tracks with its count", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      const filter = (f: string) => page.locator(`[data-library-filter="${f}"]`);
      await expect(filter("pending")).toHaveAttribute("aria-checked", "true");
      await expect(filter("pending")).toHaveText("Pendientes (3)");
      await expect(filter("approved")).toHaveText("Aprobados (1)");
      await expect(filter("discarded")).toHaveText("Descartados (1)");
      await expect(filter("all")).toHaveText("Todos (5)");
      expect(await rowIds(page)).toEqual(["cumbia-tranqui-01", "cumbia-tranqui-02", "cumbia-tranqui-03"]);
      await filter("approved").click();
      await expect(filter("approved")).toHaveAttribute("aria-checked", "true");
      await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(1);
      expect(await rowIds(page)).toEqual(["reggae-arriba-01"]);
      await filter("discarded").click();
      await expect(page.locator(item("reggae-arriba-02"))).toHaveCount(1);
      expect(await rowIds(page)).toEqual(["reggae-arriba-02"]);
      await filter("all").click();
      await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(5);
      await filter("pending").click();
      await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(3);
    });

    test("Temas nuevos shows each row's status as a badge that passes axe's color contrast under light and dark", async ({ page }) => {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${stack.controlUrl}/#/escucha`);
        await page.locator('[data-library-filter="all"]').click();
        await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(5);
        for (const [id, text] of [["cumbia-tranqui-01", "Pendiente"], ["reggae-arriba-01", "Aprobado"], ["reggae-arriba-02", "Descartado"]]) {
          await expect(page.locator(`${item(id)} .badge`)).toHaveText(text);
        }
        const { violations } = await new AxeBuilder({ page }).include("#library-tracks").withRules(["color-contrast"]).analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), scheme).toEqual([]);
      }
    });

    test("Temas nuevos selects a whole genre and vibe group with its own Seleccionar todo, and only that group's shown rows", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      await page.locator('[data-library-filter="all"]').click();
      await page.locator('[data-library-select-group="reggae-arriba"]').check();
      await expect(page.locator("#library-selected")).toHaveText("2 seleccionados");
      for (const id of ["reggae-arriba-01", "reggae-arriba-02"]) await expect(page.locator(`${item(id)} [data-library-select]`)).toBeChecked();
      for (const id of ["cumbia-tranqui-01", "cumbia-tranqui-02", "cumbia-tranqui-03"]) await expect(page.locator(`${item(id)} [data-library-select]`)).not.toBeChecked();
      await expect(page.locator('[data-library-select-group="cumbia-tranqui"]')).not.toBeChecked();
      // Under Pendientes the reggae group has no shown row: the filter's change cleared the selection.
      await page.locator('[data-library-filter="pending"]').click();
      await expect(page.locator("#library-selected")).toHaveText("0 seleccionados");
      await page.locator('[data-library-select-group="cumbia-tranqui"]').check();
      await expect(page.locator("#library-selected")).toHaveText("3 seleccionados");
      await page.locator('[data-library-select-group="cumbia-tranqui"]').uncheck();
      await expect(page.locator("#library-selected")).toHaveText("0 seleccionados");
    });

    test("Temas nuevos lists the pending tracks by bucket, plays one in the page, approves, discards and rates, and sends one back to pending", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      const bucket = page.locator(`[data-library-bucket="cumbia-tranqui"]`);
      await expect(bucket.locator("[data-library-track]")).toHaveCount(3);
      await expect(page.locator("#library-summary")).toContainText("Cumbia tranqui");
      // Each track by its friendly id and name, never its file: no hex name anywhere on the page (#596).
      expect(await page.locator("body").innerText()).not.toMatch(/[0-9a-f]{64}|\.mp3/);
      // The approved reggae is in the summary, never in the pending list.
      await expect(page.locator(item("reggae-arriba-01"))).toHaveCount(0);

      // The page-only player: the track's audio comes from the control server, by its id; the button stops it.
      const play = page.locator(`${item("cumbia-tranqui-01")} [data-library-play]`);
      const asked = page.waitForRequest((r) => r.url().endsWith("/api/library/cumbia-tranqui-01/audio"));
      await play.click();
      await asked;
      await expect(play).toHaveText("■ Detener", { timeout: 10_000 });
      await expect(page.locator("#listening-now")).toContainText("cumbia-tranqui-01");
      await play.click();
      await expect(play).toHaveText("▶ Escuchar");

      // 1 to 5: the manifest keeps it.
      await page.locator(`${item("cumbia-tranqui-01")} [data-library-rating="4"]`).click();
      await expect(page.locator(`${item("cumbia-tranqui-01")} [data-library-rating="4"]`)).toHaveAttribute("aria-pressed", "true");
      expect(manifest(stack).find((t) => t.id === "cumbia-tranqui-01")?.rating).toBe(4);

      // Aprobar and Descartar: the track leaves the pending list and the manifest changes.
      await page.locator(`${item("cumbia-tranqui-01")} [data-library-action="approve"]`).click();
      await expect(page.locator(item("cumbia-tranqui-01"))).toHaveCount(0);
      expect(manifest(stack).find((t) => t.id === "cumbia-tranqui-01")?.status).toBe("approved");
      await page.locator(`${item("cumbia-tranqui-02")} [data-library-action="discard"]`).click();
      await expect(page.locator(item("cumbia-tranqui-02"))).toHaveCount(0);
      expect(manifest(stack).find((t) => t.id === "cumbia-tranqui-02")?.status).toBe("discarded");
      await expect(bucket.locator("[data-library-track]")).toHaveCount(1);
      await expect(page.locator("#library-summary tbody tr", { hasText: "Cumbia tranqui" })).toContainText("1");

      // Volver a pendiente: the approved track, found under Aprobados, comes back to the pending list.
      await page.locator('[data-library-filter="approved"]').click();
      await expect(page.locator(`${item("cumbia-tranqui-01")} [data-library-action="approve"]`)).toBeHidden();
      await page.locator(`${item("cumbia-tranqui-01")} [data-library-action="pending"]`).click();
      await expect(page.locator(item("cumbia-tranqui-01"))).toHaveCount(0);
      expect(manifest(stack).find((t) => t.id === "cumbia-tranqui-01")?.status).toBe("pending");
      await page.locator('[data-library-filter="pending"]').click();
      await expect(page.locator(`${item("cumbia-tranqui-01")} .badge`)).toHaveText("Pendiente");
    });

    // #501: each row shows the track's own name and edits it; a bad or repeated name shows the reason and changes nothing.
    test("Temas nuevos names a track, shows its name, and refuses an invalid or duplicate one with the reason", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      const row = page.locator(item("cumbia-tranqui-03"));
      const field = row.locator("[data-library-name-field]");
      const save = row.locator("[data-library-name-save]");
      const error = row.locator(".library-name-error");
      await expect(field).toHaveValue("");
      await expect(row.locator(".library-track-head strong")).toHaveText("Cumbia tranqui");

      await field.fill("Brisa en la rambla");
      await save.click();
      await expect(page.locator(item("cumbia-tranqui-03")).locator(".library-track-head strong")).toHaveText("Cumbia tranqui · Brisa en la rambla");
      await expect(page.locator(item("cumbia-tranqui-03")).locator("[data-library-name-field]")).toHaveValue("Brisa en la rambla");
      expect((manifest(stack).find((t) => t.id === "cumbia-tranqui-03") as { name?: string }).name).toBe("Brisa en la rambla");

      // A duplicate (case and accents ignored) on another row: the reason on that row, the manifest untouched.
      const before = JSON.stringify(manifest(stack));
      const other = page.locator(item("cumbia-tranqui-01"));
      await other.locator("[data-library-name-field]").fill("BRISA EN LA RÁMBLA");
      await other.locator("[data-library-name-save]").click();
      await expect(other.locator(".library-name-error")).toContainText("already");
      // An artist's name: refused with its reason.
      await field.fill("Una de Soda Stereo");
      await page.locator(item("cumbia-tranqui-03")).locator("[data-library-name-save]").click();
      await expect(error).toContainText("names");
      expect(JSON.stringify(manifest(stack))).toBe(before);
      await expect(row.locator(".library-track-head strong")).toHaveText("Cumbia tranqui · Brisa en la rambla");
    });
  });
}

for (const mode of ["development", "production"] as Mode[]) {
  test.describe(`Temas nuevos in bulk · ${mode}`, () => {
    test.describe.configure({ mode: "serial" });
    let stack: Stack;

    test.beforeAll(async () => {
      stack = await startStack(mode, {}, seedNinety);
    });

    test.afterAll(async () => {
      await stack?.stop();
    });

    test.afterEach(async ({}, testInfo) => {
      if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    });

    test("Temas nuevos approves 90 pending tracks with Seleccionar todo, Aprobar and one confirmation, in one request and without a reload", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      await expect(page.locator('[data-library-filter="pending"]')).toHaveText("Pendientes (90)");
      await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(90);
      // A mark on the window: a reload or a navigation would lose it.
      await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
      const batches: string[] = [];
      page.on("request", (r) => r.url().endsWith("/api/library/batch") && batches.push(r.postData() || ""));
      await expect(page.locator('[data-library-bulk="approve"]')).toBeDisabled();

      await page.locator("#library-select-all").check();
      await expect(page.locator("#library-selected")).toHaveText("90 seleccionados");
      const dialog = page.waitForEvent("dialog");
      const clicked = page.locator('[data-library-bulk="approve"]').click();
      const d = await dialog;
      expect(d.message()).toBe("¿Aprobar 90 temas?");
      await d.accept();
      await clicked;

      await expect(page.locator('[data-library-filter="pending"]')).toHaveText("Pendientes (0)");
      await expect(page.locator('[data-library-filter="approved"]')).toHaveText("Aprobados (90)");
      await expect(page.locator("#library-tracks [data-library-track]")).toHaveCount(0);
      for (const title of ["Cumbia tranqui", "Rock arriba", "Reggae arriba"]) {
        await expect(page.locator("#library-summary tbody tr", { hasText: title })).toContainText("30");
        await expect(page.locator("#library-summary tbody tr", { hasText: title })).toContainText("Sí");
      }
      expect(batches.length).toBe(1);
      expect(JSON.parse(batches[0]).ids).toHaveLength(90);
      expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
      expect(manifest(stack).every((t) => t.status === "approved")).toBe(true);
    });

    test("Temas nuevos discards a selection in bulk, and sends the discarded tracks back to pending in bulk", async ({ page }) => {
      await page.goto(`${stack.controlUrl}/#/escucha`);
      page.on("dialog", (d) => d.accept());
      await page.locator('[data-library-filter="approved"]').click();
      for (const id of ["rock-arriba-01", "rock-arriba-02"]) await page.locator(`${item(id)} [data-library-select]`).check();
      await expect(page.locator("#library-selected")).toHaveText("2 seleccionados");
      await page.locator('[data-library-bulk="discard"]').click();
      await expect(page.locator('[data-library-filter="discarded"]')).toHaveText("Descartados (2)");
      await expect(page.locator('[data-library-filter="approved"]')).toHaveText("Aprobados (88)");
      expect(manifest(stack).filter((t) => t.status === "discarded").map((t) => t.id)).toEqual(["rock-arriba-01", "rock-arriba-02"]);

      await page.locator('[data-library-filter="discarded"]').click();
      await page.locator("#library-select-all").check();
      await page.locator('[data-library-bulk="pending"]').click();
      await expect(page.locator('[data-library-filter="pending"]')).toHaveText("Pendientes (2)");
      await expect(page.locator('[data-library-filter="discarded"]')).toHaveText("Descartados (0)");
      expect(manifest(stack).filter((t) => t.status === "pending").map((t) => t.id)).toEqual(["rock-arriba-01", "rock-arriba-02"]);
    });
  });
}
