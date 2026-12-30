// Laboratorio · Playa y vida (#577): the three beach-group buttons, at any hour and date, each bring a group that does
// its thing on the scene (read from FM.life.families, never pixels) and an Actividad line. And the ball group's passes
// with the whole body (#668): thrown and caught with the hands, with a screenshot of each for the review.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { expectActivity, openLab, openTool, sceneEval, sceneState, sceneStep } from "./helpers/lab";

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

test("C2: the ball group throws and catches with its hands: the ball leaves one and arrives at both raised ones, with a screenshot of each", async ({}, testInfo) => {
  test.setTimeout(360_000);
  // Three in the afternoon, so the screenshots show the beach whatever the hour of the run.
  await openTool(page, "Hora y clima");
  await page.locator('[data-who="clock"] [data-mode="manual"]').click();
  await page.locator("#hour").fill("15");
  await page.locator("#clock-apply").click();
  await expect.poll(async () => (await sceneState(page)).clock.hour, { timeout: 5_000 }).toBe(15);
  await openTool(page, "Playa y vida");
  const seen = await sceneStep(page, async () => {
    // Some groups kick it: an empty beach and the button again, until one that throws comes.
    await expect.poll(async () => {
      await sceneEval(page, () => {
        const { life } = (window as any).FM;
        life.setDensity(0);
        life.clear();
      });
      await page.locator("#kinds button", { hasText: "Pelota en la orilla" }).click();
      await expect.poll(() => sceneEval(page, () => (window as any).FM.life.families.groups.length), { timeout: 10_000 }).toBe(1);
      return sceneEval(page, () => (window as any).FM.life.families.groups[0].mode);
    }, { timeout: 120_000, message: "a group that throws" }).toBe("throw");
    // Every frame of the scene: who does what, and the canvas as the ball leaves a hand and as it is caught.
    await sceneEval(page, () => {
      const w = window as any;
      const { life, space } = w.FM;
      const rec: any = { moves: [] as string[], left: null, raised: null, caught: null, shots: {} };
      w.__pass = rec;
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      // A copy of the canvas, turned into an image only at the end: that takes long, and would hold the ball's flight up.
      const shot = () => {
        const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        return copy;
      };
      let was: string | null = null;
      const tick = () => {
        if (w.__pass !== rec || rec.caught !== null) return;
        requestAnimationFrame(tick);
        const g = life.families.groups[0];
        if (!g || !g.ball) return;
        for (const m of g.members) if (m.move && !rec.moves.includes(m.move)) rec.moves.push(m.move);
        const { ball } = g;
        const off = (h: number[]) => Math.hypot(h[0] - ball.x, h[1] - ball.y);
        const thrower = g.members.find((m: any) => m.move === "throw");
        if (ball.state === "arc" && was === "held" && thrower) {
          rec.left = off(thrower.hands[1]); // px from the hand it left
          rec.shots.release = shot();
        }
        was = ball.state;
        if (g.caught) {
          const by = g.members.find((m: any) => m.id === g.caught.by);
          rec.caught = off(by.hands[1]);
          // How high both hands are, as a share of their height.
          rec.raised = [1, -1].map((side) => (by.y - by.hands[side][1]) / (by.Hm * space.ppm(by.y)));
          rec.shots.catch = shot();
        }
      };
      requestAnimationFrame(tick);
    });
    // One in five passes is missed on purpose: the next one is caught.
    await expect.poll(() => sceneEval(page, () => (window as any).__pass.caught !== null), { timeout: 150_000, message: "a pass caught" }).toBe(true);
    return sceneEval(page, () => {
      const { shots, ...rec } = (window as any).__pass;
      return { ...rec, shots: Object.fromEntries(Object.entries(shots).map(([name, copy]) => [name, (copy as HTMLCanvasElement).toDataURL("image/png")])) };
    });
  });
  for (const [name, url] of Object.entries(seen.shots as Record<string, string>)) await testInfo.attach(`${name}.png`, { body: Buffer.from(url.split(",")[1], "base64"), contentType: "image/png" });
  expect(seen.moves).toEqual(expect.arrayContaining(["throw", "catch"]));
  expect(Object.keys(seen.shots).sort()).toEqual(["catch", "release"]);
  expect(seen.left, "px from the hand as it leaves").toBeLessThanOrEqual(4);
  expect(seen.caught, "px from the hand as it arrives").toBeLessThanOrEqual(4);
  for (const h of seen.raised) expect(h, "both hands up in front of the chest").toBeGreaterThan(0.55);
});
