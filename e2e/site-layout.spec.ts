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

// What a running radio's /live socket sends first (shapes as in tests/site-render.test.js): the last 10 passes, a
// vote, the block, the blocked attacks, the spend and a few beach lines, so the panels are as tall as on air.
const AT = Date.UTC(2026, 11, 6, 15, 30);
const PASS = {
  pass: 12, skipped: null, messages: 6, accepted: 4, dropped: 1, greetings: 1, byCode: 4, toClaude: 0, called: false, capped: false, fallback: false,
  changes: [{ field: "scene.waves", value: "up", label: "más olas", votes: 3 }],
  decision: { waves: 0.7, estelita: "chasing_foam", genre: "cumbia", style: null, vibe: "upbeat", bpm: 100 },
  brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
};
const DAILY = { date: "2026-12-06", passes: 40, genres: { cumbia: 9, "cumbia/villera": 2 }, vibes: { night: 3 }, genreMinutes: { bossa: 120 }, blocked: { link: 2, injection: 1, impersonation: 0, abuse: 1 }, tokens: { input: 12000, output: 800 }, costUsd: 0.12 };
const SNAPSHOT = {
  v: 1,
  type: "snapshot",
  data: {
    vote: { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }, { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] }] },
    passes: Array.from({ length: 10 }, (_, i) => ({ at: AT - i * 300_000, pass: { ...PASS, pass: 12 - i } })),
    block: { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 },
    blocked24h: { link: 2, injection: 1, impersonation: 0, abuse: 0 },
    spend: { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 },
    brain: { status: "on", reason: null },
    weather: null,
    today: DAILY,
    days: [DAILY],
    beach: Array.from({ length: 8 }, (_, i) => ({ at: AT - i * 60_000, kind: i % 2 ? "bark" : "fisherman", text: i % 2 ? "Estelita ladró" : "Llega un pescador al muelle" })),
    updatedAt: AT,
  },
};

async function layout(page: Page, width: number, live = false): Promise<Layout> {
  if (live) await page.routeWebSocket("**/live", (ws) => ws.send(JSON.stringify(SNAPSHOT)));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(base);
  if (live) await expect(page.locator("#passes-body li")).toHaveCount(10);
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

for (const [width, live] of [375, 768, 1280, 1920].flatMap((w) => [[w, false], [w, true]] as const)) {
  test(`C2: at ${width} px${live ? " with a live feed" : ""} every row of the panel grid ends at the grid's right edge`, async ({ page }) => {
    const { main, boxes } = await layout(page, width, live);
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

test("C4: at 1920 px Cómo funciona flows in columns, no taller than the tallest panel above it", async ({ page }) => {
  const { boxes, howColumns } = await layout(page, 1920, true);
  expect(Number(howColumns)).toBeGreaterThan(1);
  const how = boxes.find((b) => b.id === "how")!;
  const above = boxes.filter((b) => b.id !== "how" && b.id !== "video" && b.y < how.y);
  const tallest = Math.max(...above.map((b) => b.height));
  expect(how.height, `#how is ${how.height} px tall, the tallest panel above ${tallest} px`).toBeLessThanOrEqual(tallest);
});
