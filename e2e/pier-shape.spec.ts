// The pier's leaning piles (#674) in a real browser: the scene serves the 17 rows drawn one by one, both piles of each
// leaning outward, and paints the near piles from their kept canvases along that lean, with no error on the page. And
// the bottom beam (#675) of a row in the sea, from one pile to the other and down to the water that covers it. And its
// clean concrete (#705), with the water's band as the only mark on it, and the blocks' and the girder's (#706). And the
// whole pier (#676) at midday, at sunset, at night and in the rain, with a screenshot of each for the review.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneReading, sceneState, sceneStep, stage } from "./helpers/lab";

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

test("C2 (#705): the piles of the first row in the sea are one color over the water's band, and darker inside it", async () => {
  // The pier alone on a canvas of its own, by day: how bright both piles are along their axis, at many heights.
  const seen = await sceneEval(page, () => {
    const FM = (window as any).FM;
    const row = FM.pier.shape().rows.find((r: any) => r.inSea);
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const BAND = 0.18; // m
    let t = performance.now();
    const out: any[] = [];
    for (const waves of [0.2, 0.8, 1]) {
      for (let i = 0; i < 24; i++) {
        t += 600; // past the half second between two redraws of what is kept, so it is the day's from the first frame
        FM.beach.shoreline(t, waves); // the sea moves on first, as in every frame
        ctx.clearRect(0, 0, 1280, 720);
        FM.pier.draw(ctx, FM.beach.PALETTES.day, t, waves);
        const { h } = FM.pier.water()[0];
        for (const { side, top, foot } of row.piles) {
          const at = (height: number) => {
            const k = height / 3.75; // from the foot, at the mean water, to the top
            const [r, g, b, a] = ctx.getImageData(Math.round(foot[0] + (top[0] - foot[0]) * k), Math.round(foot[1] + (top[1] - foot[1]) * k), 1, 1).data;
            return a === 255 ? (r + g + b) / 3 : -1;
          };
          const dry: number[] = [];
          for (let height = h + BAND + 0.06; height < 3.6; height += 0.04) dry.push(at(height));
          out.push({ where: `the ${side} pile at waves ${waves}, the water at ${h.toFixed(2)} m`, low: Math.min(...dry), high: Math.max(...dry), wet: [0.11, 0.14].map((over) => at(h + over)) }); // over the ring of foam
        }
      }
    }
    return out;
  });
  expect(seen).toHaveLength(3 * 24 * 2);
  for (const { where, low, high, wet } of seen) {
    expect(low, `${where}: concrete all the way up`).toBeGreaterThan(0);
    expect(high - low, `${where}: from ${low} to ${high}`).toBeLessThan(10); // a pixel off the axis of a round pile
    for (const inside of wet) expect(inside, `${where}: the band`).toBeLessThan(low - 8);
  }
  expect(errors).toEqual([]);
});

test("C1 (#706): the front of the nearest whole block is one flat color, and the near girder one from top to bottom", async () => {
  // The pier alone on a canvas of its own, by day. What is read is in meters: the front of a block goes from 3.75 to 4.6 m
  // up, 1 m across and half a meter before its row; the girder's face is at X -4.3, from 4.6 to 5.05 m up.
  const seen = await sceneEval(page, () => {
    const FM = (window as any).FM;
    const { project } = FM.pier;
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
    const t = performance.now() + 60_000; // far past the half second between two redraws of what is kept, so it is the day's
    FM.beach.shoreline(t, 0.5); // the sea moves on first, as in every frame
    FM.pier.draw(ctx, FM.beach.PALETTES.day, t, 0.5);

    // The girder from 9 to 15 m, before the first block in the sea that stands in front of it: each column of the screen,
    // how much its brightness changes from under the slab to the girder's bottom edge.
    const X = FM.pier.METERS.inner;
    const girder: any[] = [];
    for (let x = Math.ceil(project(X, 5, 9)[0]); x <= Math.floor(project(X, 5, 15)[0]); x++) {
      const Z = (X * FM.space.FOCAL) / (x - FM.space.CENTER_X);
      const column: number[] = [];
      let opaque = true;
      for (let y = Math.ceil(project(X, 4.98, Z)[1]); y <= Math.floor(project(X, 4.66, Z)[1]); y++) {
        const [r, g, b, a] = pixel(x, y);
        column.push((r + g + b) / 3);
        opaque = opaque && a === 255;
      }
      girder.push({ where: `the girder at ${Z.toFixed(2)} m`, opaque, rows: column.length, change: Math.max(...column) - Math.min(...column) });
    }

    // The nearest block with its whole front in the frame stands on one of the piles among the figures.
    for (const p of FM.pier.near()) p.draw(ctx);
    const whole = FM.pier.shape().rows
      .flatMap(({ Z, piles }: any) => piles.map(({ side, top }: any) => ({ Z, side, middle: ((top[0] - FM.space.CENTER_X) * Z) / FM.space.FOCAL })))
      .map(({ Z, side, middle }: any) => ({ Z, side, from: project(middle - 0.5, 4.6, Z - 0.5), to: project(middle + 0.5, 3.75, Z - 0.5) }))
      .find(({ from, to }: any) => from[0] >= 0 && from[1] >= 0 && to[0] <= 1280 && to[1] <= 720);
    const colors = new Set<string>();
    for (let y = Math.ceil(whole.from[1]) + 1; y < Math.floor(whole.to[1]) - 1; y++) {
      for (let x = Math.ceil(whole.from[0]) + 1; x < Math.floor(whole.to[0]) - 1; x++) colors.add(pixel(x, y).join());
    }
    return { girder, block: { Z: whole.Z, side: whole.side, height: whole.to[1] - whole.from[1], colors: [...colors] } };
  });
  expect(seen.girder.length, "columns of the girder").toBeGreaterThan(100);
  for (const { where, opaque, rows, change } of seen.girder) {
    expect(opaque, `${where} is concrete`).toBe(true);
    expect(rows, `${where}: rows read`).toBeGreaterThan(15);
    expect(change, where).toBeLessThan(6); // the faintest drip changed it by more than 10
  }
  expect(seen.block).toMatchObject({ Z: 11.5, side: "inner" });
  expect(seen.block.height).toBeGreaterThan(50);
  expect(seen.block.colors, "the front of the block").toHaveLength(1);
  expect(seen.block.colors[0]).toMatch(/,255$/);
  expect(errors).toEqual([]);
});

const FRAME = { w: 1280, h: 720 };
const MOMENTS = [
  { name: "midday", preset: "dia_soleado", hours: [12], period: "day", rain: false },
  { name: "sunset", preset: "dia_soleado", hours: [19.5, 20, 20.5, 19], period: "dusk", rain: false },
  { name: "night", preset: "dia_soleado", hours: [2], period: "night", rain: false },
  { name: "rain", preset: "llovizna", hours: [12], period: "day", rain: true },
];

// The weather and the radio's clock by hand, until the scene says so and has finished fading into them.
async function setMoment({ preset, hours, period, rain }: (typeof MOMENTS)[number]) {
  await openTool(page, "Hora y clima");
  await page.locator(`#weather-presets button[data-preset="${preset}"]`).click();
  await expect.poll(async () => ((await sceneReading(page))?.precipitation?.rain ?? 0) > 0, { timeout: 5_000 }).toBe(rain);
  await page.locator('[data-who="clock"] [data-mode="manual"]').click();
  const now = async () => (await sceneState(page))?.pier?.period;
  for (const hour of hours) {
    await page.locator("#hour").fill(String(hour));
    await page.locator("#clock-apply").click();
    await expect.poll(async () => (await sceneState(page))?.clock?.hour, { timeout: 5_000 }).toBe(hour);
    try {
      await expect.poll(now, { timeout: 3_000 }).toBe(period);
      break;
    } catch {
      // the reading's sunset moves dusk: the next hour
    }
  }
  expect(await now(), `one of the hours ${hours.join(", ")} is ${period}`).toBe(period);
  await page.locator("#lab-scene").scrollIntoViewIfNeeded();
  await expect(stage(page)).toHaveAttribute("data-weather-settled", "true", { timeout: 60_000 });
  await expect(stage(page)).toHaveAttribute("data-palette-settled", "true", { timeout: 60_000 });
}

for (const moment of MOMENTS) {
  test(`C6: the pier (${moment.name}): the nearest whole pile's lean, its bottom beam and the railing's posts, with a screenshot`, async ({}, testInfo) => {
    test.setTimeout(180_000);
    const { shape, shot } = await sceneStep(page, async () => {
      await setMoment(moment);
      return {
        shape: await sceneEval(page, () => (window as any).FM.pier.shape() as any),
        shot: await page.locator("#lab-scene").screenshot(),
      };
    });
    await testInfo.attach(`pier-${moment.name}.png`, { body: shot, contentType: "image/png" });

    const inFrame = (x0: number, y0: number, x1: number, y1: number) => x0 >= 0 && y0 >= 0 && x1 <= FRAME.w && y1 <= FRAME.h;
    // The first pile, near to far, seen whole from under its block to its foot.
    const whole = shape.rows
      .flatMap((row: any) => row.piles.map((pile: any) => ({ row, pile })))
      .find(({ pile: { top, foot, width } }: any) => inFrame(Math.min(top[0], foot[0]) - width / 2, top[1], Math.max(top[0], foot[0]) + width / 2, foot[1]));
    expect(whole, "a whole pile in the frame").toBeTruthy();
    const { row, pile } = whole;
    const lean = (Math.atan2((pile.foot[0] - pile.top[0]) * (pile.side === "inner" ? 1 : -1), pile.foot[1] - pile.top[1]) * 180) / Math.PI;
    expect(Math.abs(lean - 7), `the ${pile.side} pile at ${row.Z} m leans ${lean} degrees`).toBeLessThanOrEqual(0.5);

    // The beam of its row ends at its foot, as thick as the pile is across (half a meter).
    const end = pile.side === "inner" ? row.beam.to : row.beam.from;
    expect(end[0], "the beam reaches the pile's foot").toBeCloseTo(pile.foot[0], 6);
    expect(end[1], "its top is over the foot").toBeLessThan(pile.foot[1]);
    expect(end[1] + row.beam.thickness, "and its bottom under it").toBeGreaterThan(pile.foot[1]);
    expect(row.beam.thickness).toBeCloseTo(pile.width, 6);
    expect(row.beam.to[0] - row.beam.from[0], "it goes from one pile to the other").toBeGreaterThan(pile.width * 4);

    expect(Array.isArray(shape.posts), "the pier says where its railing posts are").toBe(true);
    const posts = shape.posts.filter(({ x, y, width, height }: any) => inFrame(x - width / 2, y - height, x + width / 2, y));
    expect(posts.length, "railing posts in the frame").toBeGreaterThanOrEqual(5);
    expect(posts.some((p: any) => p.lamp), "a lamp post's block among them").toBe(true);
    expect(errors).toEqual([]);
  });
}
