// Laboratorio in a real browser (#461): the page on a development stack, its scene in the iframe, the Actividad
// feed, and what the scene says it is doing (its #stage attributes and, in development, FM.debug and FM.skyWeather).
import type { Browser, Frame, Page } from "@playwright/test";
import { expect } from "../fixtures";
import type { Stack } from "../stack";

// Tall enough that the scene stays on screen while a tool below it is used: Chromium stops painting an unseen frame.
export const LAB_VIEWPORT = { width: 1600, height: 2400 };

export async function openLab(browser: Browser, stack: Stack): Promise<Page> {
  const page = await browser.newPage({ viewport: LAB_VIEWPORT });
  watchScene(page);
  await page.goto(`${stack.controlUrl}/#/laboratorio`);
  await expect(stage(page)).toHaveAttribute("data-connected", "true");
  await expect(stage(page)).toHaveAttribute("data-dev", "true");
  return page;
}

// What the lab's scene and the controller say to each other over the scene's WebSocket, parsed, from the moment
// the page is opened (openLab), reloads included.
const traffic = new WeakMap<Page, { sent: any[]; received: any[] }>();
function watchScene(page: Page) {
  const seen = { sent: [] as any[], received: [] as any[] };
  traffic.set(page, seen);
  const parse = (payload: string | Buffer) => {
    try {
      return typeof payload === "string" ? JSON.parse(payload) : null;
    } catch {
      return null; // not JSON: not a message
    }
  };
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => { const m = parse(f.payload); if (m) seen.sent.push(m); });
    ws.on("framereceived", (f) => { const m = parse(f.payload); if (m) seen.received.push(m); });
  });
}
// The scene's reports of a type (e.g. music_state), and the controller's messages of a type (e.g. vote).
export const sceneSent = (page: Page, type: string): any[] => (traffic.get(page)?.sent ?? []).filter((m) => m?.type === type);
export const sceneReceived = (page: Page, type: string): any[] => (traffic.get(page)?.received ?? []).filter((m) => m?.type === type);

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

// The scene's music_state reports (every 5 s), as the lab page's WebSocket sends them.
export const musicStates = (page: Page): any[] => sceneSent(page, "music_state");
