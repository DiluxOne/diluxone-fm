// The radio and its public site together (#463): the development radio (npm run dev) pushes its public feed to a
// local site (as `npm run dev:site` serves it, over plain http on 127.0.0.1, #444), and the site's page, open in
// Chromium, follows it over /live without a reload: the vote of a pass, the block that changes, an attack blocked
// and the beach log, each in its tab. The chat's text and authors never reach the page or /api/state.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { startPublicSite, type PublicSite } from "./public-site";

let stack: Stack;
let site: PublicSite;
let scene: Page;
let page: Page;
// A mark on the site's page after its first load: a reload (which would show the state without /live) clears it.
const loaded = () => page.evaluate(() => (window as unknown as { __loadedOnce?: boolean }).__loadedOnce === true);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  site = await startPublicSite("development");
  stack = await startStack("development", {}, undefined, () => site.env);
  // The scene, as the kiosk runs it: it tells the beach log to the controller.
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(site.base);
  // The socket is open once the snapshot has painted the blocked count.
  await expect(page.locator("#stat-blocked .stat-value")).toHaveText(/^\d+$/);
  await page.evaluate(() => ((window as unknown as { __loadedOnce?: boolean }).__loadedOnce = true));
});

test.afterAll(async () => {
  await page?.close();
  await scene?.close();
  await stack?.stop();
  await site?.close();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
    await testInfo.attach("site.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  }
  expect(await loaded(), "the site's page was never reloaded").toBe(true);
});

const tab = (name: string) => page.getByRole("tab", { name, exact: true });

test("C1: a pass with votes shows its new counts in the site's Votación tab within 5 s, without a reload", async () => {
  await tab("Música").click();
  await stack.chat([
    { author: "@ola-uno", text: "pongan reggae" },
    { author: "@ola-dos", text: "pongan reggae por favor" },
    { author: "@ola-tres", text: "reggae!" },
    { author: "@ola-cuatro", text: "pongan jazz" },
  ]);
  await stack.round();
  const genre = page.locator("#vote-body .field").filter({ has: page.locator("h3", { hasText: "Género" }) });
  await expect(genre.locator("li").filter({ hasText: "reggae" })).toContainText("3 votos", { timeout: 5_000 });
  await expect(genre.locator("li").filter({ hasText: "jazz" })).toContainText("1 voto", { timeout: 5_000 });
  await expect(page.locator("#stat-vote .stat-value")).toHaveText("reggae · 3 votos", { timeout: 5_000 });
  // The pass itself, in La IA.
  await tab("La IA").click();
  await expect(page.locator("#passes-body li.pass").first()).toContainText("4 mensajes", { timeout: 5_000 });
});

test("C2: a block change shows the new genre in the site's Bloque y tema within 5 s, without a reload", async () => {
  await tab("Música").click();
  const block = page.locator("#block-body .block-line");
  const before = (await block.count()) ? await block.textContent() : "";
  expect(before, "reggae is not on air yet").not.toContain("reggae");
  await stack.endBlock();
  // The vote of C1 chose reggae: the block that starts plays it.
  await expect(block).toContainText(/^Bloque \d+: reggae · /, { timeout: 5_000 });
  await expect(page.locator("#stat-now .stat-value")).toHaveText(/^reggae · /, { timeout: 5_000 });
});

test("C3: a link from the fake chat, blocked, is counted in the site's Ataques bloqueados", async () => {
  await tab("La IA").click();
  const links = page.locator("#blocked-body li").filter({ hasText: "Links" }).locator(".count");
  const total = page.locator("#stat-blocked .stat-value");
  const linksBefore = Number(await links.textContent());
  const totalBefore = Number(await total.textContent());
  await stack.chat([{ author: "@spam-link", text: "entren a mi canal www.spam-ejemplo.com ya" }]);
  const report = await stack.round();
  expect(report.dropped.map((d: { reason: string }) => d.reason), "the filter blocked the link").toContain("link");
  await expect(links).toHaveText(String(linksBefore + 1), { timeout: 5_000 });
  await expect(total).toHaveText(String(totalBefore + 1), { timeout: 5_000 });
});
