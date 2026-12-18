// Laboratorio in a real browser (#461): the page on a development stack, its scene in the iframe, the Actividad
// feed, and what the scene says it is doing (its #stage attributes and, in development, FM.debug and FM.skyWeather).
import type { Browser, Frame, Page } from "@playwright/test";
import { expect } from "../fixtures";
import type { Stack } from "../stack";

// Tall enough that the scene stays on screen while a tool below it is used: Chromium stops painting an unseen frame.
export const LAB_VIEWPORT = { width: 1600, height: 2400 };

export async function openLab(browser: Browser, stack: Stack): Promise<Page> {
  const page = await browser.newPage({ viewport: LAB_VIEWPORT });
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
  await expect(stage(page)).toHaveAttribute("data-connected", "true");
  await expect(stage(page)).toHaveAttribute("data-dev", "true");
  return page;
}

export const stage = (page: Page) => page.frameLocator("#lab-scene").locator("#stage");

export async function sceneFrame(page: Page): Promise<Frame> {
  return (await (await page.locator("#lab-scene").elementHandle())!.contentFrame())!;
}

// What the scene's development debug view says ({ target, mode, estelita, friend, visiting, clock, … }).
export async function sceneState(page: Page): Promise<any> {
  return (await sceneFrame(page)).evaluate(() => (window as any).FM.debug?.state() ?? null);
}

// The weather reading the scene received last (scene/sky-weather.js).
export async function sceneReading(page: Page): Promise<any> {
  return (await sceneFrame(page)).evaluate(() => (window as any).FM.skyWeather.reading());
}

export async function openTool(page: Page, name: string) {
  await page.getByRole("tab", { name, exact: true }).click();
}

// Every line of the Actividad feed: its text and, for a line folded into a group, the line itself (its tooltip).
export async function activityLines(page: Page): Promise<string[]> {
  return page.locator("#lab-activity li").evaluateAll((lis) => lis.map((li) => `${li.textContent}\n${(li as HTMLElement).title}`));
}

// An Actividad line matching `re` shows within `timeout` (5 s: the criterion's limit for an effect).
export async function expectActivity(page: Page, re: RegExp, timeout = 5_000) {
  await expect.poll(async () => (await activityLines(page)).find((l) => re.test(l)) ?? (await activityLines(page)).join(" | "), { timeout }).toMatch(re);
}

// The scene's music_state reports (every 5 s) as the lab page's WebSocket sends them.
export function musicStates(page: Page): any[] {
  const out: any[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (frame) => {
      if (typeof frame.payload !== "string" || !frame.payload.includes('"music_state"')) return;
      try {
        out.push(JSON.parse(frame.payload));
      } catch {
        // Not JSON: not a report.
      }
    });
  });
  return out;
}
