// Administración's tables in production (#460), over seeded records (e2e/helpers/records.mts): the date filter of
// Registros, Seguridad, Resumen, Pedidos sin cubrir and Costos narrows the rows to its range; Registros and Seguridad
// page with "Siguiente" and "Anterior"; the CSV export of Seguridad, Resumen, Costos and Pedidos sin cubrir
// downloads the filtered rows. The other filters, the row drawer, the backlog and "Lo entendió mal" are driven too.
import fs from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { REAL_BRAIN, startStack, type Stack } from "./stack";
import { consoleErrors, records } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

const DAY = 86_400_000;
// The Argentina day (UTC−3) `ago` days back, "YYYY-MM-DD", as the seed wrote it.
const day = (ago: number) => new Date(Date.now() - 3 * 3_600_000 - ago * DAY).toISOString().slice(0, 10);
// How Registros, Seguridad and Pedidos show a row's day ("dd/mm, hh:mm:ss").
const shortDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

// Thirty rounds and security events today and one a day for 27 days, with their daily summaries; requests we don't
// cover today and 2, 5 and 9 days ago. A stack of its own for each test: the admin guard limits one admin to 600
// requests a minute per control server.
test.beforeEach(async () => {
  stack = await startStack("production", { review: { enabled: true, days: 30 } }, (dataDir) => {
    const ago = [...Array.from({ length: 30 }, (_, i) => String(i * 0.01)), ...Array.from({ length: 27 }, (_, i) => String(i + 1))];
    records("seed", dataDir, ...ago);
    records("tables", dataDir, "3");
    records("uncovered", dataDir, "2", "5", "9");
  });
});
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  await stack?.stop();
});

async function open(page: Page, route: string) {
  await page.goto(`${stack.controlUrl}/#/${route}`);
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  return section;
}

// The text of one column of a table's rows.
const column = (page: Page, table: string, label: string) => page.locator(`${table} tbody td[data-label="${label}"]`).allInnerTexts();

// Clicks an export button and returns the downloaded CSV's file name and its data rows (header left out).
async function exported(page: Page, button: string): Promise<{ name: string; header: string; rows: string[] }> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(button).click()]);
  const text = fs.readFileSync(await download.path(), "utf8").replace(/^﻿/, "");
  const [header, ...rows] = text.split(/\r?\n/).filter(Boolean);
  return { name: download.suggestedFilename(), header, rows };
}

test("C6: Registros filters by date, text and outcome, pages with Siguiente and Anterior, and opens a round in its drawer", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "registros");
  const rows = section.locator("#rounds-table tbody tr");

  // One day, three days ago: its one round.
  await section.locator("#rnd-from").fill(day(3));
  await section.locator("#rnd-to").fill(day(3));
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#rounds-count")).toHaveText("1 resultado");
  await expect(rows).toHaveCount(1);
  expect((await column(page, "#rounds-table", "Fecha y hora"))[0]).toContain(shortDay(day(3)));

  // The last week: today's 30 and 6 more, 25 a page.
  await section.locator("#rnd-from").fill(day(6));
  await section.locator("#rnd-to").fill(day(0));
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#rounds-count")).toHaveText("36 resultados");
  await expect(rows).toHaveCount(25);
  const first = await column(page, "#rounds-table", "Fecha y hora");
  await section.getByRole("button", { name: "Siguiente" }).click();
  await expect(section.locator(".pager")).toContainText("26–36 de 36");
  await expect(rows).toHaveCount(11);
  const second = await column(page, "#rounds-table", "Fecha y hora");
  expect(second.filter((t) => first.includes(t))).toEqual([]);
  expect(second.at(-1)).toContain(shortDay(day(6)));
  await section.getByRole("button", { name: "Anterior" }).click();
  await expect(section.locator(".pager")).toContainText("1–25 de 36");
  expect(await column(page, "#rounds-table", "Fecha y hora")).toEqual(first);

  // The search reads the requests' labels; the outcome narrows to errors (none) or good rounds (all).
  await section.locator("#rnd-from").fill(day(29));
  await section.locator("#rnd-q").fill("mas olas 4");
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#rounds-count")).toHaveText("1 resultado");
  expect((await column(page, "#rounds-table", "Fecha y hora"))[0]).toContain(shortDay(day(4)));
  await section.locator("#rnd-q").fill("");
  await section.locator("#rnd-outcome").selectOption("error");
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#rounds-count")).toHaveText("0 resultados");
  await expect(section.locator("#rounds-table")).toContainText("No hay pasadas en este período.");
  await section.locator("#rnd-outcome").selectOption("ok");
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#rounds-count")).toHaveText("57 resultados");

  // A row opens its drawer; "Cerrar" closes it.
  await rows.first().click();
  const drawer = page.getByRole("dialog", { name: "Pasada 1" });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("Lo que pidió el público, agrupado");
  await drawer.getByRole("button", { name: "Cerrar" }).click();
  await expect(drawer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("C6: Seguridad filters by date, type, severity and text, pages, and exports the filtered rows as CSV", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "seguridad");
  const rows = section.locator("#security-table tbody tr");
  const filter = () => section.locator("#sec-apply").click();

  // One day, five days ago: its one event, and the CSV holds just that row.
  await section.locator("#sec-from").fill(day(5));
  await section.locator("#sec-to").fill(day(5));
  await filter();
  await expect(section.locator("#security-count")).toHaveText("1 resultado");
  await expect(rows).toHaveCount(1);
  expect((await column(page, "#security-table", "Fecha y hora"))[0]).toContain(shortDay(day(5)));
  const one = await exported(page, "#security-csv");
  expect(one.name).toBe(`diluxone-fm-seguridad-${day(5)}-a-${day(5)}.csv`);
  expect(one.rows).toHaveLength(1);
  expect(one.rows[0]).toContain(day(5));
  expect(one.rows[0]).toContain("troll_5");

  // The last week by type, severity and text: today's 30 events and 6 more, paged; the CSV holds them all.
  await section.locator("#sec-from").fill(day(6));
  await section.locator("#sec-to").fill(day(0));
  await section.locator("#sec-type").selectOption("harm");
  await section.locator("#sec-severity").selectOption("high");
  await filter();
  await expect(section.locator("#security-count")).toHaveText("36 resultados");
  await expect(rows).toHaveCount(25);
  const first = await column(page, "#security-table", "Quién");
  await section.getByRole("button", { name: "Siguiente" }).click();
  await expect(rows).toHaveCount(11);
  const second = await column(page, "#security-table", "Quién");
  expect(second.filter((t) => first.includes(t))).toEqual([]);
  await section.getByRole("button", { name: "Anterior" }).click();
  await expect(rows).toHaveCount(25);
  expect(await column(page, "#security-table", "Quién")).toEqual(first);
  const week = await exported(page, "#security-csv");
  expect(week.rows).toHaveLength(36);
  for (const row of week.rows) expect([0, 1, 2, 3, 4, 5, 6].some((d) => row.includes(day(d))), row).toBe(true);

  await section.locator("#sec-q").fill("troll_3");
  await filter();
  await expect(section.locator("#security-count")).toHaveText("1 resultado");
  expect(await column(page, "#security-table", "Quién")).toEqual(["@troll_3"]);
  const searched = await exported(page, "#security-csv");
  expect(searched.rows).toHaveLength(1);
  // Another severity: none of the seeded strikes is "info".
  await section.locator("#sec-q").fill("");
  await section.locator("#sec-severity").selectOption("info");
  await filter();
  await expect(section.locator("#security-count")).toHaveText("0 resultados");

  // A row opens its drawer; "Cerrar" closes it.
  await section.locator("#sec-type").selectOption("");
  await section.locator("#sec-severity").selectOption("");
  await filter();
  await rows.first().click();
  const drawer = page.getByRole("dialog", { name: "Evento de seguridad" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Cerrar" }).click();
  await expect(drawer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("C6: Resumen filters by date and exports the filtered days as CSV", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "resumen");
  const rows = section.locator("#stats-table tbody tr");
  await expect(rows.first()).toBeVisible();
  const label = (d: string) => page.evaluate((x) => (window as any).FMUI.dayLabel(x), d);

  await section.locator("#stats-from").fill(day(8));
  await section.locator("#stats-to").fill(day(6));
  await expect(rows).toHaveCount(3);
  expect(await column(page, "#stats-table", "Día")).toEqual([await label(day(6)), await label(day(7)), await label(day(8))]);
  const csv = await exported(page, "#stats-csv");
  expect(csv.name).toBe(`diluxone-fm-resumen-${day(8)}-a-${day(6)}.csv`);
  expect(csv.rows.map((r) => r.split(",")[0]).sort()).toEqual([day(8), day(7), day(6)]);

  // A wider range: more days.
  await section.locator("#stats-from").fill(day(10));
  await expect(rows).toHaveCount(5);
  expect((await column(page, "#stats-table", "Día")).at(-1)).toBe(await label(day(10)));
  // A range given backwards is put in order.
  await section.locator("#stats-to").fill(day(12));
  await expect(section.locator("#stats-from")).toHaveValue(day(12));
  await expect(section.locator("#stats-to")).toHaveValue(day(10));
  await expect(rows).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("C6: Pedidos sin cubrir filters by date, exports the filtered rows as CSV and passes a request to the backlog", async ({ page }) => {
  const errors = consoleErrors(page);
  page.on("dialog", (dialog) => dialog.accept());
  const section = await open(page, "pedidos");
  const rows = section.locator("#pedidos-body tbody tr");
  // The last 30 days: today's 3 and the 3 older ones.
  await expect(section.locator("#pedidos-count")).toHaveText("6 resultados");

  await section.locator("#ped-from").fill(day(6));
  await section.locator("#ped-to").fill(day(1));
  await section.getByRole("button", { name: "Filtrar" }).click();
  await expect(section.locator("#pedidos-count")).toHaveText("2 resultados");
  expect((await column(page, "#pedidos-body", "Pedido")).sort()).toEqual(["pedido de hace 2 días", "pedido de hace 5 días"]);
  const csv = await exported(page, "#pedidos-csv");
  expect(csv.name).toBe(`diluxone-fm-pedidos-sin-cubrir-${day(6)}-a-${day(1)}.csv`);
  expect(csv.rows.map((r) => r.split(",")[1]).sort()).toEqual(["pedido de hace 2 días", "pedido de hace 5 días"]);

  // "Pasar al backlog": the request goes to the catalog's backlog, whose status is chosen there and kept.
  const row = rows.filter({ hasText: "pedido de hace 5 días" });
  await row.getByRole("button", { name: "Pasar al backlog" }).click();
  await expect(page.locator("#toasts")).toContainText("«pedido de hace 5 días» pasó al backlog");
  await expect(row.getByRole("button", { name: "En el backlog" })).toBeDisabled();
  const status = section.getByLabel("Estado de pedido de hace 5 días");
  await expect(status).toHaveValue("pendiente");
  await status.selectOption("investigando");
  await expect(page.locator("#toasts")).toContainText("«pedido de hace 5 días»: investigando");
  await page.reload();
  await expect(page.locator('section.page[data-page="pedidos"]').getByLabel("Estado de pedido de hace 5 días")).toHaveValue("investigando");
  expect((await stack.get("/api/backlog")).data.items).toEqual([expect.objectContaining({ name: "pedido de hace 5 días", status: "investigando" })]);

  // A row opens its drawer with its examples; "Cerrar" closes it.
  await page.locator("#pedidos-body tbody tr").first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("Ejemplos");
  await drawer.getByRole("button", { name: "Cerrar" }).click();
  await expect(drawer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("C6: Costos filters by date, groups by month and exports the filtered days as CSV", async ({ page }) => {
  const errors = consoleErrors(page);
  const section = await open(page, "costos");
  const rows = section.locator("#costs-table tbody tr");
  const label = (d: string) => page.evaluate((x) => (window as any).FMUI.dayLabel(x), d);
  await expect(rows.first()).toBeVisible();

  await section.locator("#costs-from").fill(day(4));
  await section.locator("#costs-to").fill(day(3));
  await expect(rows).toHaveCount(2);
  expect(await column(page, "#costs-table", "Período")).toEqual([await label(day(3)), await label(day(4))]);
  const csv = await exported(page, "#costs-csv");
  expect(csv.name).toBe(`diluxone-fm-costos-${day(4)}-a-${day(3)}.csv`);
  expect(csv.rows.map((r) => r.split(",")[0]).sort()).toEqual([day(4), day(3)]);

  // By month: one row per month of the range.
  await section.locator("#costs-from").fill(day(27));
  await section.locator("#costs-to").fill(day(0));
  await section.locator("#costs-group").selectOption("month");
  await expect(section.locator("#costs-table-title")).toHaveText("Mes por mes");
  const months = new Set([day(27).slice(0, 7), day(0).slice(0, 7)]);
  await expect(rows).toHaveCount(months.size);
  await section.locator("#costs-group").selectOption("day");
  await expect(section.locator("#costs-table-title")).toHaveText("Día por día");
  expect(errors).toEqual([]);
});

test("C6: Registros' Lo entendió mal saves a case from a recent round, listed in Configuración and deleted there", async ({ page }) => {
  test.skip(REAL_BRAIN, "reads the fake brain's pass");
  const errors = consoleErrors(page);
  await stack.chat([{ author: "@oyente", text: "me encanta ver el mar desde acá" }]);
  const report = await stack.round();
  const section = await open(page, "registros");
  await section.locator("#rounds-table tbody tr").first().click();
  const drawer = page.getByRole("dialog", { name: `Pasada ${report.round}` });
  await expect(drawer).toContainText("me encanta ver el mar desde acá");

  await drawer.getByRole("button", { name: "Lo entendió mal" }).click();
  await drawer.getByLabel("Género").selectOption("bossa");
  await drawer.getByLabel("Onda").selectOption("chill");
  await drawer.getByLabel("Nota").fill("pedía bossa tranqui");
  await drawer.getByRole("button", { name: "Guardar el caso" }).click();
  await expect(drawer).toContainText("Guardado para las pruebas.");
  await drawer.getByRole("button", { name: "Cerrar" }).click();

  const config = await open(page, "datos");
  const saved = config.locator("#review-table tbody tr", { hasText: "me encanta ver el mar desde acá" });
  await expect(saved).toContainText(/género: bossa/i);
  await expect(saved).toContainText("onda: tranqui");
  const before = (await stack.get("/api/review")).data.items.length;
  await saved.getByRole("button", { name: "Borrar" }).click();
  await expect(saved).toHaveCount(0);
  expect((await stack.get("/api/review")).data.items).toHaveLength(before - 1);
  expect(errors).toEqual([]);
});

// #531 C6: rows per page, the toasts' length and Inicio's refresh are this browser's own preferences, chosen in Datos
// y retención and kept in its localStorage, never sent to the server; with 50 rows a page, Seguridad shows 50.
test("#531 C6: rows per page set to 50 in Datos y retención make Seguridad show 50 rows in this browser", async ({ page }) => {
  const errors = consoleErrors(page);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
  });
  const datos = await open(page, "datos");
  const card = datos.locator("#prefs-card");
  await expect(card.getByRole("heading", { name: "En este navegador" })).toBeVisible();
  await expect(card.getByLabel("Filas por página")).toHaveValue("25");
  await card.getByLabel("Filas por página").selectOption("50");
  await expect(page.locator("#toasts")).toContainText("Guardado en este navegador");
  await card.getByLabel("Avisos en pantalla").selectOption("6");
  await card.getByLabel("Actualizar Inicio cada").selectOption("120");
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("fm.prefs"))) ?? "null")).toEqual({ rowsPerPage: 50, toastSeconds: 6, homeRefreshSeconds: 120 });
  expect(posts, "the preferences never reach the server").toEqual([]);

  // The last 28 days hold more than 50 events (the seed's 57 and the admin's own).
  const section = await open(page, "seguridad");
  const rows = section.locator("#security-table tbody tr");
  const lastMonth = async () => {
    await section.locator("#sec-from").fill(day(27));
    await section.locator("#sec-to").fill(day(0));
    await section.locator("#sec-apply").click();
  };
  await lastMonth();
  await expect(rows).toHaveCount(50);
  expect(Number((await section.locator("#security-count").textContent())?.replace(/\D/g, ""))).toBeGreaterThan(50);
  // Kept after a reload, in this browser.
  await page.reload();
  await lastMonth();
  await expect(rows).toHaveCount(50);
  const again = await open(page, "datos");
  await expect(again.locator("#pref-rows")).toHaveValue("50");
  await expect(again.locator("#pref-toast")).toHaveValue("6");
  await expect(again.locator("#pref-home-refresh")).toHaveValue("120");
  expect(errors).toEqual([]);
});
