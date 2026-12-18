// Moderación in production (#460): a viewer who writes against Estelita in the (fake) YouTube chat gets a strike
// in the day's list; the admin blocks their channel from it, and their next greeting never reaches the screen;
// unblocked, it does. The blocked words and names save, survive a reload and are audited with who changed them.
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

  const section = await open(page, "moderacion");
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

test("C4: the blocked names and words save, survive a reload and are audited; a blocked name never reaches the screen", async ({ page }) => {
  const errors = consoleErrors(page);
  page.on("dialog", (dialog) => dialog.accept());
  let section = await open(page, "moderacion");
  await section.locator("#blocked-authors").fill("@pesado\n@otro_pesado");
  await section.locator("#blocked-words").fill("palabrota\notra palabrota");
  await section.locator("#moderation-save").click();
  await expect(section.locator("#moderation-saved")).toContainText("Guardado");

  await page.reload();
  section = page.locator('section.page[data-page="moderacion"]');
  await expect(section.locator("#blocked-authors")).toHaveValue("@pesado\n@otro_pesado");
  await expect(section.locator("#blocked-words")).toHaveValue("palabrota\notra palabrota");
  const moderation = (await settings(stack)).moderation;
  expect(moderation.blockedAuthors).toEqual(["@pesado", "@otro_pesado"]);
  expect(moderation.blockedWords).toEqual(["palabrota", "otra palabrota"]);
  // The names are listed with their 30 days, and can be renewed.
  const row = section.locator("#blocked-expiry tbody tr", { hasText: "@pesado" }).first();
  await expect(row.locator('td[data-label="Quedan"]')).toHaveText("30 días");
  await row.getByRole("button", { name: "Renovar 30 días" }).click();
  await expect(page.locator("#toasts")).toContainText("Bloqueo renovado");

  // The audit keeps who changed it, and counts for the names (they identify YouTube users), never the names.
  const entry = (await audited(stack, "settings.update")).find((e) => e.target === "moderation" && e.details?.changed?.moderation?.blockedWords);
  expect(entry).toMatchObject({ actor: ADMIN, details: { changed: { moderation: { blockedWords: ["palabrota", "otra palabrota"], blockedAuthors: { added: 2, removed: 0, total: 2 } } } } });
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

  // Cleared again.
  await section.locator("#blocked-authors").fill("");
  await section.locator("#blocked-words").fill("");
  await section.locator("#moderation-save").click();
  await expect.poll(async () => (await settings(stack)).moderation.blockedWords).toEqual([]);
  expect((await settings(stack)).moderation.blockedAuthors).toEqual([]);
  expect(errors).toEqual([]);
});
