// Administración's menu by what an admin tunes (#526), in production: the sidebar's groups in order, every control
// of the December review found by walking every group's pages, and every old route (a saved link) opening the page
// that now holds its control. It also takes the screenshots the pull request shows (the menu, Al aire and Música
// at 1366 and 390 px): with FM_ADMIN_SCREENSHOTS=1 under docs/ux/admin-menu-2026-12/, otherwise in the test's own
// output, so a normal run never changes the repository.
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, ROOT, type Stack } from "./stack";
import { consoleErrors } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production");
});
test.afterAll(async () => stack?.stop());
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

const GROUPS = ["Inicio", "Monitor", "Al aire", "Música", "Chat", "Claude", "Reportes", "Datos y retención"];

// Every control of Administración before the regroup (index.html at 617fee9), by the group that holds it now, and the
// "Guardar" the cards that saved on change got (#527).
const CONTROLS: Record<string, string[]> = {
  Inicio: ["#home-cards", "#home-preview"],
  Monitor: ["#monitor-chat-speak", "#monitor-local"],
  "Al aire": ["[data-screen=greetings]", "[data-screen=kind]", "[data-screen=dedications]", "#screen-save", "#sm-add", "#sm-save", "#sm-reset"],
  Música: [
    "#block-minutes", "#pass-minutes", "#close-minutes", "#vote-mode", "#blocks-save",
    "#admin-music-creativity", "#admin-music-repetition", "#admin-music-complexity", "#admin-music-model",
    "#admin-music-repertoire-mode", "#admin-music-repertoire-share", "#admin-music-repertoire-min-rating", "#admin-music-repertoire-window", "#admin-music-save",
    "#admin-audio-sampleRate", "#admin-audio-reverb", "#admin-audio-oversample", "#admin-audio-shaperPoints", "#admin-audio-plucked", "#admin-audio-maxPolyphony", "#admin-audio-save", "#admin-audio-defaults",
    "#listening-stop", "#library-select-all",
    "[data-library-filter=pending]", "[data-library-filter=approved]", "[data-library-filter=discarded]", "[data-library-filter=all]",
    "[data-library-bulk=approve]", "[data-library-bulk=discard]", "[data-library-bulk=pending]",
  ],
  Chat: ["#replies-per-day", "#replies-save", "#moderation-save", "#blocked-expiry", "#blocked-words"],
  Claude: [
    "#brain-enabled", "[data-override=on][data-hours='1']", "[data-override=on][data-hours='3']", "[data-override=off][data-hours='1']", "[data-override=off][data-hours='8']", "#override-clear",
    "#schedule-enabled", "#window-add", "#schedule-save",
    "#budget-daily", "#budget-monthly", "#budget-stop", "#budget-save",
    "[data-billing=subscription]", "[data-billing=api]", "#account-apply", "#account-cancel",
  ],
  Reportes: [
    "#pedidos-csv", "#ped-from", "#ped-to",
    "#security-csv", "#sec-from", "#sec-to", "#sec-type", "#sec-severity", "#sec-q", "#sec-apply",
    "#rnd-from", "#rnd-to", "#rnd-outcome", "#rnd-q",
    "#stats-csv", "#stats-from", "#stats-to",
    "#costs-csv", "#costs-from", "#costs-to", "#costs-group",
  ],
  "Datos y retención": ["#ret-rounds", "#ret-security", "#ret-audit", "#retention-save", "#review-enabled", "#review-days", "#review-save", "#review-export"],
};

// Every route before the regroup: the page it opens now, a control of it, and the card it scrolls to when the old
// page became part of a new one.
const OLD_ROUTES: { from: string; to: string; control: string; card?: string }[] = [
  { from: "inicio", to: "inicio", control: "#home-cards" },
  { from: "monitor", to: "monitor", control: "#monitor-chat-speak" },
  { from: "claude", to: "claude", control: "#brain-enabled" },
  { from: "pantalla", to: "al-aire", control: "[data-screen=greetings]" },
  { from: "mensajes", to: "al-aire", control: "#sm-add", card: "#screen-messages" },
  { from: "moderacion", to: "chat", control: "#blocked-words", card: "#moderation" },
  { from: "pedidos", to: "pedidos", control: "#ped-from" },
  { from: "escucha", to: "escucha", control: "#listening-stop" },
  { from: "seguridad", to: "seguridad", control: "#sec-from" },
  { from: "registros", to: "registros", control: "#rnd-from" },
  { from: "resumen", to: "resumen", control: "#stats-from" },
  { from: "costos", to: "costos", control: "#costs-from" },
  { from: "configuracion", to: "datos", control: "#retention-save" },
];

// The groups of the sidebar: each section's heading, or its one link.
async function groups(page: Page): Promise<{ name: string; pages: string[] }[]> {
  return page.locator("#sidebar .nav-section").evaluateAll((sections) =>
    sections.map((s) => ({
      name: ((s.querySelector(".nav-group") || s.querySelector("a"))!.firstChild!.textContent || "").trim(),
      pages: [...s.querySelectorAll("a")].map((a) => a.getAttribute("data-page") || ""),
    })),
  );
}

test("C1: in production the menu has its groups in order, and walking every group finds every control of today", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  await page.goto(`${stack.controlUrl}/#/inicio`);
  await expect(page.locator("#lab")).toHaveCount(0);
  const menu = await groups(page);
  expect(menu.map((g) => g.name)).toEqual(GROUPS);
  for (const group of menu) {
    const found = new Set<string>();
    for (const route of group.pages) {
      await page.locator(`#sidebar a[data-page="${route}"]`).click();
      const section = page.locator(`section.page[data-page="${route}"]`);
      await expect(section).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`#/${route}$`));
      for (const sel of CONTROLS[group.name] || []) if ((await section.locator(sel).count()) > 0) found.add(sel);
    }
    expect([...found].sort(), `[${group.name}] controls`).toEqual([...(CONTROLS[group.name] || [])].sort());
  }
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});

// #578 C5: every page of the control center, in both modes, has its title and brand say Dilo Radio: "Dilo" with the
// badge that shows "RADIO", and "<page> · Dilo Radio (producción|desarrollo)" as the tab's title.
async function expectBrand(page: Page, base: string, mode: "producción" | "desarrollo") {
  await page.goto(`${base}/#/inicio`);
  await expect(page.locator(".brand .brand-name")).toHaveText("Dilo");
  await expect(page.locator(".brand .fm")).toHaveText("Radio");
  expect(await page.locator(".brand .fm").evaluate((n) => (n as HTMLElement).innerText), "the badge shows RADIO").toBe("RADIO");
  const routes = await page.locator("#sidebar a[data-page]").evaluateAll((links) => links.map((a) => a.getAttribute("data-page") || ""));
  expect(routes.length).toBeGreaterThan(5);
  for (const route of routes) {
    await page.locator(`#sidebar a[data-page="${route}"]`).click();
    await expect(page.locator(`section.page[data-page="${route}"]`)).toBeVisible();
    await expect(page, route).toHaveTitle(new RegExp(` · Dilo Radio \\(${mode}\\)$`));
  }
  expect(await page.evaluate(() => document.title + " " + document.body.innerText)).not.toMatch(/DiloFM|DiluxOne FM/);
}

test("#578 C5: in production every page's title and the brand say Dilo Radio", async ({ page }) => {
  test.setTimeout(120_000);
  await expectBrand(page, stack.controlUrl, "producción");
});

test("#578 C5: in development every page's title, the brand and the lab's scene frame say Dilo Radio", async ({ page }) => {
  test.setTimeout(180_000);
  const dev = await startStack("development");
  try {
    await expectBrand(page, dev.controlUrl, "desarrollo");
    await expect(page.locator("#lab-scene")).toHaveAttribute("title", "Escena de Dilo Radio (laboratorio)");
  } finally {
    await dev.stop();
  }
});

test("C2: each old route opens the page that now holds its control", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  for (const r of OLD_ROUTES) {
    await page.goto(`${stack.controlUrl}/#/${r.from}`);
    await expect(page, `#/${r.from}`).toHaveURL(new RegExp(`#/${r.to}$`));
    const section = page.locator(`section.page[data-page="${r.to}"]`);
    await expect(section, `#/${r.from}`).toBeVisible();
    await expect(section.locator(r.control).first(), `#/${r.from}: ${r.control}`).toBeVisible();
    await expect(page.locator(`#sidebar a[data-page="${r.to}"]`)).toHaveAttribute("aria-current", "page");
    if (r.card) await expect(section.locator(r.card), `#/${r.from} scrolls to ${r.card}`).toBeInViewport();
  }
  // From inside Al aire, the Consejos card's link leads to the strip's messages on the same page.
  await page.goto(`${stack.controlUrl}/#/al-aire`);
  await page.locator('section.page[data-page="al-aire"] a[href="#/mensajes"]').click();
  await expect(page).toHaveURL(/#\/al-aire$/);
  await expect(page.locator("#screen-messages")).toBeInViewport();
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});

const SIZES = [
  { width: 1366, height: 768 },
  { width: 390, height: 844 },
];
const DOCS = path.join(ROOT, "docs", "ux", "admin-menu-2026-12");

for (const size of SIZES) {
  test(`C4: screenshots of the menu, Al aire and Música at ${size.width} px`, async ({ page }, testInfo) => {
    const errors = consoleErrors(page);
    const out = (name: string) => (process.env.FM_ADMIN_SCREENSHOTS === "1" ? path.join(DOCS, name) : testInfo.outputPath(name));
    await page.setViewportSize(size);
    await page.goto(`${stack.controlUrl}/#/inicio`);
    await expect(page.locator('section.page[data-page="inicio"] #home-cards .card').first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    // The menu: beside the page on a laptop, opened with Menú on a phone.
    if (size.width < 900) {
      await page.getByRole("button", { name: "Menú" }).click();
      await expect(page.locator("#sidebar")).toHaveClass(/open/);
    }
    await expect(page.locator("#sidebar .nav-group").first()).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: out(`menu-${size.width}.png`) });
    if (size.width < 900) await page.keyboard.press("Escape");
    for (const route of ["al-aire", "musica"]) {
      await page.goto(`${stack.controlUrl}/#/${route}`);
      const section = page.locator(`section.page[data-page="${route}"]`);
      await expect(section).toBeVisible();
      await expect(section.locator(route === "al-aire" ? "[data-msg-id=ai]" : "#block-minutes").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(300);
      await page.screenshot({ path: out(`${route}-${size.width}.png`), fullPage: true });
    }
    expect(errors).toEqual([]);
  });
}
