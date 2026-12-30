// The light on the people fishing on the pier at night (#662) in a real browser: Laboratorio's scene at 02:00 under
// "Nublado", its frame with 4 people compared pixel by pixel with the same frame without them (helpers/pier-frames.ts).
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneState, sceneStep, stage } from "./helpers/lab";
import { FRAME, fisherBox, inBox, pierTwice } from "./helpers/pier-frames";

const SEEDS = [1, 2, 3]; // three crowds: other spots, looks and poses
const PEOPLE = 4;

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

// The radio's clock at 02:00 and a cloudy sky, by hand, once the palette's fade and the weather's easing are over.
async function cloudyNight() {
  await openTool(page, "Hora y clima");
  await page.locator('#weather-presets button[data-preset="nublado"]').click();
  await page.locator('[data-who="clock"] [data-mode="manual"]').click();
  await page.locator("#hour").fill("2");
  await page.locator("#clock-apply").click();
  await expect.poll(async () => (await sceneState(page))?.clock?.hour, { timeout: 5_000 }).toBe(2);
  await expect.poll(async () => (await sceneState(page))?.pier?.period, { timeout: 5_000 }).toBe("night");
  await page.locator("#lab-scene").scrollIntoViewIfNeeded();
  await expect(stage(page)).toHaveAttribute("data-weather-settled", "true", { timeout: 60_000 });
  await expect(stage(page)).toHaveAttribute("data-palette-settled", "true", { timeout: 60_000 });
}

const nightFrames = (seed: number) =>
  sceneStep(page, async () => {
    await cloudyNight();
    return pierTwice(page, { seed, people: PEOPLE });
  });

test("C2: at 02:00 under a cloudy sky, 4 people fishing brighten nothing outside their own boxes, and nobody has a lantern", async () => {
  test.setTimeout(240_000);
  for (const seed of SEEDS) {
    const { drawn, people, crowd, empty, control } = await nightFrames(seed);
    expect(people, `crowd ${seed}`).toHaveLength(PEOPLE);
    expect(drawn.map((d) => Object.keys(d).sort()), "each one is drawn with a rod and no lantern").toEqual(people.map(() => ["id", "rod"]));
    expect(control, "two draws of the same frame are the same").toBe(0);
    const boxes = people.map(fisherBox);
    let brightest = { by: 0, x: 0, y: 0 };
    let changed = 0;
    for (let y = 0; y < FRAME.h; y++) {
      for (let x = 0; x < FRAME.w; x++) {
        const i = 4 * (y * FRAME.w + x);
        const by = Math.max(crowd[i] - empty[i], crowd[i + 1] - empty[i + 1], crowd[i + 2] - empty[i + 2]);
        if (boxes.some((b) => inBox(b, x, y))) changed += by > 5 ? 1 : 0;
        else if (by > brightest.by) brightest = { by, x, y };
      }
    }
    expect(changed, "the people are in the frame").toBeGreaterThan(0);
    expect(brightest.by, `crowd ${seed}: a pixel outside the boxes got brighter: ${JSON.stringify(brightest)}`).toBeLessThanOrEqual(5);
  }
});

const luminance = (rgba: Uint8Array, i: number) => 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];

test("C3: at 02:00 under a cloudy sky, each of 4 people fishing reads against the night above the rail, with a screenshot of the stretch", async ({}, testInfo) => {
  test.setTimeout(240_000);
  for (const seed of SEEDS) {
    const { people, crowd, empty, masks, shot, control } = await nightFrames(seed);
    await testInfo.attach(`pier-night-${seed}.png`, { body: shot, contentType: "image/png" });
    expect(control, "two draws of the same frame are the same").toBe(0);
    expect(masks).toHaveLength(PEOPLE);
    for (const { id, railY, alpha } of masks) {
      const { Z, state, act } = people.find((p) => p.id === id)!;
      const who = `crowd ${seed}, person ${id} (${state} ${act}) at Z ${Z.toFixed(1)} m`;
      let sum = 0;
      let n = 0;
      for (let y = 0; y < railY; y++) {
        for (let x = 0; x < FRAME.w; x++) {
          const o = y * FRAME.w + x;
          if (alpha[o] < 128) continue; // outside the figure
          sum += Math.abs(luminance(crowd, 4 * o) - luminance(empty, 4 * o));
          n++;
        }
      }
      expect(n, `${who}: the figure alone has pixels above the rail`).toBeGreaterThan(20);
      expect(sum / n, `${who}: how much it differs from the night behind, of 255`).toBeGreaterThanOrEqual(25);
    }
  }
});
