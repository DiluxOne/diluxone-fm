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
  { route: "al-aire", title: "Al aire", content: "[data-msg-id=ai] [data-field=text]" },
  { route: "musica", title: "Música", content: "#block-minutes" },
  { route: "escucha", title: "Sala de escucha", content: "#listening-table tbody tr:has-text('Cumbia de prueba')" },
  { route: "chat", title: "Chat", content: "#strikes table, #strikes p" },
  { route: "claude", title: "Claude", content: "#brain-now:has-text('Ahora:')" },
  { route: "resumen", title: "Resumen", content: "#stats-table tbody tr" },
  { route: "costos", title: "Costos", content: "#costs-table tbody tr, #costs-table p" },
  { route: "registros", title: "Registros", content: "#rounds-table tbody tr" },
  { route: "seguridad", title: "Seguridad", content: "#security-table tbody tr" },
  { route: "pedidos", title: "Pedidos sin cubrir", content: "#pedidos-body tbody tr" },
  { route: "datos", title: "Datos y retención", content: "#config-general dt" },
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

// #531 C3: Inicio's cards link to their page, and the chat's card saves "Avisar si el chat calla (h)", which the
// radio keeps and audits.
test("#531 C3: Inicio's cards link to their page and the chat card saves the silence warning", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "inicio");
  const cards = section.locator("#home-cards");
  await expect(cards.locator(".card h2:text-is('Transmisión')")).toBeVisible();
  // Every card has a link to its page.
  const count = await cards.locator(":scope > *").count();
  for (let i = 0; i < count; i++) {
    const card = cards.locator(":scope > *").nth(i);
    const href = (await card.getAttribute("href")) ?? (await card.locator("a").last().getAttribute("href"));
    expect(href, `card ${i} links to its page`).toMatch(/^#\/[a-z-]+$/);
  }
  const chat = cards.locator(".card", { has: page.locator("h2", { hasText: /^Chat de YouTube$/ }) });
  const hours = chat.getByLabel("Avisar si el chat calla (h)");
  await expect(hours).toHaveValue("2");
  await expect(chat.locator("#home-silent-save")).toBeDisabled();
  await hours.fill("1.5");
  await chat.locator("#home-silent-save").click();
  await expect(page.locator("#toasts")).toContainText("Aviso del chat guardado");
  await expect.poll(async () => (await stack.config()).settings.youtube.silentWarnHours).toBe(1.5);
  const audit = await audited(stack, "settings.update");
  expect(audit[0].actor).toBe(ADMIN);
  expect(audit[0].details.changed).toEqual({ youtube: { silentWarnHours: 1.5 } });
  // The one save model (#527): the factory value beside the field, "Valores de fábrica" to review, and Deshacer.
  await expect(chat.locator(".factory-hint")).toHaveText("de fábrica: 2");
  await page.locator("#toasts").getByRole("button", { name: "Deshacer" }).click();
  await expect.poll(async () => (await stack.config()).settings.youtube.silentWarnHours).toBe(2);
  await expect(hours).toHaveValue("2");
  await hours.fill("5");
  await chat.locator("#home-silent-defaults").click();
  await expect(hours).toHaveValue("2");
  await expect(chat.locator("#home-silent-save")).toBeDisabled();
  await chat.getByRole("link", { name: "Ver más" }).click();
  await expect(page.locator('section.page[data-page="chat"]')).toBeVisible();
  expect(errors).toEqual([]);
});

// #531 C4: Monitor shows "Arrastrá la línea del medio" only while there is a divider to drag, and the radio's own
// lines carry its badge without the prefix.
test("#531 C4: Monitor hides the divider hint without a divider, and the bot's lines carry the badge without the prefix", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 800, height: 900 });
  const section = await open(page, "monitor");
  const hint = section.locator(".gutter-hint");
  await expect(section.locator("#monitor-split .gutter")).toBeHidden();
  await expect(hint).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(section.locator("#monitor-split .gutter")).toBeVisible();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("Arrastrá la línea del medio para cambiar el tamaño.");

  // A question always gets an answer: the radio's reply shows in Monitor's chat with the badge and no prefix.
  await stack.chat([{ author: "@curiosa", text: "¿qué se puede pedir?" }]);
  const report = await stack.round();
  expect(report.decision?.chat_reply, "the pass replied").toBeTruthy();
  const bot = section.locator("#monitor-chat li.bot").last();
  await expect(bot).toBeVisible({ timeout: 15_000 });
  await expect(bot.locator(".who-name")).toBeVisible();
  const line = (await bot.locator(".line").textContent()) ?? "";
  const name = (await bot.locator(".who-name").textContent()) ?? "";
  const text = line.slice(name.length);
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toContain("🤖");
  expect(text).not.toContain("(IA):");
  expect(errors).toEqual([]);
});

// How the chat is read (#513): a day's quota so low that, after the reply reserve, the stream cannot fit. The chat
// falls back to list polling paced by the budget, and Inicio says so in words, with the interval in seconds.
test("C3 (#513): Inicio says the chat is read by list every N s because of the quota", async ({ page }) => {
  test.setTimeout(120_000);
  // 30 units a day: no margin and one reply's 20 for the messages (#513) leave reading 10, so 8 after the broadcast
  // lookups, under a stream's 10.
  const low = await startStack("production", { rounds: { repliesPerDay: 1 }, youtube: { marginUnits: 0, messagesUnits: 20, activeSeconds: 1, quietSeconds: 1, emptySeconds: 1 } }, undefined, () => ({ YT_QUOTA_PER_DAY: "30" }));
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

// The day's shares (#513): Chat sets the margin and the messages' share, the change is audited with who made it, and
// Inicio's quota card shows the new limits at once, with what each share spent.
test("C5 (#513): Chat changes the margin and the messages' share, audited, and Inicio's quota card shows the new limits", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = consoleErrors(page);
  await until(async () => Boolean((await stack.config()).youtube?.quota?.shares), 30_000);
  const section = await open(page, "chat");
  await expect(section.locator("#yt-margin")).toHaveValue("1000");
  // The one save model (#527): Guardar only with a change; "Valores de fábrica" fills the defaults, never saves.
  await expect(section.locator("#yt-save")).toBeDisabled();
  await section.locator("#yt-margin").fill("1500");
  await expect(section.locator("#yt-save")).toBeEnabled();
  // The stack reads with 1 s paces: the factory fills its 20, 90 and 300 s, a change Guardar would save.
  await section.locator("#yt-defaults").click();
  await expect(section.locator("#yt-margin")).toHaveValue("1000");
  await expect(section.locator("#yt-active")).toHaveValue("20");
  await expect(section.locator("#yt-empty")).toHaveValue("300");
  await expect(section.locator("#yt-save")).toBeEnabled();
  await section.locator("#yt-margin").fill("1500");
  await section.locator("#yt-messages").fill("2500");
  // Reading's paces: the stack's 1 s, kept short so this stack's chat stays quick for the specs after this one.
  await section.locator("#yt-active").fill("1");
  await section.locator("#yt-quiet").fill("2");
  await section.locator("#yt-empty").fill("3");
  await expect(section.locator("#yt-note")).toContainText("Lectura: 6.000 unidades por día");
  // The messages' share caps the replies too: 2,500 units at 20 a reply is 125 a day.
  await expect(section.locator("#yt-note")).toContainText("alcanza para 125 respuestas por día");
  await section.locator("#yt-save").click();
  await expect(page.locator(".toast", { hasText: "Cuota de YouTube guardada" })).toBeVisible();
  await until(async () => (await audited(stack, "settings.update")).some((a) => a.details?.changed?.youtube?.messagesUnits === 2500), 10_000);
  const entry = (await audited(stack, "settings.update")).find((a) => a.details?.changed?.youtube?.messagesUnits === 2500)!;
  expect(entry.actor).toBe(ADMIN);
  expect(entry.details.changed.youtube).toEqual({ marginUnits: 1500, messagesUnits: 2500, activeSeconds: 1, quietSeconds: 2, emptySeconds: 3 });
  // The radio applies it live: the next state carries the new split.
  await until(async () => (await stack.config()).youtube?.quota?.shares?.margin === 1500, 10_000);
  await open(page, "inicio");
  const card = page.locator("#home-cards .card", { hasText: "Cuota de YouTube" });
  // At once: the save pushes the state, Inicio never waits for the minute's refresh.
  await expect(card).toContainText(/respuestas \d+ \/ 2\.500 · margen 1\.500 sin tocar\./, { timeout: 15_000 });
  // A split over 10,000 is refused with the reason, and nothing changes.
  const refused = await stack.post("/api/settings", { youtube: { marginUnits: 5000, messagesUnits: 5001 } });
  expect(refused.status).toBe(400);
  expect((await stack.config()).settings.youtube).toMatchObject({ marginUnits: 1500, messagesUnits: 2500 });
  expect(errors).toEqual([]);
});
