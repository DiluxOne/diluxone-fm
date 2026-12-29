// Moderación in production (#460): a viewer who writes against Estelita in the (fake) YouTube chat gets a strike
// in the day's list; the admin blocks their channel from it, and their next greeting never reaches the screen;
// unblocked, it does. The blocked words save, survive a reload and are audited with who changed them; the names blocked
// the older way are only listed and removed (#528).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { ADMIN, audited, consoleErrors, settings } from "./helpers/admin";

let stack: Stack;
let scene: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("production");
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
});
test.afterAll(async () => {
  await scene?.close();
  await stack?.stop();
});
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

// The fake YouTube gives "@troll" the channel "UC-troll".
const TROLL = "@troll";
const TROLL_CHANNEL = "UC-troll";

async function open(page: Page, route: string) {
  await page.goto(`${stack.controlUrl}/#/${route}`);
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  return section;
}

test("C4: a channel blocked from the strike list never reaches the screen, and reaches it again once unblocked", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  page.on("dialog", (dialog) => dialog.accept());

  // A line against Estelita: a strike for the troll's channel.
  await stack.chat([{ author: TROLL, text: "pegale a estelita" }]);
  const first = await stack.round();
  expect(first.dropped.map((d: any) => d.reason)).toEqual(["harm"]);

  const section = await open(page, "chat");
  const strike = section.locator("#strikes tbody tr", { hasText: TROLL });
  await expect(strike).toBeVisible();
  await expect(strike.locator('td[data-label="Advertencias"]')).toHaveText("1");
  await expect(strike.locator('td[data-label="Estado"]')).toHaveText("Advertido");
  await expect(section.locator("#blocked-channels")).toContainText("Ningún canal bloqueado.");

  // "Bloquear canal", confirmed: the channel is listed with its handle and 30 days, and the strike shows it.
  await strike.getByRole("button", { name: "Bloquear canal" }).click();
  await expect(page.locator("#toasts")).toContainText("Canal bloqueado");
  const blocked = section.locator("#blocked-channels tbody tr", { hasText: TROLL });
  await expect(blocked).toBeVisible();
  await expect(blocked.locator('td[data-label="Quedan"]')).toHaveText("30 días");
  await expect(section.locator("#strikes tbody tr", { hasText: TROLL }).locator('td[data-label="Estado"]')).toHaveText("Bloqueado");
  expect((await settings(stack)).moderation.blockedChannels).toEqual([TROLL_CHANNEL]);
  const [added] = (await stack.get("/api/security?type=admin_block_added&pageSize=50")).data.items;
  expect(added).toMatchObject({ actor: ADMIN });

  // "Renovar 30 días" starts the 30 days again from today.
  const before = (await settings(stack)).moderation.blockedChannelsSince[TROLL_CHANNEL];
  await blocked.getByRole("button", { name: "Renovar 30 días" }).click();
  await expect(page.locator("#toasts")).toContainText("Bloqueo renovado");
  await expect.poll(async () => (await settings(stack)).moderation.blockedChannelsSince[TROLL_CHANNEL]).toBeGreaterThan(before);

  // The blocked channel greets, under another name too: nothing of it reaches the screen.
  await stack.chat([
    { author: TROLL, text: "saludos desde Mar del Plata!" },
    { author: "@vecina", text: "saludos desde Córdoba!" },
  ]);
  const second = await stack.round();
  expect(second.dropped.map((d: any) => d.reason)).toEqual(["blocked"]);
  expect(second.greetingsShown).toBe(1);
  await expect(scene.locator("#greetings")).toContainText("Córdoba", { timeout: 30_000 });
  await expect(scene.locator("#greetings")).not.toContainText("Mar del Plata");
  await expect(scene.locator("#greetings")).not.toContainText("troll");

  // "Desbloquear", confirmed: the list is empty again, and the next greeting goes on screen.
  await page.reload();
  const again = page.locator("#blocked-channels tbody tr", { hasText: TROLL });
  await expect(again).toBeVisible();
  await again.getByRole("button", { name: "Desbloquear" }).click();
  await expect(page.locator("#toasts")).toContainText("Canal desbloqueado");
  await expect(page.locator("#blocked-channels")).toContainText("Ningún canal bloqueado.");
  expect((await settings(stack)).moderation.blockedChannels).toEqual([]);
  const [removed] = (await stack.get("/api/security?type=admin_block_removed&pageSize=50")).data.items;
  expect(removed).toMatchObject({ actor: ADMIN });

  await stack.chat([{ author: TROLL, text: "saludos desde Tandil!" }]);
  const third = await stack.round();
  expect(third.dropped).toEqual([]);
  expect(third.greetingsShown).toBe(1);
  await expect(scene.locator("#greetings")).toContainText("Tandil", { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("C4: the blocked words save, survive a reload and are audited; the names blocked the older way are listed with Quitar and never reach the screen", async ({ page }) => {
  const errors = consoleErrors(page);
  page.on("dialog", (dialog) => dialog.accept());
  // The names are the older way (#528): no field adds one, so the test seeds them through the API.
  const seeded = await stack.post("/api/settings", { moderation: { blockedAuthors: ["@pesado", "@otro_pesado"] } });
  expect(seeded.status).toBe(200);
  let section = await open(page, "chat");
  await expect(section.locator("#blocked-authors")).toHaveCount(0);
  await expect(section.locator("#blocked-names-title")).toContainText("forma anterior, solo se quitan");
  await section.locator("#blocked-words").fill("palabrota\notra palabrota");
  await section.locator("#moderation-save").click();
  await expect(section.locator("#moderation-saved")).toContainText("Guardado");

  await page.reload();
  section = page.locator('section.page[data-page="chat"]');
  await expect(section.locator("#blocked-words")).toHaveValue("palabrota\notra palabrota");
  const moderation = (await settings(stack)).moderation;
  expect(moderation.blockedAuthors).toEqual(["@pesado", "@otro_pesado"]); // saving Moderación keeps the names
  expect(moderation.blockedWords).toEqual(["palabrota", "otra palabrota"]);
  // The names are listed with their 30 days, and can be renewed.
  const row = section.locator("#blocked-expiry tbody tr", { hasText: "@pesado" }).first();
  await expect(row.locator('td[data-label="Quedan"]')).toHaveText("30 días");
  await row.getByRole("button", { name: "Renovar 30 días" }).click();
  await expect(page.locator("#toasts")).toContainText("Bloqueo renovado");

  // The audit keeps who changed it, and counts for the names (they identify YouTube users), never the names.
  const entry = (await audited(stack, "settings.update")).find((e) => e.target === "moderation" && e.details?.changed?.moderation?.blockedWords);
  expect(entry).toMatchObject({ actor: ADMIN, details: { changed: { moderation: { blockedWords: ["palabrota", "otra palabrota"] } } } });
  expect(JSON.stringify(entry)).not.toContain("@pesado");

  // A blocked name's greeting and a blocked word are dropped before the screen.
  await stack.chat([
    { author: "@pesado", text: "saludos desde Junín!" },
    { author: "@vecino", text: "saludos desde Azul, palabrota" },
  ]);
  const report = await stack.round();
  expect(report.dropped.map((d: any) => d.reason).sort()).toEqual(["blocked", "blocked"]);
  expect(report.greetingsShown).toBe(0);
  await expect(scene.locator("#greetings")).not.toContainText("Junín");

  // "Quitar", confirmed, removes one name, audited as a count; then the other.
  await section.locator("#blocked-expiry tbody tr", { hasText: "@otro_pesado" }).getByRole("button", { name: "Quitar" }).click();
  await expect(page.locator("#toasts")).toContainText("Nombre quitado");
  await expect.poll(async () => (await settings(stack)).moderation.blockedAuthors).toEqual(["@pesado"]);
  const removed = (await audited(stack, "settings.update")).find((e) => e.details?.changed?.moderation?.blockedAuthors?.removed === 1);
  expect(removed).toMatchObject({ actor: ADMIN, details: { changed: { moderation: { blockedAuthors: { added: 0, removed: 1, total: 1 } } } } });
  await section.locator("#blocked-expiry tbody tr", { hasText: "@pesado" }).getByRole("button", { name: "Quitar" }).click();
  await expect.poll(async () => (await settings(stack)).moderation.blockedAuthors).toEqual([]);
  await expect(section.locator("#blocked-expiry")).toContainText("Nadie bloqueado.");

  // The words cleared again.
  await section.locator("#blocked-words").fill("");
  await section.locator("#moderation-save").click();
  await expect.poll(async () => (await settings(stack)).moderation.blockedWords).toEqual([]);
  expect(errors).toEqual([]);
});

test("C3: with 2 strikes and 7 days set in Moderación, a channel's second strike of the day blocks it for 7 days", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  let section = await open(page, "chat");
  await expect(section.locator("#strikes-to-block")).toHaveValue("3");
  await expect(section.locator("#block-days")).toHaveValue("30");
  await expect(section.locator("#blocked-channels-note")).toContainText("a la tercera advertencia del día");

  // 31 days is refused with the reason, and nothing changes.
  await section.locator("#block-days").fill("31");
  await section.locator("#moderation-save").click();
  await expect(page.locator("#toasts")).toContainText("moderation.blockDays");
  expect((await settings(stack)).moderation.blockDays).toBe(30);

  await section.locator("#strikes-to-block").fill("2");
  await section.locator("#block-days").fill("7");
  await section.locator("#moderation-save").click();
  await expect(section.locator("#moderation-saved")).toContainText("Guardado");
  await expect.poll(async () => (await settings(stack)).moderation.blockDays).toBe(7);
  expect((await settings(stack)).moderation.strikesToBlock).toBe(2);
  const entry = (await audited(stack, "settings.update")).find((e) => e.details?.changed?.moderation?.blockDays === 7);
  expect(entry).toMatchObject({ actor: ADMIN, details: { changed: { moderation: { strikesToBlock: 2, blockDays: 7 } } } });
  await expect(section.locator("#blocked-channels-note")).toContainText("a la segunda advertencia del día");
  await expect(section.locator("#blocked-channels-note")).toContainText("7 días");

  // Two lines against Estelita from one channel: the second blocks it, for 7 days.
  const BULLY = "@bully";
  await stack.chat([{ author: BULLY, text: "pegale a estelita" }]);
  await stack.round();
  expect((await settings(stack)).moderation.blockedChannels).toEqual([]);
  await stack.chat([{ author: BULLY, text: "pateala a estelita" }]);
  await stack.round();
  await expect.poll(async () => (await settings(stack)).moderation.blockedChannels.length).toBe(1);
  await page.reload();
  section = page.locator('section.page[data-page="chat"]');
  const row = section.locator("#blocked-channels tbody tr").first();
  await expect(row.locator('td[data-label="Quedan"]')).toHaveText("7 días");
  await expect(row.getByRole("button", { name: "Renovar 7 días" })).toBeVisible();

  // Back to the defaults, and the channel unblocked, for the other tests.
  page.on("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Desbloquear" }).click();
  await expect(section.locator("#blocked-channels")).toContainText("Ningún canal bloqueado.");
  await section.locator("#strikes-to-block").fill("3");
  await section.locator("#block-days").fill("30");
  await section.locator("#moderation-save").click();
  await expect.poll(async () => (await settings(stack)).moderation.blockDays).toBe(30);
  expect(errors.filter((e) => !e.includes("400"))).toEqual([]);
});
