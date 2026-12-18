// Administración in production (#460): every page opens with its main content and no console error, Inicio's
// preview of what goes on air shows and hides, and Sala de escucha rates a track that played (kept after a reload,
// audited with who did it). The radio starts over seeded records, so every table has rows. The demos are #457's.
import { test, expect, type Page } from "./fixtures";
import { startStack, until, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, records } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production", { review: { enabled: true, days: 30 } }, (dataDir) => {
    records("seed", dataDir, "0", "0.01", "1", "2");
    records("tables", dataDir, "3");
    records("track", dataDir);
  });
});
test.afterAll(async () => stack?.stop());
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

// Each page and what shows that it loaded: its heading and the content it fetched or built.
const PAGES: { route: string; title: string; content: string }[] = [
  { route: "inicio", title: "Inicio", content: "#home-cards .card h2:text-is('Transmisión')" },
  { route: "monitor", title: "Monitor", content: "#monitor-chat" },
  { route: "claude", title: "Claude", content: "#brain-now:has-text('Ahora:')" },
  { route: "pantalla", title: "En pantalla", content: "[data-screen=greetings]" },
  { route: "mensajes", title: "Mensajes en pantalla", content: "[data-msg-id=ai] [data-field=text]" },
  { route: "moderacion", title: "Moderación", content: "#strikes table, #strikes p" },
  { route: "pedidos", title: "Pedidos sin cubrir", content: "#pedidos-body tbody tr" },
  { route: "escucha", title: "Sala de escucha", content: "#listening-table tbody tr:has-text('Cumbia de prueba')" },
  { route: "seguridad", title: "Seguridad", content: "#security-table tbody tr" },
  { route: "registros", title: "Registros", content: "#rounds-table tbody tr" },
  { route: "resumen", title: "Resumen", content: "#stats-table tbody tr" },
  { route: "costos", title: "Costos", content: "#costs-table tbody tr, #costs-table p" },
  { route: "configuracion", title: "Configuración", content: "#config-general dt" },
];

async function open(page: Page, route: string) {
  await page.goto(`${stack.controlUrl}/#/${route}`);
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  return section;
}

test("C1: every Administración page opens with its main content and no console error", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  for (const p of PAGES) {
    const section = await open(page, p.route);
    await expect(section.locator("h1").first(), `[${p.route}] heading`).toHaveText(p.title);
    await expect(section.locator(p.content).first(), `[${p.route}] main content`).toBeVisible();
    await expect(page.locator(`#sidebar a[data-page="${p.route}"]`)).toHaveAttribute("aria-current", "page");
    // Whatever the page still fetches lands before the next one opens.
    await page.waitForLoadState("networkidle");
    expect(errors, `[${p.route}] console errors`).toEqual([]);
  }
  // Each page also opens from the sidebar, without a reload.
  await open(page, "inicio");
  for (const p of PAGES) {
    await page.locator(`#sidebar a[data-page="${p.route}"]`).click();
    await expect(page.locator(`section.page[data-page="${p.route}"]`)).toBeVisible();
    await expect(page.locator(`section.page[data-page="${p.route}"] ${p.content}`).first(), `[${p.route}] main content from the sidebar`).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});

test("C1: Inicio's preview shows what goes on air when asked, and hides again", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "inicio");
  const preview = section.locator("#home-preview");
  await expect(preview.getByRole("button", { name: "Mostrar" })).toBeVisible();
  await expect(preview.locator("a.preview")).toHaveCount(0);
  await preview.getByRole("button", { name: "Mostrar" }).click();
  // The stack has no FM_ONAIR_FRAME: the preview opens and says the frame only exists on the VM or at home.
  await expect(preview.locator("a.preview")).toBeVisible();
  await expect(preview.locator("a.preview")).toHaveAttribute("href", "#/monitor");
  await expect(preview.locator(".no-scene")).toBeVisible();
  await preview.getByRole("button", { name: "Ocultar" }).click();
  await expect(preview.locator("a.preview")).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "Mostrar" })).toBeVisible();
  // Leaving Inicio with it open closes it.
  await preview.getByRole("button", { name: "Mostrar" }).click();
  await open(page, "monitor");
  await open(page, "inicio");
  await expect(preview.getByRole("button", { name: "Mostrar" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("C1: Sala de escucha rates a track 1 to 5, keeps it after a reload and audits who did it", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "escucha");
  const row = section.locator("#listening-table tbody tr", { hasText: "Cumbia de prueba" }).first();
  await expect(row).toBeVisible();
  await row.locator('[data-rating="4"]').click();
  await expect(row.locator('[data-rating="4"]')).toHaveAttribute("aria-pressed", "true");
  await expect(row.locator('[data-rating="3"]')).toHaveAttribute("aria-pressed", "false");

  await page.reload();
  const again = page.locator("#listening-table tbody tr", { hasText: "Cumbia de prueba" }).first();
  await expect(again.locator('[data-rating="4"]')).toHaveAttribute("aria-pressed", "true");
  const [entry] = await audited(stack, "track.rate");
  expect(entry).toMatchObject({ actor: ADMIN, action: "track.rate" });
  expect(entry.details).toMatchObject({ old: null, rating: 4 });

  // Pressing the same star again clears it.
  await again.locator('[data-rating="4"]').click();
  await expect(again.locator('[data-rating="4"]')).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(page.locator("#listening-table tbody tr", { hasText: "Cumbia de prueba" }).first().locator("[aria-pressed=true]")).toHaveCount(0);
  expect((await audited(stack, "track.rate"))[0].details).toMatchObject({ old: 4, rating: null });
  expect(errors).toEqual([]);
});

// How the chat is read (#513): a day's quota so low that, after the reply reserve, the stream cannot fit. The chat
// falls back to list polling paced by the budget, and Inicio says so in words, with the interval in seconds.
test("C3 (#513): Inicio says the chat is read by list every N s because of the quota", async ({ page }) => {
  test.setTimeout(120_000);
  // One reply a day reserves 20 units at most; 30 a day leave 8 after the broadcast lookups, under a stream's 10.
  const low = await startStack("production", { rounds: { repliesPerDay: 1 } }, undefined, () => ({ YT_QUOTA_PER_DAY: "30" }));
  try {
    await until(async () => {
      const yt = (await low.config()).youtube;
      return yt?.state === "live" && yt.reading?.reason === "quota" && typeof yt.reading.everyMs === "number";
    }, 30_000);
    const errors = consoleErrors(page);
    await page.goto(`${low.controlUrl}/#/inicio`);
    const card = page.locator("#home-cards .card", { hasText: "Lectura del chat" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("Por lista");
    await expect(card).toContainText(/Por lista cada [\d.]+ s por la cuota: el stream vuelve cuando entre \(se renueva a las \d{2}:\d{2}\)\./);
    await expect(card.locator(".badge.warn")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await low.stop();
  }
});
