// Issue #662: at night the people fishing on the pier carry a lantern whose halo (1.3 m, "lighter" blend) adds up into
// one bright blob. The reporter expects the lamp posts to be the only lights: the people fishing add no light outside
// their own figures and tackle. The pier is drawn by the scene's own code (FM.pier.draw) onto offscreen canvases, with
// 0 and with 4 people fishing, at night; the silhouette of the people is read from the same two draws at midday, when
// no lantern is lit.
import { test, expect, type Page } from "../fixtures";
import { startStack, type Stack } from "../stack";

let stack: Stack;
let page: Page;

test.beforeAll(async ({ browser }) => {
  stack = await startStack("production");
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(stack.sceneUrl);
  await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

test("at night the 4 people fishing add no light outside their own figures: no lantern, no halo", async () => {
  const result = await page.evaluate(() => {
    const FM = (window as any).FM;
    const W = 1280;
    const H = 720;
    const AREA_W = 680; // the pier's offscreen box (scene/pier.js BOX)
    const AREA_H = 480;
    const fishers = FM.pier.fishermen;

    let seed = 662;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    function render(palette: any, t: number, people: number): Uint8ClampedArray {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#22365c";
      ctx.fillRect(0, 0, W, H);
      fishers.clear();
      for (let i = 0; i < people; i++) {
        const look = { ...FM.human.randomLook(rnd, true), shorts: false, sleeves: "long", shoes: "sneakers", hat: "cap", umbrella: null };
        fishers.place(t, FM.human.create(look), rnd);
      }
      FM.pier.draw(ctx, palette, t, 0.5);
      fishers.clear();
      return ctx.getImageData(0, 0, AREA_W, AREA_H).data;
    }

    // Later than any time the live scene has used, so the pier's cached layers are redrawn for each palette.
    const base = Date.now() + 1e8;
    const day = { ...FM.beach.PALETTES.day };
    const night = { ...FM.beach.PALETTES.night };

    // Midday: no lantern is lit, so what the 4 people change is their figures, rods, lines, buckets and splashes.
    const dayWithout = render(day, base, 0);
    const dayWith = render(day, base, 4);
    const mask = new Uint8Array(AREA_W * AREA_H);
    let figurePixels = 0;
    const R = 8; // margin for antialiasing and the small movement of the float between the two moments
    for (let y = 0; y < AREA_H; y++) {
      for (let x = 0; x < AREA_W; x++) {
        const i = (y * AREA_W + x) * 4;
        if (dayWith[i] === dayWithout[i] && dayWith[i + 1] === dayWithout[i + 1] && dayWith[i + 2] === dayWithout[i + 2]) continue;
        figurePixels++;
        for (let dy = Math.max(0, y - R); dy <= Math.min(AREA_H - 1, y + R); dy++) {
          for (let dx = Math.max(0, x - R); dx <= Math.min(AREA_W - 1, x + R); dx++) mask[dy * AREA_W + dx] = 1;
        }
      }
    }

    // 02:00, the same two frames at night.
    const nightWithout = render(night, base + 1000, 0);
    const nightWith = render(night, base + 1000, 4);
    const luma = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    let brighter = 0;
    let brightest = 0;
    for (let y = 0; y < AREA_H; y++) {
      for (let x = 0; x < AREA_W; x++) {
        if (mask[y * AREA_W + x]) continue;
        const i = (y * AREA_W + x) * 4;
        const gain = luma(nightWith, i) - luma(nightWithout, i);
        if (gain > 5) brighter++;
        if (gain > brightest) brightest = gain;
      }
    }
    return { figurePixels, brighter, brightest: Math.round(brightest) };
  });

  expect(result.figurePixels, "the 4 people fishing are drawn").toBeGreaterThan(0);
  expect(
    result.brighter,
    `${result.brighter} pixels outside the figures and their tackle are brighter by more than 5 of 255 at night (the lanterns' halos; the brightest gains ${result.brightest})`,
  ).toBe(0);
});
