// The fullest beach (#577): at the most people the Laboratorio allows (density 2) on a simulated January afternoon at
// 15:00, with three beach groups asked for at once (scene/families.js), the scene keeps its frame rate for 20 s. Its
// requestAnimationFrame deltas are judged by frameVerdict (e2e/helpers/frame-budget.mts, #410): few long gaps and
// little time lost to them, which a slow shared runner still passes and a drawing that blocks the main thread fails.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneStep } from "./helpers/lab";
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

test("C7: the fullest beach, three groups on a January afternoon at density 2, keeps the frame rate for 20 s", { tag: "@slow" }, async () => {
  test.setTimeout(180_000);
  const MEASURE_MS = 20_000;
  // Muted from the Laboratorio (held across a reload, #465): the music graph still runs and costs what it costs, but
  // the page's music watchdog, which a loaded shared runner's lagging audio clock would drive to a reload in the
  // middle of the measure, stays quiet. The frames are what this measures.
  await openTool(page, "Música");
  await page.locator("#mute").click();
  await expect.poll(() => sceneEval(page, () => Boolean((window as any).Tone?.getDestination().mute)), { timeout: 10_000 }).toBe(true);
  // Set up and measured on one document: a reload all the same starts both over (helpers/scene-ready.mts `step`).
  const fps = await sceneStep(page, async () => {
    // A January afternoon, 15:00 in Argentina, running from now on (the scene's clock, as the Laboratorio's own would).
    await sceneEval(page, () => {
      const FM = (window as any).FM;
      const base = Date.UTC(2027, 0, 14, 18, 0, 0);
      const t0 = Date.now();
      FM.clock.now = () => new Date(base + (Date.now() - t0));
      FM.life.setDensity(2);
      for (const kind of ["family_sea", "family_ball", "family_sand"]) FM.life.trigger(kind);
    });
    await expect.poll(() => sceneEval(page, () => (window as any).FM.life.families.groups.length), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    await sceneEval(page, () => {
      const w = window as any;
      w.__fps = { deltas: [] as number[], start: performance.now(), people: 0, groups: 0 };
      let last = -1;
      const tick = (now: number) => {
        if (last >= 0) w.__fps.deltas.push(now - last);
        last = now;
        const st = w.FM.life.families;
        w.__fps.people = Math.max(w.__fps.people, st.people);
        w.__fps.groups = Math.max(w.__fps.groups, st.groups.length);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.waitForTimeout(MEASURE_MS);
    return sceneEval(page, () => (window as any).__fps ?? { deltas: [], people: 0, groups: 0 });
  });
  const verdict = frameVerdict(fps.deltas);
  expect(fps.groups, "groups on the beach").toBeGreaterThanOrEqual(3);
  expect(fps.people, "their people at once").toBeLessThanOrEqual(8);
  expect(verdict.ok, verdict.reason).toBe(true);
});
