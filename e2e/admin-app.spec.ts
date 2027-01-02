// The admin on its own (#598): the control center's page in a process with no radio, behind Entra ID, over the
// records' database. With no station connected it still loads every page, says so, and saves.
import { Client } from "pg";
import { test, expect, type Page } from "./fixtures";
import { startAdminProcess, type AdminProcess } from "./stack";
import { consoleErrors } from "./helpers/admin";

let admin: AdminProcess;
let page: Page;
let errors: string[];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  admin = await startAdminProcess();
  // What App Service Authentication adds to every request of a signed-in user.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-ms-token-aad-id-token": admin.userToken } });
  page = await context.newPage();
  errors = consoleErrors(page);
  await page.goto(`${admin.url}/#/inicio`);
});

test.afterAll(async () => {
  await page?.context().close();
  await admin?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("admin.log", { body: admin.logs.join("\n"), contentType: "text/plain" });
});

async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: admin.databaseUrl });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

test("C1: with no station, Inicio loads, names the station and says it is not connected, inventing nothing", async () => {
  await expect(page.locator("#station-tag")).toBeVisible();
  await expect(page.locator("#station-name")).toHaveText("mar-de-ajo");
  await expect(page.locator("#station-link")).toHaveText("· sin conexión");
  await expect(page.locator("#station-note")).toContainText("se aplica cuando vuelva");
  const cards = page.locator("#home-cards");
  await expect(cards.getByRole("heading", { name: "Radio", exact: true })).toBeVisible();
  await expect(cards.getByRole("heading", { name: "Base de datos" })).toBeVisible();
  // What only the radio knows is left out, never told as a fault or as fine.
  for (const title of ["Transmisión", "Música", "Autopiloto", "Próxima pasada", "Sitio público"]) await expect(cards.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
  await expect(page.locator("#env-tag")).toContainText("PRODUCCIÓN");
});

test("C1: Sala de escucha lists the library, and a track's audio comes from the storage", async () => {
  await page.goto(`${admin.url}/#/escucha`);
  await expect(page.locator('section[data-page="escucha"]')).toBeVisible();
  await expect(page.locator('section[data-page="escucha"]')).toContainText("cumbia-arriba-02");
  // The pending one too: it has to be heard before it is approved. Its bytes are only in the storage.
  const audio = await page.request.get(`${admin.url}/api/library/cumbia-arriba-02/audio`, { headers: { range: "bytes=0-99" } });
  expect(audio.status()).toBe(206);
  expect(audio.headers()["content-type"]).toBe("audio/mpeg");
  expect((await audio.body()).length).toBe(100);
});

test("C1: every settings page loads, and saving one updates the database and the audit", async () => {
  for (const [route, card] of [["al-aire", "#transmission-settings"], ["musica", "#music-source-now"], ["chat", "#moderation"], ["claude", "#brain-enabled"], ["monitor", "#monitor-status"], ["datos", "#retention-card"]]) {
    await page.goto(`${admin.url}/#/${route}`);
    await expect(page.locator(card)).toBeVisible();
  }
  const [before] = await query<{ version: number }>("SELECT version FROM station_settings WHERE station_id = 'mar-de-ajo'");
  await page.locator("#ret-rounds").fill("45");
  await page.locator("#retention-save").click();
  await expect(page.locator("#toasts")).toContainText("Retención guardada");

  const [row] = await query<{ data: any; version: number; updated_by: string }>("SELECT data, version, updated_by FROM station_settings WHERE station_id = 'mar-de-ajo'");
  expect(row.data.retention.roundsDays).toBe(45);
  expect(Number(row.version)).toBe(Number(before.version) + 1);
  expect(row.updated_by).toBe("dilo@example.com");

  const audit = await page.request.get(`${admin.url}/api/audit?action=settings.update&pageSize=50`);
  const [entry] = (await audit.json()).items;
  expect(entry.actor).toBe("dilo@example.com");
  expect(entry.details.changed.retention.roundsDays).toBe(45);

  // And the page shows it after a reload, still with no station.
  await page.reload();
  await expect(page.locator("#ret-rounds")).toHaveValue("45");
});

test("C1: what needs the radio says so instead of pretending", async () => {
  const post = (url: string, data: unknown) => page.request.post(`${admin.url}${url}`, { data, headers: { origin: admin.url } });
  const now = await post("/api/round-now", {});
  expect(now.status()).toBe(503);
  expect((await now.json()).error).toContain("no está conectada");
  // The stream's key is the station's to have: with nobody to ask, it does not change, and the rest saves.
  const { rev } = await (await page.request.get(`${admin.url}/api/config`)).json();
  const key = await post("/api/settings", { rev, transmission: { streamKey: "test" } });
  expect(key.status()).toBe(400);
  expect((await key.json()).error).toContain("no está conectada");
});

test("C1: nobody gets in without a signed-in user's token", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    expect((await context.request.get(`${admin.url}/`)).status()).toBe(401);
    expect((await context.request.get(`${admin.url}/api/config`)).status()).toBe(401);
  } finally {
    await context.close();
  }
});

test("C1: the top bar holds the station on a phone too, and no page logs an error", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${admin.url}/#/inicio`);
  await expect(page.locator("#station-tag")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
