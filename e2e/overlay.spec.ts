// The overlay's text must read on a phone watching the 720p stream (#320): the scene at 1280×720, with the weather
// line and the live vote showing at the same time, read through getComputedStyle and getBoundingClientRect.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

test.describe.configure({ mode: "serial" });

// Floors at 1280×720, in CSS pixels.
const FLOORS: Record<string, number> = {
  ".logo": 34,
  ".ai-note": 18,
  ".live": 22,
  "#weather-line": 16,
  ".vote-label": 17,
  ".vote-count": 17,
};

test.beforeAll(async ({ browser }) => {
  stack = await startStack("production");
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  // The weather and a vote, through the scene's own modules, as the scene receives them.
  await scene.evaluate(() => {
    const FM = (window as any).FM;
    const now = Date.now();
    const vote = FM.messages.validate({
      type: "vote",
      endsAt: now + 20 * 60_000,
      closesAt: now + 15 * 60_000,
      fields: [
        {
          field: "music.genre",
          onAir: { value: "lofi", label: "lofi" },
          values: [
            { value: "cumbia", label: "cumbia", votes: 12, share: 0.6 },
            { value: "electronica", label: "electrónica", votes: 8, share: 0.4 },
          ],
        },
        {
          field: "music.vibe",
          onAir: { value: "chill", label: "tranqui" },
          values: [{ value: "night", label: "de noche", votes: 5, share: 1 }],
        },
      ],
    });
    if (!vote) throw new Error("the vote message did not validate");
    FM.vote.create(document, document.getElementById("vote")).render(vote);
    FM.overlay.create(document).weather({ temperature: 11, description: "nublado" });
  });
  await expect(scene.locator("#weather-line")).toBeVisible();
  await expect(scene.locator(".vote-label").first()).toBeVisible();
});

test.afterAll(async () => {
  await scene?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  // For the maintainer's review: the overlay with the weather and the vote showing.
  await testInfo.attach("overlay-1280x720.png", { body: await scene.screenshot(), contentType: "image/png" });
});

async function fontSizes(): Promise<Record<string, number>> {
  return scene.evaluate((selectors) => {
    const out: Record<string, number> = {};
    for (const s of selectors) {
      const nodes = [...document.querySelectorAll(s)];
      if (!nodes.length) throw new Error(`${s} is not on the page`);
      out[s] = Math.min(...nodes.map((n) => parseFloat(getComputedStyle(n).fontSize)));
    }
    return out;
  }, Object.keys(FLOORS));
}

async function expectFloors() {
  const sizes = await fontSizes();
  for (const [selector, floor] of Object.entries(FLOORS)) {
    expect(sizes[selector], `${selector} font size`).toBeGreaterThanOrEqual(floor);
  }
}

test("the overlay's text meets the size floors at 1280×720 (C1)", async () => {
  await expectFloors();
});
