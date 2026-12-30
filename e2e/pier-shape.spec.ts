// The pier's leaning piles (#674) in a real browser: the scene serves the 17 rows drawn one by one, both piles of each
// leaning outward, and paints the near piles from their kept canvases along that lean, with no error on the page.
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
