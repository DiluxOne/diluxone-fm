// Laboratorio in a real browser (#461): the page on a development stack, its scene in the iframe, the Actividad
// feed, and what the scene says it is doing (its #stage attributes and, in development, FM.debug and FM.skyWeather).
import type { Browser, Frame, Page } from "@playwright/test";
import { expect } from "../fixtures";
import type { Stack } from "../stack";
import { findActivity, type Folded } from "./activity-lines.mts";
import { SceneTracker } from "./scene-ready.mts";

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

// How long a read of the scene waits for its hello: as long as an expect waits (playwright.config.ts).
const SCENE_WAIT_MS = process.env.FM_E2E_REAL_BRAIN === "1" ? 60_000 : 20_000;

// What the lab's scene and the controller say to each other over the scene's WebSocket, parsed, from the moment
// the page is watched (openLab, or a spec before its goto), reloads included; and which document of the scene's
// frame said hello (helpers/scene-ready.mts, #543). `scene: "lab"` watches the #lab-scene iframe, `"page"` a page
// that is the scene itself.
const trackers = new WeakMap<Page, SceneTracker>();
export function watchScene(page: Page, scene: "lab" | "page" = "lab"): SceneTracker {
  const known = trackers.get(page);
  if (known) return known;
  const isScene = scene === "lab" ? (f: Frame) => f.name() === "lab-scene" : (f: Frame) => f === page.mainFrame();
  const tracker = new SceneTracker(isScene).watch(page);
  trackers.set(page, tracker);
  return tracker;
}
function tracked(page: Page): SceneTracker {
  const tracker = trackers.get(page);
  if (!tracker) throw new Error("watchScene(page) before the page opens the scene");
  return tracker;
}
// The scene's reports of a type (e.g. music_state), and the controller's messages of a type (e.g. vote).
export const sceneSent = (page: Page, type: string): any[] => (trackers.get(page)?.sent ?? []).filter((m) => m?.type === type);
export const sceneReceived = (page: Page, type: string): any[] => (trackers.get(page)?.received ?? []).filter((m) => m?.type === type);

export const stage = (page: Page) => page.frameLocator("#lab-scene").locator("#stage");

// The scene's frame, once its current document said hello and #stage says it is connected. Never
// contentFrame() directly: a frame read across a reload throws "Execution context was destroyed".
export async function sceneFrame(page: Page): Promise<Frame> {
  const tracker = tracked(page);
  await expect.poll(() => sceneEval(page, () => document.getElementById("stage")?.dataset.connected ?? null), { timeout: SCENE_WAIT_MS }).toBe("true");
  return (await tracker.readyFrame(SCENE_WAIT_MS)) as Frame;
}

// Evaluates `fn` in the scene's current document, after its hello; a reload in the middle waits for the next
// hello and reads again (helpers/scene-ready.mts).
export function sceneEval<R, A = undefined>(page: Page, fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
  return tracked(page).evaluate<R>(fn, arg, SCENE_WAIT_MS);
}

// What the scene's development debug view says ({ target, mode, estelita, friend, visiting, clock, … }).
export async function sceneState(page: Page): Promise<any> {
  return sceneEval(page, () => (window as any).FM?.debug?.state() ?? null);
}

// The weather reading the scene received last (scene/sky-weather.js).
export async function sceneReading(page: Page): Promise<any> {
  return sceneEval(page, () => (window as any).FM?.skyWeather?.reading() ?? null);
}

// "Empezar transmisión nueva" from the API: posts /api/reset and resolves once the scene took it (its reset then
// its state, or, had it reloaded meanwhile, its new hello and state).
export async function resetStream(page: Page, stack: Stack): Promise<void> {
  await tracked(page).reset(() => stack.post("/api/reset"), SCENE_WAIT_MS);
}

// A step whose effect lives on the scene's document, run again on the new one when the scene reloads during it
// (helpers/scene-ready.mts `step`). The step itself keeps its own waits; only a reload makes it run again.
export function sceneStep<R>(page: Page, run: () => Promise<R>): Promise<R> {
  return tracked(page).step(run, SCENE_WAIT_MS);
}

// The scene reloads (as its music watchdog does under load), and its next document said hello.
export async function reloadScene(page: Page): Promise<void> {
  const tracker = tracked(page);
  const epoch = tracker.epoch;
  await sceneEval(page, () => setTimeout(() => location.reload(), 0));
  await tracker.until(() => tracker.epoch > epoch && tracker.ready(), Date.now() + SCENE_WAIT_MS, "hello after the reload");
}

export async function openTool(page: Page, name: string) {
  await page.getByRole("tab", { name, exact: true }).click();
}

// Every line of the Actividad feed: its text and, for a line folded into a group, the line itself (its tooltip).
export async function activityLines(page: Page): Promise<string[]> {
  return page.locator("#lab-activity li").evaluateAll((lis) => lis.map((li) => `${li.textContent}\n${(li as HTMLElement).title}`));
}

// An Actividad line matching `re` shows within `timeout` (5 s: the criterion's limit for an effect). With its `kind`
// and the rows from `before` the click, its kind's new summary counts too (helpers/activity-lines.mts, #646).
export async function expectActivity(page: Page, re: RegExp, timeout = 5_000, folded: Folded = {}) {
  let found: string | undefined;
  await expect
    .poll(async () => {
      const lines = await activityLines(page);
      found = findActivity(lines, re, folded);
      return found === undefined ? lines.join(" | ") : "found";
    }, { timeout, message: `Actividad says ${re}${folded.kind ? ` or its ${folded.kind} summary` : ""}` })
    .toBe("found");
}

// The scene's music_state reports (every 5 s), as the lab page's WebSocket sends them.
export const musicStates = (page: Page): any[] => sceneSent(page, "music_state");
