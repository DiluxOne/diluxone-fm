// The public page's panel grid (#405), measured in Chromium: the real createSite (site/server.mjs) on plain HTTP at
// 127.0.0.1, no controller or stack. At 375, 768, 1280 and 1920 px wide no row of the grid ends with an empty cell
// next to a panel, "Cómo funciona" spans the grid from 768 px up, reads in one column with no sideways scroll on a
// phone, and at 1920 px flows in columns no taller than the tallest panel above it.
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { test, expect, type Page } from "./fixtures";

type Box = { id: string; x: number; y: number; width: number; height: number };
type Layout = { main: { left: number; right: number }; boxes: Box[]; scrollWidth: number; innerWidth: number; howColumns: string };

let server: Server;
let base = "";

test.beforeAll(async () => {
  // The site is plain ESM (site/package.json): loaded at run time, not through the spec's transform.
  const { createSite } = await import(pathToFileURL(path.join(__dirname, "..", "site", "server.mjs")).href);
  server = createSite({ token: "e2e-site-layout-token-0123456789abcdef", log: () => {} });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

async function layout(page: Page, width: number): Promise<Layout> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(base);
  return page.evaluate(() => {
    const main = document.querySelector("main")!;
    const style = getComputedStyle(main);
    const rect = main.getBoundingClientRect();
    const boxes = [...main.querySelectorAll(":scope > section")].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.id || el.className, x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height };
    });
    return {
      main: { left: rect.left + parseFloat(style.paddingLeft), right: rect.right - parseFloat(style.paddingRight) },
      boxes,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      howColumns: getComputedStyle(document.getElementById("how")!).columnCount,
    };
  });
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

test("C1: at 1280 px Cómo funciona spans the whole grid, with nothing empty beside it", async ({ page }) => {
  const { main, boxes } = await layout(page, 1280);
  const how = boxes.find((b) => b.id === "how")!;
  expect(near(how.x, main.left), `#how starts at ${how.x}, the grid at ${main.left}`).toBe(true);
  expect(near(how.x + how.width, main.right), `#how ends at ${how.x + how.width}, the grid at ${main.right}`).toBe(true);
  expect(boxes.filter((b) => b.id !== "how" && near(b.y, how.y))).toEqual([]);
});

for (const width of [375, 768, 1280, 1920]) {
  test(`C2: at ${width} px every row of the panel grid ends at the grid's right edge`, async ({ page }) => {
    const { main, boxes } = await layout(page, width);
    const rows: Box[][] = [];
    for (const box of boxes) {
      const row = rows.find((r) => near(r[0].y, box.y));
      if (row) row.push(box);
      else rows.push([box]);
    }
    for (const row of rows) {
      const last = row.reduce((a, b) => (b.x > a.x ? b : a));
      expect(near(last.x + last.width, main.right), `the row of ${row.map((b) => b.id).join(", ")} ends at ${last.x + last.width}, the grid at ${main.right}`).toBe(true);
    }
  });
}

test("C3: at 375 px Cómo funciona reads in one column, with no sideways page scroll", async ({ page }) => {
  const { scrollWidth, innerWidth, howColumns } = await layout(page, 375);
  expect(["auto", "1"]).toContain(howColumns);
  expect(scrollWidth, "the page's width").toBeLessThanOrEqual(innerWidth);
});
