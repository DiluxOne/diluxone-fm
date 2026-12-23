// Laboratorio · Playa y vida (#577): the three beach-group buttons, at any hour and date, each bring a group that does
// its thing on the scene (read from FM.life.families, never pixels) and an Actividad line.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { expectActivity, openLab, openTool, sceneEval, sceneStep } from "./helpers/lab";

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

// What each group is seen doing on the scene, from FM.life.families. The scene advances at most 0.1 s a frame, so on a
// loaded host its time runs slower than the wall clock: the polls leave room for it.
const doing = (activity: string) =>
  sceneEval(page, (a: string) => {
    const st = (window as any).FM.life.families;
    const g = st && st.groups.find((x: any) => x.activity === a && !x.leaving);
    if (!g) return "none";
    if (a === "sea") return g.members.some((m: any) => m.depth > 0.1) ? "in the sea" : g.state;
    if (a === "ball") return g.ball ? "playing ball" : g.state;
    return g.state === "sand" && g.members.some((m: any) => m.child) ? "on the sand" : g.state;
  }, activity);

test("C8: each beach-group button brings its group to the scene, which does it, with its Actividad line", async () => {
  test.setTimeout(360_000);
  await openTool(page, "Playa y vida");
  // An empty beach first, so each group is the one the button asked for.
  await sceneEval(page, () => {
    (window as any).FM.life.setDensity(0);
    (window as any).FM.life.clear();
  });
  const buttons: [string, string, string, RegExp][] = [
    ["family_sea", "Una familia al mar", "in the sea", /Se meten al mar/],
    ["family_ball", "Pelota en la orilla", "playing ball", /Juegan a la pelota en la orilla/],
    ["family_sand", "Chicos en la arena", "on the sand", /Llega una familia a la playa/],
  ];
  for (const [kind, label, what, line] of buttons) {
    const button = page.locator("#kinds button", { hasText: label });
    await sceneStep(page, async () => {
      // Its busy label is checked with every life kind in e2e/lab-estelita.spec.ts.
      await button.click();
      await expectActivity(page, /Llega una familia a la playa/);
      await expect.poll(() => doing(kind.slice(7)), { timeout: 90_000 }).toBe(what);
      await expectActivity(page, line, 30_000);
    });
  }
});
