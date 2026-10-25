// The contract suite (#144): every control and chat command must change what the scene actually does, within a
// few seconds. It reads the scene through FM.debug.state(), a read-only snapshot that exists only in development
// (scene/main.js), inside Laboratorio's scene iframe.
import { test, expect, type Page, type FrameLocator } from "@playwright/test";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
  await expect(scene().locator("#stage")).toHaveAttribute("data-dev", "true");
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach("scene-state.json", { body: JSON.stringify(await state().catch(() => null), null, 2), contentType: "application/json" });
    await testInfo.attach("lab.png", { body: await page.screenshot(), contentType: "image/png" });
  }
});

const scene = (): FrameLocator => page.frameLocator("#lab-scene");
// The scene's own snapshot (FM.debug.state()), read from inside its iframe.
async function state(): Promise<any> {
  const frame = page.frames().find((f) => f.url().includes(`:${stack.ports.scene}`));
  if (!frame) throw new Error("scene iframe not found");
  return frame.evaluate(() => (window as any).FM.debug.state());
}
const dev = (command: Record<string, unknown>) => stack.post("/api/dev", command);

// Estelita fast asleep: sleeping held by hand, and the clock sped up so she gets to bed and drops off quickly.
async function putToSleep() {
  await dev({ command: "estelita_state", state: "sleeping" });
  await dev({ command: "clock", hour: 14, speed: 60 });
  await expect.poll(async () => (await state()).estelita.asleep, { timeout: 60_000, intervals: [500] }).toBe(true);
  await dev({ command: "clock", hour: null, speed: 1 });
}

test("FM.debug.state() exists in development and is read-only data", async () => {
  const s = await state();
  expect(s.estelita).toHaveProperty("asleep");
  expect(s.target).toHaveProperty("estelita");
});

test("#132: a friend's 'pelea cara a cara' wakes Estelita up and they play", async () => {
  // Fails today: the friend starts the routine and Estelita sleeps on (#132). Remove this line with the fix.
  test.fail(true, "#132: Estelita stays asleep when a friend's routine starts");
  await putToSleep();
  // Laboratorio · Estelita y visitas · "pelea cara a cara" sends this.
  await dev({ command: "estelita_state", state: "auto" });
  await dev({ command: "friend_routine", routine: "wrestle" });
  // The friend comes and starts the routine…
  await expect.poll(async () => (await state()).friend?.routine, { timeout: 30_000, intervals: [500] }).toBe("wrestle");
  // …and Estelita must be awake for it, within a few seconds.
  await expect.poll(async () => (await state()).estelita.asleep, { timeout: 10_000, intervals: [500] }).toBe(false);
});
