// The radio and its public site together (#463): the development radio (npm run dev) pushes its public feed to a
// local site (as `npm run dev:site` serves it, over plain http on 127.0.0.1, #444), and the site's page, open in
// Chromium, follows it over /live without a reload: the vote of a pass, the block that changes, an attack blocked
// and the beach log, each in its tab. The chat's text and authors never reach the page or /api/state.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { startPublicSite, type PublicSite } from "./public-site";
import { sceneEval, watchScene } from "./helpers/lab";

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
  watchScene(scene, "page"); // read through e2e/helpers/lab.ts, after its hello, reloads included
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
// The genre the vote of C1 chooses and C2's block plays: never the one the autopilot already plays at this hour, so
// the block's change shows whatever the hour.
let wanted = "reggae";

test("C1: a pass with votes shows its new counts in the site's Votación tab within 5 s, without a reload", async () => {
  await tab("Música").click();
  const onAir = await scene.locator("#stage").getAttribute("data-genre");
  wanted = onAir === "reggae" ? "cumbia" : "reggae";
  await stack.chat([
    { author: "@ola-uno", text: `pongan ${wanted}` },
    { author: "@ola-dos", text: `pongan ${wanted} por favor` },
    { author: "@ola-tres", text: `${wanted}!` },
    { author: "@ola-cuatro", text: "pongan jazz" },
  ]);
  await stack.round();
  const genre = page.locator("#vote-body .field").filter({ has: page.locator("h3", { hasText: "Género" }) });
  await expect(genre.locator("li").filter({ hasText: wanted })).toContainText("3 votos", { timeout: 5_000 });
  await expect(genre.locator("li").filter({ hasText: "jazz" })).toContainText("1 voto", { timeout: 5_000 });
  await expect(page.locator("#stat-vote .stat-value")).toHaveText(`${wanted} · 3 votos`, { timeout: 5_000 });
  // The pass itself, in La IA.
  await tab("La IA").click();
  await expect(page.locator("#passes-body li.pass").first()).toContainText("4 mensajes", { timeout: 5_000 });
});

test("C2: a block change shows the new genre in the site's Bloque y tema within 5 s, without a reload", async () => {
  await tab("Música").click();
  const block = page.locator("#block-body .block-line");
  const before = (await block.count()) ? await block.textContent() : "";
  expect(before, `${wanted} is not on air yet`).not.toContain(wanted);
  await stack.endBlock();
  // The vote of C1 chose it: the block that starts plays it.
  await expect(block).toContainText(new RegExp(`^Bloque \\d+: ${wanted} · `), { timeout: 5_000 });
  await expect(page.locator("#stat-now .stat-value")).toHaveText(new RegExp(`^${wanted} · `), { timeout: 5_000 });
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

test("C4: chat text and authors that go through the radio never reach the site's page or /api/state", async () => {
  const TEXT = "zq-secret-7731";
  const AUTHOR = "@autor-zq-4412";
  const passes = page.locator("#passes-body li.pass");
  const firstPass = async () => (await passes.count()) ? await passes.first().textContent() : "";
  const passBefore = await firstPass();
  const ingestBefore = site.shown().passes[0]?.at ?? null;
  await stack.chat([
    { author: AUTHOR, text: `hola Estelita ${TEXT}` },
    { author: AUTHOR, text: `pongan cumbia ${TEXT}` },
    { author: "@otro-zq", text: `${TEXT} dedicado a ${AUTHOR}` },
    { author: AUTHOR, text: `mirá ${TEXT}.example.com` },
  ]);
  await stack.round();
  // The pass reaches the site first (its ingest holds the pass's report; the feed is fire-and-forget), then the page.
  await expect.poll(() => site.shown().passes[0]?.at ?? null).not.toBe(ingestBefore);
  await expect.poll(firstPass).not.toBe(passBefore);

  // The beach log goes on through the same feed: a person from the scene is told in La playa, live, and the list is
  // the state's lines grouped (the scene's own life adds lines of its own, so which ones fold together varies).
  const beachBefore = site.shown().beach.length;
  await sceneEval(scene, () => (window as any).FM.activity.emit({ kind: "person", style: "mate", dir: 1, greets: false }));
  await expect.poll(() => site.shown().beach.slice(beachBefore).some((l: { kind: string }) => l.kind === "person"), { timeout: 5_000 }).toBe(true);
  // #557: the list is newest first and the scene's own life keeps adding lines, so a later one takes the first row (run
  // 50472163099 read "Una persona espera para saludar a Estelita" there). The test tells such a later line itself, so
  // the case is always covered, and looks for the person wherever it is in the list.
  const personAt = site.shown().beach.length;
  await sceneEval(scene, () => (window as any).FM.activity.emit({ kind: "greet", phase: "waiting" }));
  await expect.poll(() => site.shown().beach.slice(personAt).some((l: { kind: string }) => l.kind === "greet"), { timeout: 5_000 }).toBe(true);
  await tab("La playa").click();
  const PERSON = /Pasa alguien con el mate →|Pasaron varias personas/;
  const GREET = /Una persona espera para saludar a Estelita|Varias personas saludaron a Estelita/;
  // A person who never reaches the page leaves no such row, and the test fails here (#557, C5: checked by removing the
  // person's emit above, which fails this line with "element(s) not found").
  await expect(page.locator("#beach-body li").filter({ hasText: PERSON }).first()).toBeVisible({ timeout: 5_000 });
  // The page's rows and the state, read at the same moment, until they agree (the page renders after the state).
  const beachNow = () =>
    page.evaluate(() => {
      const w = window as any;
      const expected = w.FM.groupLog.groupLog(w.FMSite.state().beach, 300).map(w.FM.groupLog.format);
      const shown = [...document.querySelectorAll("#beach-body li > span")].map((span) => (span.textContent || "").trim());
      return { expected, shown };
    });
  await expect.poll(async () => { const b = await beachNow(); return b.shown.length > 0 && JSON.stringify(b.shown) === JSON.stringify(b.expected); }, { message: "La playa shows the state's lines grouped, newest first", timeout: 5_000 }).toBe(true);
  const { shown } = await beachNow();
  const greetRow = shown.findIndex((line) => GREET.test(line));
  const personRow = shown.findLastIndex((line) => PERSON.test(line));
  expect(personRow, `the person is in La playa: ${JSON.stringify(shown)}`).toBeGreaterThanOrEqual(0);
  expect(greetRow, `the later greet is in La playa: ${JSON.stringify(shown)}`).toBeGreaterThanOrEqual(0);
  expect(greetRow, `the later greet is above the person, newest first: ${JSON.stringify(shown)}`).toBeLessThan(personRow);

  // Every tab, hidden or not, and what a reload would get.
  for (const name of ["Cómo funciona", "La playa", "Música", "La IA", "Hoy"]) {
    await tab(name).click();
    const text = await page.innerText("body");
    expect(text, `${name}: no chat text`).not.toContain(TEXT);
    expect(text, `${name}: no author`).not.toContain("autor-zq");
  }
  const all = await page.evaluate(() => document.documentElement.outerHTML);
  for (const s of [TEXT, "autor-zq", "otro-zq"]) expect(all, `the page's markup: ${s}`).not.toContain(s);
  const state = await (await fetch(`${site.base}api/state`)).text();
  expect(state.length, "the state is not empty").toBeGreaterThan(100);
  for (const s of [TEXT, "autor-zq", "otro-zq"]) expect(state, `/api/state: ${s}`).not.toContain(s);
});
