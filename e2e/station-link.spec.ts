// A station connected to the admin on its own (#598): the page, served by the admin's process, shows live what a
// station says over its link. The station is a fake one that speaks the real protocol (tests/helpers/fake-station.mts).
import { test, expect, type Page } from "./fixtures";
import { startAdminProcess, type AdminProcess } from "./stack";
import { chatLine, connectStation, stationValues, type FakeStation } from "../tests/helpers/fake-station.mts";
import { consoleErrors } from "./helpers/admin";

// What the criterion allows, from opening the page or from the station saying it.
const WITHIN = { timeout: 5_000 };
// A one-pixel JPEG, so the browser really draws what came over the link.
const PIXEL = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

let admin: AdminProcess;
let station: FakeStation;
let page: Page;
let errors: string[];
let frames: NodeJS.Timeout;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  admin = await startAdminProcess();
  station = await connectStation(admin.linkUrl, { token: admin.stationToken, history: { chat: [chatLine("m1", "@mar_azul", "más olas!!")] } });
  station.frame(PIXEL);
  frames = setInterval(() => station.frame(PIXEL), 2_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-ms-token-aad-id-token": admin.userToken } });
  page = await context.newPage();
  errors = consoleErrors(page);
});

test.afterAll(async () => {
  clearInterval(frames);
  await page?.context().close();
  await station?.close();
  await admin?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("admin.log", { body: admin.logs.join("\n"), contentType: "text/plain" });
});

test("C2: the page opens with the station's live state within 5 s", async () => {
  await page.goto(`${admin.url}/#/inicio`);
  await expect(page.locator("#station-link")).toHaveText("· conectada", WITHIN);
  await expect(page.locator("#station-name")).toHaveText("mar-de-ajo");
  await expect(page.locator("#station-note")).toBeHidden();
  const cards = page.locator("#home-cards");
  await expect(cards).toContainText("Escena conectada", WITHIN);
  await expect(cards).toContainText("Sonando");
  await expect(cards).toContainText("Rogelio en la playa");
  await expect(cards).toContainText("Bloque 7");
});

test("C2: the on-air frame arrives through the admin within 5 s", async () => {
  await page.goto(`${admin.url}/#/monitor`);
  await expect(page.locator("#monitor-frame-pill")).toContainText("En vivo", WITHIN);
  await expect.poll(() => page.locator("#monitor-frame").evaluate((img: HTMLImageElement) => img.naturalWidth), WITHIN).toBe(1);
  const frame = await page.request.get(`${admin.url}/api/monitor/frame`);
  expect(frame.headers()["content-type"]).toBe("image/jpeg");
  expect((await frame.body()).equals(PIXEL)).toBe(true);
});

test("C2: what happens on the station reaches the open page within 5 s: its chat, a new block, the music", async () => {
  const chat = page.locator("#monitor-chat");
  await expect(chat).toContainText("más olas!!", WITHIN); // said before the page opened
  station.event("chat", chatLine("m2", "@vale", "<b>hola</b> estelita"));
  await expect(chat).toContainText("<b>hola</b> estelita", WITHIN); // as text, never as markup
  await page.goto(`${admin.url}/#/inicio`);
  const values = stationValues({ block: { ...stationValues().block!, number: 8 } });
  station.event("block", undefined, values);
  await expect(page.locator("#home-cards")).toContainText("Bloque 8", WITHIN);
  station.event("music", undefined, stationValues({ musicHealth: { ...stationValues().musicHealth!, state: "silent" } }));
  await expect(page.locator("#home-cards")).toContainText("En silencio desde", WITHIN);
});

test("C2: a save on the page tells the station to read its settings again", async () => {
  await page.goto(`${admin.url}/#/datos`);
  await page.locator("#ret-rounds").fill("44");
  await page.locator("#retention-save").click();
  await expect(page.locator("#toasts")).toContainText("Retención guardada");
  await expect.poll(() => station.commands.map((c) => c.type), WITHIN).toContain("settings_changed");
});

test("C2: when the station goes away the page says so, and shows it again when it is back", async () => {
  await page.goto(`${admin.url}/#/inicio`);
  await station.close();
  await expect(page.locator("#station-link")).toHaveText("· sin conexión", WITHIN);
  await expect(page.locator("#home-cards")).not.toContainText("Bloque 8");
  station = await connectStation(admin.linkUrl, { token: admin.stationToken });
  await expect(page.locator("#station-link")).toHaveText("· conectada", WITHIN);
  await expect(page.locator("#home-cards")).toContainText("Bloque 7", WITHIN);
  expect(errors).toEqual([]);
});
