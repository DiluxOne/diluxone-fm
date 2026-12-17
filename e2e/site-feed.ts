// The public site (site/server.mjs) for the site's own specs (#477): the real createSite on plain HTTP at 127.0.0.1,
// no controller or stack, and a fixed snapshot of what a running radio's /live socket sends first (shapes as in
// tests/site-render.test.js), so the panels are as full as on air and screenshots are deterministic.
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import type { Page } from "./fixtures";

export const AT = Date.UTC(2026, 11, 6, 15, 30);
const PASS = {
  pass: 12, skipped: null, messages: 6, accepted: 4, dropped: 1, greetings: 1, byCode: 4, toClaude: 0, called: false, capped: false, fallback: false,
  changes: [{ field: "scene.waves", value: "up", label: "más olas", votes: 3 }],
  decision: { waves: 0.7, estelita: "chasing_foam", genre: "cumbia", style: null, vibe: "upbeat", bpm: 100 },
  brainMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
};
const DAILY = { date: "2026-12-06", passes: 40, genres: { cumbia: 9, "cumbia/villera": 2 }, vibes: { night: 3 }, genreMinutes: { bossa: 120 }, blocked: { link: 2, injection: 1, impersonation: 0, abuse: 1 }, tokens: { input: 12000, output: 800 }, costUsd: 0.12 };

// The snapshot, its `updatedAt` (the tiles' freshness) at `at`.
export function snapshot(at = AT) {
  return {
    v: 1,
    type: "snapshot",
    data: {
      vote: { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }, { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] }] },
      passes: Array.from({ length: 10 }, (_, i) => ({ at: at - i * 300_000, pass: { ...PASS, pass: 12 - i } })),
      block: { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 },
      blocked24h: { link: 2, injection: 1, impersonation: 0, abuse: 0 },
      spend: { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 },
      brain: { status: "on", reason: null },
      weather: { temperature: 21.5, description: "parcialmente nublado", precipitation: 0, timeOfDay: "day" },
      today: DAILY,
      days: [DAILY, { ...DAILY, date: "2026-12-05", passes: 70 }],
      beach: Array.from({ length: 8 }, (_, i) => ({ at: at - (7 - i) * 60_000, kind: i % 2 ? "bark" : "fisherman", text: i % 2 ? "Estelita ladró" : "Llega un pescador al muelle" })),
      updatedAt: at,
    },
  };
}

export async function startSite(): Promise<{ base: string; close: () => Promise<void> }> {
  // The site is plain ESM (site/package.json): loaded at run time, not through the spec's transform.
  const { createSite } = await import(pathToFileURL(path.join(__dirname, "..", "site", "server.mjs")).href);
  const server: Server = createSite({ token: "e2e-site-feed-token-0123456789abcdef", log: () => {} });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

// Opens the page at `width`×`height`, with the snapshot on its socket when `live`, and waits for the panels to fill.
export async function load(page: Page, base: string, width: number, live = true, height = 900) {
  if (live) await page.routeWebSocket("**/live", (ws) => ws.send(JSON.stringify(snapshot(Date.now() - 4_000))));
  await page.setViewportSize({ width, height });
  await page.goto(base);
  if (live) await page.locator("#passes-body li").nth(9).waitFor({ state: "attached" }); // in La IA, a hidden tab
}
