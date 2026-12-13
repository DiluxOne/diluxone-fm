// The overlay's text must read on a phone watching the 720p stream (#320, #373): the scene at 1280×720, with the weather
// line and the live vote showing at the same time, read through getComputedStyle and getBoundingClientRect.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

test.describe.configure({ mode: "serial" });

// Floors at 1280×720, in CSS pixels: #320's, raised about 1.4 times by #373; the pill and the weather line made
// smaller by #430 so they leave the sky to the moon and the sun.
const FLOORS: Record<string, number> = {
  ".logo": 50,
  ".ai-note": 24,
  ".live": 22,
  "#weather-line": 18,
  ".vote-head": 20,
  ".vote-label": 24,
  ".vote-count": 24,
  "#strip-text": 24,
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
  // #430: the pill against the frame's top edge, the weather line under "radio con IA" at the top left.
  const at = await scene.evaluate(() => {
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const r = (s: string) => {
      const b = document.querySelector(s)!.getBoundingClientRect();
      return { x: (b.left - stage.left) / scale, y: (b.top - stage.top) / scale, bottom: (b.bottom - stage.top) / scale };
    };
    return { live: r(".live"), aiNote: r(".ai-note"), weather: r("#weather-line") };
  });
  expect(at.live.y, "the pill's top").toBeLessThanOrEqual(20);
  expect(at.weather.y, "the weather line under \"radio con IA\"").toBeGreaterThanOrEqual(at.aiNote.bottom);
  expect(Math.abs(at.weather.x - at.aiNote.x), "the weather line aligned with \"radio con IA\"").toBeLessThanOrEqual(2);
});

// The longest a strip message gets: two lines at 24px (scene/strip-messages.js's textMax).
const LONG_STRIP = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés";

test("with the bigger text, the weather, the vote and a two-line strip showing, no overlay elements overlap or cross the middle (C2)", async () => {
  // Given the bigger text.
  await expectFloors();
  const boxes = await scene.evaluate((longStrip) => {
    // The development-only mute button is hidden on air; show it while measuring, so the check holds whenever it shows.
    const mute = document.getElementById("mute")!;
    const muteHidden = mute.hidden;
    mute.hidden = false;
    // The strip with its longest text, set and measured in this one task so the ticker cannot replace it meanwhile.
    const strip = document.getElementById("strip")!;
    const stripText = document.getElementById("strip-text")!;
    const before = { className: strip.className, text: stripText.textContent, transition: strip.style.transition };
    strip.style.transition = "none";
    strip.className = "strip on tip";
    stripText.textContent = longStrip;
    const stripLines = Math.round(stripText.getBoundingClientRect().height / parseFloat(getComputedStyle(strip).lineHeight));
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const pick: Array<[string, string, "left" | "right" | null]> = [
      ["logo", ".logo", "left"],
      ["ai-note", ".ai-note", "left"],
      ["live", ".live", "right"],
      ["weather", "#weather-line", "left"],
      ["vote", "#vote", "left"],
      ["mute", "#mute", "left"],
      ["strip", "#strip.on", null],
    ];
    const out: Array<{ name: string; side: "left" | "right" | null; x: number; y: number; w: number; h: number }> = [];
    for (const [name, selector, side] of pick) {
      const node = document.querySelector(selector) as HTMLElement | null;
      if (!node || node.hidden || node.offsetParent === null) continue;
      const r = node.getBoundingClientRect();
      out.push({ name, side, x: (r.left - stage.left) / scale, y: (r.top - stage.top) / scale, w: r.width / scale, h: r.height / scale });
    }
    mute.hidden = muteHidden;
    strip.className = before.className;
    stripText.textContent = before.text;
    strip.style.transition = before.transition;
    return { out, stripLines };
  }, LONG_STRIP);
  expect(boxes.stripLines, "the strip shows its longest text in two lines").toBe(2);
  const names = boxes.out.map((b) => b.name);
  for (const required of ["logo", "ai-note", "live", "weather", "vote", "mute", "strip"]) expect(names).toContain(required);

  for (const b of boxes.out) {
    if (b.side === "left") expect(b.x + b.w, `${b.name} stays left of the middle`).toBeLessThanOrEqual(640);
    if (b.side === "right") expect(b.x, `${b.name} stays right of the middle`).toBeGreaterThanOrEqual(640);
    expect(b.x, `${b.name} inside the screen`).toBeGreaterThanOrEqual(0);
    expect(b.y + b.h, `${b.name} inside the screen`).toBeLessThanOrEqual(720);
  }
  for (let i = 0; i < boxes.out.length; i++) {
    for (let j = i + 1; j < boxes.out.length; j++) {
      const a = boxes.out[i];
      const b = boxes.out[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `${a.name} and ${b.name} overlap`).toBe(false);
    }
  }
});

test("'radio con IA' and the Open-Meteo attribution show at 0.85 opacity or more (C3)", async () => {
  const opacity = await scene.evaluate(() => ({
    aiNote: parseFloat(getComputedStyle(document.querySelector(".ai-note")!).opacity),
    credit: parseFloat(getComputedStyle(document.getElementById("weather-line")!).opacity),
  }));
  expect(opacity.aiNote, '"radio con IA" opacity').toBeGreaterThanOrEqual(0.85);
  expect(opacity.credit, "Open-Meteo attribution opacity").toBeGreaterThanOrEqual(0.85);
  await expect(scene.locator("#weather-line")).toContainText("Clima: Open-Meteo.com");
  await expect(scene.locator(".ai-note")).toHaveText("radio con IA");
});

// #430: the pill and the weather line covered the moon. Every position the sun and the moon can take (every palette
// pair mixed at k = 0..1 in 0.05 steps): each persistent element either stays clear of every disc or dodges it.
test("no persistent overlay element covers the sun or the moon without fading out (C2)", async () => {
  const problems = await scene.evaluate(() => {
    const FM = (window as any).FM;
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const measure = (node: Element) => {
      const r = node.getBoundingClientRect();
      return { x: (r.left - stage.left) / scale, y: (r.top - stage.top) / scale, w: r.width / scale, h: r.height / scale };
    };
    const overlaps = (a: any, b: any) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const overlay = FM.overlay.create(document);
    overlay.weather({ temperature: -10, description: "parcialmente nublado" }); // the longest weather line
    const elements: Array<[string, string, boolean]> = [
      ["logo", ".logo", false],
      ["ai-note", ".ai-note", false],
      ["live", ".live", true],
      ["weather", "#weather-line", true],
    ];
    const out: string[] = [];
    const names = Object.keys(FM.beach.PALETTES);
    const now = Date.now();
    for (const a of names) {
      for (const b of names) {
        for (let i = 0; i <= 20; i++) {
          const P = FM.beach.mixPalette(FM.beach.PALETTES[a], FM.beach.PALETTES[b], i / 20);
          const discs = FM.frameMath.skyDiscs(P, 0);
          overlay.update(now, [], FM.frameMath.skyDiscs(P));
          for (const [name, selector, mayDodge] of elements) {
            const node = document.querySelector(selector)!;
            if (!discs.some((d: any) => overlaps(measure(node), d))) continue;
            if (!mayDodge || !node.classList.contains("dodge")) out.push(`${name} covers a disc at ${a}→${b} k=${i / 20}`);
          }
        }
      }
    }
    overlay.update(now, [], []);
    return out;
  });
  expect(problems).toEqual([]);
});
