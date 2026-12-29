// C6 (#597): Administración's new controls in a real browser: Al aire > YouTube and Transmisión, and Monitor >
// Reconexión y vigilancia. Each is changed through the page, saved, and shows the new value after a reload; the
// transmission reaches FM_RUN_DIR/<station>/stream.json (#599), and a two-admin race on the same rev is refused.
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { consoleErrors } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

// The station has a test key loaded (a fake value), and no live one.
test.beforeEach(async () => {
  stack = await startStack("production", {}, undefined, () => ({ YT_TEST_STREAM_KEY: "e2e-fake-test-key" }));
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

async function reload(page: Page, route: string) {
  await page.reload();
  const section = page.locator(`section.page[data-page="${route}"]`);
  await expect(section).toBeVisible();
  await page.waitForLoadState("networkidle");
  return section;
}

// A toast with its text (an error toast stays on screen past a later confirmation's).
const toast = (page: Page, text: string) => page.locator("#toasts .toast", { hasText: text });

test("C6: Al aire's YouTube card saves the channel, privacy, quota and recovery times, and keeps them after a reload", async ({ page }) => {
  const errors = consoleErrors(page);
  let section = await open(page, "al-aire");
  const card = section.locator("#yt-live-settings");
  await expect(card.locator("#yt-recover-after")).toHaveValue("6");
  await expect(card.locator("#yt-privacy")).toHaveValue("copy");
  await card.locator("#yt-channel").fill("UCabcdefghijklmnopqrstuv");
  await card.locator("#yt-privacy").selectOption("unlisted");
  await card.locator("#yt-quota").fill("20000");
  await card.locator("#yt-recover-after").fill("12");
  await card.locator("#yt-recover-check").fill("4");
  await card.locator("#yt-recover-idle").fill("45");
  await card.locator("#yt-recreate-every").fill("90");
  await card.locator("#yt-live-save").click();
  await expect(toast(page, "YouTube guardado")).toBeVisible();
  section = await reload(page, "al-aire");
  await expect(section.locator("#yt-channel")).toHaveValue("UCabcdefghijklmnopqrstuv");
  await expect(section.locator("#yt-privacy")).toHaveValue("unlisted");
  await expect(section.locator("#yt-quota")).toHaveValue("20000");
  await expect(section.locator("#yt-recover-after")).toHaveValue("12");
  await expect(section.locator("#yt-recover-check")).toHaveValue("4");
  await expect(section.locator("#yt-recover-idle")).toHaveValue("45");
  await expect(section.locator("#yt-recreate-every")).toHaveValue("90");
  expect((await stack.config()).settings.youtube).toMatchObject({ channelId: "UCabcdefghijklmnopqrstuv", privacy: "unlisted", quotaPerDay: 20000, recoverAfterMin: 12 });
  // Valores de fábrica fills today's values for review, without saving.
  await section.locator("#yt-live-defaults").click();
  await expect(section.locator("#yt-recover-after")).toHaveValue("6");
  await expect(section.locator("#yt-quota")).toHaveValue("");
  expect((await stack.config()).settings.youtube.recoverAfterMin).toBe(12);
  expect(errors).toEqual([]);
});

test("C6: Al aire's Transmisión card saves the bitrates, keyframe, 1080p with its confirmation and the key, and keeps them after a reload", async ({ page }) => {
  let section = await open(page, "al-aire");
  const card = section.locator("#transmission-settings");
  await expect(card.locator("#tx-resolution")).toHaveValue("720p30");
  await expect(card.locator("#tx-confirm1080")).toBeHidden();
  await expect(card.locator("#tx-key-test")).toHaveText("cargada");
  await expect(card.locator("#tx-key-live")).toHaveText("falta");
  await card.locator("#tx-video").fill("4500");
  await card.locator("#tx-audio").selectOption("160");
  await card.locator("#tx-keyframe").fill("3");
  await card.locator("#tx-resolution").selectOption("1080p30");
  await expect(card.locator("#tx-confirm1080")).toBeVisible();
  // 1080p without its confirmation is refused, with the reason, and nothing changes.
  await card.locator("#tx-save").click();
  await expect(toast(page, "confirm1080")).toBeVisible();
  expect((await stack.config()).settings.transmission.resolution).toBe("720p30");
  await card.locator("#tx-confirm1080").check();
  await card.locator("#tx-key").selectOption("test");
  await card.locator("#tx-save").click();
  await expect(toast(page, "Transmisión guardada")).toBeVisible();
  section = await reload(page, "al-aire");
  await expect(section.locator("#tx-video")).toHaveValue("4500");
  await expect(section.locator("#tx-audio")).toHaveValue("160");
  await expect(section.locator("#tx-keyframe")).toHaveValue("3");
  await expect(section.locator("#tx-resolution")).toHaveValue("1080p30");
  await expect(section.locator("#tx-confirm1080")).toBeChecked();
  await expect(section.locator("#tx-key")).toHaveValue("test");
  // What stream.sh reads, and the stack step's trigger for the new resolution.
  await expect.poll(() => JSON.parse(readFileSync(path.join(stack.runDir, "mar-de-ajo", "stream.json"), "utf8"))).toEqual({ width: 1920, height: 1080, fps: 30, videoKbps: 4500, audioKbps: 160, keyframeSeconds: 3, streamKey: "test" });
  // The live key is not loaded here: choosing it is refused in plain Spanish and the test key stays.
  await section.locator("#tx-key").selectOption("live");
  await section.locator("#tx-save").click();
  await expect(toast(page, "No hay clave real cargada en esta radio")).toBeVisible();
  expect((await stack.config()).settings.transmission.streamKey).toBe("test");
  // Valores de fábrica: today's 720p30 and 3000 kbps, filled for review, without saving.
  await section.locator("#tx-defaults").click();
  await expect(section.locator("#tx-resolution")).toHaveValue("720p30");
  await expect(section.locator("#tx-video")).toHaveValue("3000");
  expect((await stack.config()).settings.transmission.videoKbps).toBe(4500);
});

test("C6: Monitor's Reconexión y vigilancia card saves the watchdog's timings and keeps them after a reload", async ({ page }) => {
  let section = await open(page, "monitor");
  const card = section.locator("#watchdog-settings");
  await expect(card.locator("#wd-grace")).toHaveValue("45");
  await card.locator("#wd-grace").fill("90");
  await card.locator("#wd-ladder").fill("20");
  await card.locator("#wd-recovered").fill("10");
  await card.locator("#wd-save").click();
  await expect(toast(page, "Reconexión y vigilancia guardadas")).toBeVisible();
  section = await reload(page, "monitor");
  await expect(section.locator("#wd-grace")).toHaveValue("90");
  await expect(section.locator("#wd-ladder")).toHaveValue("20");
  await expect(section.locator("#wd-recovered")).toHaveValue("10");
  expect((await stack.config()).settings.watchdog).toEqual({ rebuildGraceSec: 90, ladderEveryMin: 20, recoveredMin: 10 });
  await section.locator("#wd-defaults").click();
  await expect(section.locator("#wd-grace")).toHaveValue("45");
  expect((await stack.config()).settings.watchdog.rebuildGraceSec).toBe(90);
});

test("C6: a page that read an older rev is refused with a plain message when another admin saved first", async ({ page }) => {
  // The page never hears the other admin's save: its live stream is blocked for this test, so it keeps the rev it read.
  await page.route("**/api/events", (route) => route.abort());
  const section = await open(page, "monitor");
  await expect(section.locator("#wd-grace")).toHaveValue("45");
  const rev = (await stack.config()).rev;
  expect((await stack.post("/api/settings", { watchdog: { recoveredMin: 30 }, rev })).status).toBe(200);
  await section.locator("#wd-grace").fill("60");
  await section.locator("#wd-save").click();
  await expect(toast(page, "Otro administrador guardó cambios")).toBeVisible();
  expect((await stack.config()).settings.watchdog).toEqual({ rebuildGraceSec: 45, ladderEveryMin: 15, recoveredMin: 30 });
});
