// The pier's leaning piles (#674) in a real browser: the scene serves the 17 rows drawn one by one, both piles of each
// leaning outward, and paints the near piles from their kept canvases along that lean, with no error on the page. And
// the bottom beam (#675) of a row in the sea, from one pile to the other and down to the water that covers it.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, sceneEval } from "./helpers/lab";

let stack: Stack;
let page: Page;
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.reload(); // so an error while the scene loads is heard too
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

test("C1: the scene draws the pier's piles leaning outward, the near ones from their kept canvases", async () => {
  expect(await sceneEval(page, () => typeof (window as any).FM?.pier?.shape), "the pier says where its piles are").toBe("function");
  const rows = await sceneEval(page, () => (window as any).FM.pier.shape().rows as any[]);
  expect(rows).toHaveLength(17);
  for (const { Z, piles } of rows) {
    for (const { side, top, foot } of piles) {
      const lean = (Math.atan2((foot[0] - top[0]) * (side === "inner" ? 1 : -1), foot[1] - top[1]) * 180) / Math.PI;
      expect(Math.abs(lean - 7), `the ${side} pile at ${Z} m leans ${lean} degrees`).toBeLessThanOrEqual(0.5);
    }
  }
  // Each near pile painted alone, with the colors of the frame on air: its leaning axis is concrete halfway up and
  // near its foot, and a pile's width beside the axis there is nothing.
  const painted = await sceneEval(page, () => {
    const FM = (window as any).FM;
    return FM.pier.near().map((p: any) => {
      const row = FM.pier.shape().rows.find((r: any) => r.Z === p.Z);
      const { top, foot, width } = row.piles[1];
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext("2d")!;
      p.draw(ctx);
      const alpha = (x: number, y: number) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[3];
      const at = (k: number) => alpha(foot[0] + (top[0] - foot[0]) * k, foot[1] + (top[1] - foot[1]) * k);
      const y = foot[1] + (top[1] - foot[1]) * 0.4;
      const axis = foot[0] + (top[0] - foot[0]) * 0.4;
      return { id: p.id, middle: at(0.5), foot: at(0.1), beside: alpha(axis + width, y) };
    });
  });
  expect(painted.map((p: any) => p.id)).toEqual(["pier-pile-1", "pier-pile-2"]);
  for (const p of painted) expect(p, p.id).toMatchObject({ middle: 255, foot: 255, beside: 0 });
  expect(errors).toEqual([]);
});

test("C2, C3: the bottom beam of the first row in the sea is painted between its feet, down to its water line", async () => {
  expect(await sceneEval(page, () => typeof (window as any).FM?.pier?.water), "the pier says where its water is").toBe("function");
  // The pier alone on a canvas of its own, over a swell and more at each waves: how opaque a few columns between the two
  // piles are, from the beam's top to the water, under the water and above it.
  const seen = await sceneEval(page, () => {
    const FM = (window as any).FM;
    const row = FM.pier.shape().rows.find((r: any) => r.inSea);
    const { from, to, thickness } = row.beam;
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const meter = thickness * 2; // px, at this row
    const columns = [0.15, 0.35, 0.5, 0.65, 0.85].map((k) => Math.round(from[0] + (to[0] - from[0]) * k));
    const alpha = (y: number) => columns.map((x) => ctx.getImageData(x, Math.round(y), 1, 1).data[3]);
    let t = performance.now();
    return [0.2, 0.8].map((waves) => {
      const out = { waves, out: 0, covered: 0, holes: 0, under: 0, over: 0 };
      for (let i = 0; i < 48; i++) {
        t += 250;
        FM.beach.shoreline(t, waves); // the sea moves on first, as in every frame
        ctx.clearRect(0, 0, 1280, 720);
        FM.pier.draw(ctx, FM.beach.PALETTES.day, t, waves);
        const { h, y } = FM.pier.water()[0];
        for (let at = Math.ceil(from[1]); at < Math.floor(y); at++) if (alpha(at).some((a) => a < 255)) out.holes++;
        if (alpha(y + 0.12 * meter).some((a) => a > 128)) out.under++;
        if (h < 0.15) out.out++;
        else out.covered++;
        if (h > 0.15 && alpha(y - 0.12 * meter).some((a) => a > 128)) out.over++; // only the reflection of the row behind may be there
      }
      return out;
    });
  });
  const [calm, rough] = seen;
  for (const s of seen) expect(s, `waves ${s.waves}`).toMatchObject({ holes: 0, under: 0, over: 0 });
  expect(calm).toMatchObject({ out: 48, covered: 0 });
  expect(rough.out).toBeGreaterThan(0);
  expect(rough.covered).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
