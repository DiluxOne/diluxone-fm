// The people fishing on the pier (#576) in a real browser: the fullest pier (dusk, density 2, the fisherman button up
// to what the pier holds) keeps the scene's frame rate. The scene's requestAnimationFrame deltas over 20 s are judged
// by frameVerdict (e2e/helpers/frame-budget.mts, #410): few long gaps and little time lost to them.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneState, sceneStep } from "./helpers/lab";
import { frameVerdict } from "./helpers/frame-budget.mts";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

const pier = async () => (await sceneState(page))?.pier ?? null;

// The radio's clock by hand at `hour`, until the scene says it is that period of the day.
async function clockAt(hours: number[], period: string) {
  await openTool(page, "Hora y clima");
  const who = page.locator('[data-who="clock"]');
  await who.locator('[data-mode="manual"]').click();
  for (const hour of hours) {
    await page.locator("#hour").fill(String(hour));
    await page.locator("#clock-apply").click();
    await expect.poll(async () => (await sceneState(page))?.clock?.hour, { timeout: 5_000 }).toBe(hour);
    try {
      await expect.poll(async () => (await pier())?.period, { timeout: 3_000 }).toBe(period);
      return;
    } catch {
      // the real sunset moves dusk: the next hour
    }
  }
  expect((await pier())?.period, `no hour of ${hours.join(", ")} is ${period}`).toBe(period);
}

test("C5: the fullest pier at dusk, density 2 and the fisherman button to the cap, keeps the frame rate for 20 s", { tag: "@slow" }, async () => {
  test.setTimeout(330_000);
  expect(await sceneEval(page, () => Boolean((window as any).FM?.pier?.fishermen)), "the pier keeps a list of the people fishing").toBe(true);
  // Clear weather, so nothing but the hour and the density sets how many may fish.
  await openTool(page, "Hora y clima");
  await page.locator('#weather-presets button[data-preset="dia_soleado"]').click();
  await clockAt([19.5, 20, 20.5, 19], "dusk");
  await openTool(page, "Playa y vida");
  await page.locator("#density").fill("2");
  await page.locator("#density").dispatchEvent("change");
  await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(2);
  // Found by its label once: while busy the label reads "Entrando…".
  const labels = await page.locator("#kinds button b").allTextContents();
  const button = page.locator("#kinds button").nth(labels.indexOf("Pescador en el muelle"));
  const cap = await sceneEval(page, () => (window as any).FM.pier.fishermen.MAX as number);
  expect(cap).toBe(6);
  await sceneStep(page, async () => {
    for (let i = 0; i < cap + 1 && ((await pier())?.count ?? 0) < cap; i++) {
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expect(button).not.toHaveClass(/busy/, { timeout: 10_000 });
    }
    await expect.poll(async () => (await pier())?.count, { timeout: 5_000 }).toBe(cap);
  });
  // Everyone has walked out to their spot and has a line in the water. The scene's step is capped at 0.1 s
  // (scene/main.js), so on a loaded runner drawing few frames the walk out along the deck takes several times
  // longer than its real minute: the wait allows for it, and the frame rate is judged only after.
  await expect.poll(async () => (await pier())?.fishing, { timeout: 180_000 }).toBe(cap);
  await page.locator("#lab-scene").scrollIntoViewIfNeeded();
  const deltas = await sceneEval(page, () => new Promise<number[]>((resolve) => {
    const out: number[] = [];
    let last = -1;
    const start = performance.now();
    const tick = (now: number) => {
      if (last >= 0) out.push(now - last);
      last = now;
      if (now - start < 20_000) requestAnimationFrame(tick);
      else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const verdict = frameVerdict(deltas);
  expect(verdict.ok, verdict.reason).toBe(true);
  expect((await pier())?.count).toBeGreaterThanOrEqual(cap - 1);
});
