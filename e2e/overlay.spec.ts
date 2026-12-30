// The overlay's text must read on a phone watching the 720p stream (#320, #373): the scene at 1280×720, with the live
// vote showing, read through getComputedStyle and getBoundingClientRect.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

let stack: Stack;
let scene: Page;

test.describe.configure({ mode: "serial" });

// Floors at 1280×720, in CSS pixels: #320's, raised about 1.4 times by #373; the pill made smaller by #430 so it
// leaves the sky to the moon and the sun. #437: the weather line under the pill, smaller and fainter than it. #441:
// one type scale, no on-air text under 18 px.
const FLOORS: Record<string, number> = {
  ".logo": 50,
  ".ai-note": 24,
  ".live": 22,
  ".vote-head": 20,
  ".vote-label": 24,
  ".vote-count": 24,
  "#strip-text": 18,
  ".weather-line": 18,
};

test.beforeAll(async ({ browser }) => {
  stack = await startStack("production");
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
  // A vote, through the scene's own modules, as the scene receives them.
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
    const panel = FM.vote.create(document, document.getElementById("vote"));
    panel.render(vote);
    panel.show(true);
  });
  await expect(scene.locator(".vote-label").first()).toBeVisible();
});

test.afterAll(async () => {
  await scene?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  // For the maintainer's review: the overlay with the vote showing.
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
  // #430: the pill against the frame's top edge. #435: the logo as far from the top as the pill, "Música y Contenido
  // con IA" under it (#578). #437: the weather line right under the pill, right-aligned with it, smaller and fainter than it.
  const at = await scene.evaluate(() => {
    const line = document.getElementById("weather-line")!;
    const before = { hidden: line.hidden, text: line.textContent };
    line.textContent = (window as any).FM.weatherModel.lineText({ temperature: -10, description: "parcialmente nublado" });
    line.hidden = false;
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const r = (s: string) => {
      const b = document.querySelector(s)!.getBoundingClientRect();
      return { x: (b.left - stage.left) / scale, y: (b.top - stage.top) / scale, right: (b.right - stage.left) / scale, bottom: (b.bottom - stage.top) / scale };
    };
    const top = document.querySelector(".top")!.getBoundingClientRect();
    const shown = { line: r("#weather-line"), lineSize: parseFloat(getComputedStyle(line).fontSize), lineOpacity: parseFloat(getComputedStyle(line).opacity) };
    line.hidden = true;
    const gone = { height: line.getBoundingClientRect().height, top: top.height, after: document.querySelector(".top")!.getBoundingClientRect().height };
    line.hidden = before.hidden;
    line.textContent = before.text;
    return { live: r(".live"), logo: r(".logo"), aiNote: r(".ai-note"), pillTop: (top.top - stage.top) / scale, liveSize: parseFloat(getComputedStyle(document.querySelector(".live")!).fontSize), ...shown, gone };
  });
  expect(at.live.y, "the pill's top").toBeLessThanOrEqual(20);
  expect(Math.abs(at.logo.y - at.pillTop), "the logo at the pill's distance from the top").toBeLessThanOrEqual(1);
  expect(at.aiNote.y, "\"Música y Contenido con IA\" under the logo").toBeGreaterThanOrEqual(at.logo.bottom);
  expect(at.line.y, "the weather line under the pill").toBeGreaterThanOrEqual(at.live.bottom);
  expect(at.line.y - at.live.bottom, "right under the pill").toBeLessThanOrEqual(8);
  expect(Math.abs(at.line.right - at.live.right), "right-aligned with the pill").toBeLessThanOrEqual(1);
  expect(at.line.x, "the weather line stays right of the middle").toBeGreaterThanOrEqual(640);
  expect(at.lineSize, "the weather line's text smaller than the pill's").toBeLessThan(at.liveSize);
  expect(at.lineOpacity, "the weather line fainter than the pill").toBeLessThan(1);
  expect(at.lineOpacity, "the weather line still reads (#441)").toBeGreaterThanOrEqual(0.9);
  expect(at.gone.height, "no box while there is no reading").toBe(0);
  expect(at.gone.after, "no gap under the pill while there is no reading").toBeLessThan(at.gone.top);
});

// #441: a greeting or dedication bubble reads at 22 px, at the bottom right corner.
test("a greeting bubble is 22 px at the bottom right corner (C4)", async () => {
  const at = await scene.evaluate(() => {
    const bubble = document.createElement("div");
    bubble.className = "bubble in";
    bubble.textContent = "Hola Estelita";
    document.getElementById("greetings")!.appendChild(bubble);
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const b = bubble.getBoundingClientRect();
    const out = { size: parseFloat(getComputedStyle(bubble).fontSize), x: (b.left - stage.left) / scale, bottom: (b.bottom - stage.top) / scale };
    bubble.remove();
    return out;
  });
  expect(at.size, "the bubble's text size").toBe(22);
  expect(at.x, "the bubble right of the middle").toBeGreaterThanOrEqual(640);
  expect(at.bottom, "the bubble in the bottom half").toBeGreaterThan(360);
});

// #441: a viewer's visit walks in under an 18 px name tag (life.js nameTag), painted on the live canvas inside the frame.
test("a visitor's name tag is painted at 18 px inside the frame (C2)", async () => {
  await scene.evaluate(() => {
    const w = window as any;
    w.__tags = [];
    const proto = CanvasRenderingContext2D.prototype;
    const fill = proto.fillText;
    proto.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, ...rest: any[]) {
      if (text === "Zoe") w.__tags.push({ font: this.font, x, y, width: this.canvas.width, height: this.canvas.height });
      return (fill as any).call(this, text, x, y, ...rest);
    };
    if (!w.FM.life.interaction({ kind: "greet", name: "Zoe" })) throw new Error("the visit did not start");
  });
  await expect.poll(() => scene.evaluate(() => (window as any).__tags.length), { timeout: 20_000 }).toBeGreaterThan(0);
  const tag = await scene.evaluate(() => (window as any).__tags[0]);
  expect(Number(/(\d+(?:\.\d+)?)px/.exec(tag.font)?.[1]), "the tag's font size").toBe(18);
  expect(tag.x, "the tag inside the frame").toBeGreaterThanOrEqual(0);
  expect(tag.x, "the tag inside the frame").toBeLessThan(tag.width);
  expect(tag.y, "the tag inside the frame").toBeGreaterThanOrEqual(0);
  expect(tag.y, "the tag inside the frame").toBeLessThan(tag.height);
});

// The longest a band message gets: two lines at the band's largest size (scene/strip-messages.js's textMax, #564).
const LONG_STRIP = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés";

test("with the bigger text, the vote and the band over it showing, no overlay elements overlap or cross the middle (C2)", async () => {
  // Given the bigger text.
  await expectFloors();
  const boxes = await scene.evaluate((longStrip) => {
    // The development-only mute button is hidden on air; show it while measuring, so the check holds whenever it shows.
    const mute = document.getElementById("mute")!;
    const muteHidden = mute.hidden;
    mute.hidden = false;
    // #437: the weather line with its longest reading, under the pill.
    const line = document.getElementById("weather-line")!;
    const lineBefore = { hidden: line.hidden, text: line.textContent };
    line.textContent = (window as any).FM.weatherModel.lineText({ temperature: -10, description: "parcialmente nublado" });
    line.hidden = false;
    // The strip with its longest text, set and measured in this one task so the ticker cannot replace it meanwhile.
    const strip = document.getElementById("strip")!;
    const stripText = document.getElementById("strip-text")!;
    const before = { className: strip.className, text: stripText.textContent, transition: strip.style.transition };
    strip.style.transition = "none";
    strip.className = "strip on tip lifted"; // the band right above the panel while it is up (#515)
    stripText.textContent = longStrip;
    const stripLines = Math.round(stripText.getBoundingClientRect().height / parseFloat(getComputedStyle(strip).lineHeight));
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const pick: Array<[string, string, "left" | "right" | null]> = [
      ["logo", ".logo", "left"],
      ["ai-note", ".ai-note", "left"],
      ["live", ".live", "right"],
      ["weather-line", "#weather-line", "right"],
      ["vote", "#vote", null], // #515: within the left two thirds, like the band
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
    line.hidden = lineBefore.hidden;
    line.textContent = lineBefore.text;
    strip.className = before.className;
    stripText.textContent = before.text;
    strip.style.transition = before.transition;
    return { out, stripLines };
  }, LONG_STRIP);
  expect(boxes.stripLines, "the band shows its longest text in two lines at most (#564)").toBeLessThanOrEqual(2);
  const names = boxes.out.map((b) => b.name);
  for (const required of ["logo", "ai-note", "live", "weather-line", "vote", "mute", "strip"]) expect(names).toContain(required);

  for (const b of boxes.out) {
    if (b.side === "left") expect(b.x + b.w, `${b.name} stays left of the middle`).toBeLessThanOrEqual(640);
    if (b.side === "right") expect(b.x, `${b.name} stays right of the middle`).toBeGreaterThanOrEqual(640);
    if (b.side === null) expect(b.x + b.w, `${b.name} stays within the left two thirds`).toBeLessThanOrEqual(853);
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

// #515 C5, #564: the band's text is 28 px by default and a long one takes two lines at most; the vote panel takes the
// bottom slot, its top never above the old two-line strip's (y 599), and the band lifts right above it while it is up.
// Nothing of either is in rows 240 to 480.
test("the band is one thin line, the panel sits under it, and neither is in rows 240 to 480 (#515 C5)", async () => {
  const at = await scene.evaluate((longStrip) => {
    const strip = document.getElementById("strip")!;
    const stripText = document.getElementById("strip-text")!;
    const vote = document.getElementById("vote")!;
    const before = { strip: strip.className, text: stripText.textContent, vote: vote.className };
    strip.style.transition = vote.style.transition = "none";
    stripText.textContent = longStrip;
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const r = (node: Element) => {
      const b = node.getBoundingClientRect();
      return { top: (b.top - stage.top) / scale, bottom: (b.bottom - stage.top) / scale, right: (b.right - stage.left) / scale, h: b.height / scale };
    };
    strip.className = "strip on tip";
    vote.className = "vote";
    const low = r(strip);
    strip.className = "strip on tip lifted";
    vote.className = "vote on";
    const lifted = r(strip);
    const panel = r(vote);
    const size = parseFloat(getComputedStyle(stripText).fontSize);
    const lines = Math.round(stripText.getBoundingClientRect().height / parseFloat(getComputedStyle(strip).lineHeight));
    strip.className = before.strip;
    vote.className = before.vote;
    stripText.textContent = before.text;
    strip.style.transition = vote.style.transition = "";
    return { low, lifted, panel, size, lines };
  }, LONG_STRIP);
  expect(at.size, "the band's text, its default step (#564)").toBe(28);
  expect(at.lines, "the band's longest text in two lines at most").toBeLessThanOrEqual(2);
  expect(at.low.h, "two lines of 1.25em and their padding").toBeLessThanOrEqual(at.lines * 1.25 * 28 + 0.3 * 28 + 1);
  expect(at.panel.top, "the panel never higher than the old strip's top").toBeGreaterThanOrEqual(599);
  expect(at.panel.bottom, "the panel on screen").toBeLessThanOrEqual(720);
  expect(Math.abs(at.low.bottom - at.panel.bottom), "the band at the very bottom while the panel is hidden").toBeLessThanOrEqual(1);
  expect(at.lifted.bottom, "the lifted band clears the panel").toBeLessThanOrEqual(at.panel.top);
  for (const [name, box] of Object.entries({ band: at.low, "lifted band": at.lifted, panel: at.panel })) {
    expect(box.top, `${name} below row 480`).toBeGreaterThanOrEqual(480);
    expect(box.right, `${name} within the left two thirds`).toBeLessThanOrEqual(853);
  }
});

test("'Música y Contenido con IA' shows at 0.85 opacity or more (C3)", async () => {
  const opacity = await scene.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".ai-note")!).opacity));
  expect(opacity, '"Música y Contenido con IA" opacity').toBeGreaterThanOrEqual(0.85);
  await expect(scene.locator(".ai-note")).toHaveText("Música y Contenido con IA");
});

// #578 C1: the logo reads "Dilo" with the "RADIO" badge, the line under it, and nothing else on the overlay overlaps them.
test("the logo reads Dilo with the RADIO badge, the line under it, and nothing overlaps them (#578 C1)", async () => {
  await expect(scene.locator(".logo")).toHaveText("Dilo Radio");
  const at = await scene.evaluate(() => {
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const scale = stage.width / 1280;
    const box = (node: Element) => {
      const b = node.getBoundingClientRect();
      return { x: (b.left - stage.left) / scale, y: (b.top - stage.top) / scale, w: b.width / scale, h: b.height / scale };
    };
    const badge = document.querySelector(".logo span") as HTMLElement;
    // The mute button shows only off air; it is measured shown, like the weather line with its longest reading.
    const mute = document.getElementById("mute")!;
    const line = document.getElementById("weather-line")!;
    const before = { mute: mute.hidden, line: line.hidden, text: line.textContent };
    mute.hidden = false;
    line.textContent = (window as any).FM.weatherModel.lineText({ temperature: -10, description: "parcialmente nublado" });
    line.hidden = false;
    const others = ["#live", "#weather-line", "#mute", "#strip", "#vote"]
      .map((s) => document.querySelector(s))
      .filter((n): n is Element => !!n && (n as HTMLElement).offsetParent !== null)
      .map((n) => ({ name: n.id, ...box(n) }));
    mute.hidden = before.mute;
    line.hidden = before.line;
    line.textContent = before.text;
    return { badge: badge.innerText, title: document.title, logo: box(document.querySelector(".logo")!), note: box(document.querySelector(".ai-note")!), others };
  });
  expect(at.badge, "the badge shows RADIO").toBe("RADIO");
  expect(at.title).toBe("Dilo Radio");
  expect(at.note.y, "the line under the logo").toBeGreaterThanOrEqual(at.logo.y + at.logo.h);
  const overlaps = (a: any, b: any) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const o of at.others) {
    expect(overlaps(at.logo, o), `${o.name} overlaps the logo`).toBe(false);
    expect(overlaps(at.note, o), `${o.name} overlaps "Música y Contenido con IA"`).toBe(false);
  }
});

// #430: the pill covered the moon. Every position the sun and the moon can take (every palette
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
    overlay.weather({ temperature: -10, description: "parcialmente nublado" }); // the longest the line gets, showing
    const elements: Array<[string, string, boolean]> = [
      ["logo", ".logo", false],
      ["ai-note", ".ai-note", false],
      ["live", ".live", true],
      ["weather-line", "#weather-line", true],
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
            // #437: the pill and the weather line fade together.
            if (mayDodge && document.querySelector(".live")!.classList.contains("dodge") !== document.getElementById("weather-line")!.classList.contains("dodge")) out.push(`the pill and the weather line part at ${a}→${b} k=${i / 20}`);
          }
        }
      }
    }
    overlay.update(now, [], []);
    overlay.weather(null);
    return out;
  });
  expect(problems).toEqual([]);
});

// #515 C8: the bottom at 1280×720 for Dilo to approve, in docs/overlay/screenshots/: the panel hidden (the vote is the
// band's line), the panel up (the band lifted over it) and a greeting bubble at the bottom right. The scene's own page
// with its frame loop paused, so the overlay holds what each shot sets. `FM_WRITE_SCREENSHOTS=1` writes them again;
// every run checks the committed ones are 1280×720 PNGs and renders the three states, attached to the report.
const SHOTS = path.join(__dirname, "..", "docs", "overlay", "screenshots");
const SHOT_NAMES = ["bottom-panel-hidden.png", "bottom-panel-up.png", "bottom-greeting.png"];

test("the bottom's three states are shot at 1280×720 for the maintainer: panel hidden, panel up and a greeting (#515 C8)", async ({ browser }, testInfo) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.goto(stack.sceneUrl);
    await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
    await page.waitForTimeout(1500); // a few frames of the beach
    await page.evaluate(() => {
      (window as any).requestAnimationFrame = () => 0; // the frame loop stops: the overlay keeps what is set below
      // No transition, so each shot is where its state ends (inline: the scene's CSP allows no style element).
      for (const id of ["strip", "vote", "greetings"]) document.getElementById(id)!.style.transition = "none";
    });
    const set = (state: "hidden" | "up" | "greeting") =>
      page.evaluate((state) => {
        const FM = (window as any).FM;
        const now = Date.now();
        const options = [
          { n: 1, value: "cumbia", label: "Cumbia", votes: 4 },
          { n: 2, value: "rock", label: "Rock", votes: 2 },
          { n: 3, value: "pop", label: "Pop", votes: 1 },
        ];
        const vote = FM.messages.validate({
          type: "vote", endsAt: now + 9 * 60_000, closesAt: now + 4 * 60_000 + 12_000, options, result: null, decidedAt: null,
          fields: [{ field: "music.genre", onAir: { value: "lofi", label: "lofi" }, values: [] }],
        });
        const node = document.getElementById("vote")!;
        const panel = FM.vote.create(document, node);
        panel.playing(FM.stripMessages.playingLabel({ genre: "lofi", vibe: "night" }));
        panel.render(vote, now);
        panel.show(state === "up");
        const strip = document.getElementById("strip")!;
        const text = document.getElementById("strip-text")!;
        strip.className = state === "up" ? "strip on playing lifted" : "strip on vote-line";
        text.textContent = state === "up" ? FM.stripMessages.playingText({ genre: "lofi", vibe: "night" }) : FM.stripMessages.voteText(vote, now);
        const greetings = document.getElementById("greetings")!;
        greetings.replaceChildren();
        if (state === "greeting") {
          const bubble = document.createElement("div");
          bubble.className = "bubble in";
          bubble.style.transition = "none";
          const who = document.createElement("span");
          who.className = "who";
          who.textContent = "Marina";
          who.style.color = "#ffd28a";
          bubble.append(who, document.createTextNode("¡Hola Estelita, desde Mar de Ajó!"));
          greetings.append(bubble);
        }
        const stage = document.getElementById("stage")!.getBoundingClientRect();
        const r = (el: Element) => {
          const b = el.getBoundingClientRect();
          return { top: b.top - stage.top, bottom: b.bottom - stage.top, left: b.left - stage.left, right: b.right - stage.left };
        };
        const bubbleNode = greetings.querySelector(".bubble");
        return { band: r(strip), panel: r(node), panelOn: node.classList.contains("on"), bubble: bubbleNode ? r(bubbleNode) : null };
      }, state);

    const shots: Record<string, Buffer> = {};
    const hidden = await set("hidden");
    expect(hidden.panelOn, "the panel hidden").toBe(false);
    expect(hidden.band.bottom, "the band at the very bottom").toBeGreaterThan(690);
    shots["bottom-panel-hidden.png"] = await page.screenshot();
    const up = await set("up");
    expect(up.panelOn, "the panel up").toBe(true);
    expect(up.band.bottom, "the band right above the panel").toBeLessThanOrEqual(up.panel.top);
    expect(up.panel.top, "the panel never above the old strip's top").toBeGreaterThanOrEqual(599);
    shots["bottom-panel-up.png"] = await page.screenshot();
    const greeting = await set("greeting");
    expect(greeting.bubble, "the bubble shows").not.toBeNull();
    expect(greeting.bubble!.left, "at the bottom right, clear of the band").toBeGreaterThan(greeting.band.right);
    expect(greeting.bubble!.top, "below the middle band").toBeGreaterThanOrEqual(480);
    shots["bottom-greeting.png"] = await page.screenshot();

    for (const name of SHOT_NAMES) {
      await testInfo.attach(name, { body: shots[name], contentType: "image/png" });
      if (process.env.FM_WRITE_SCREENSHOTS === "1") {
        fs.mkdirSync(SHOTS, { recursive: true });
        fs.writeFileSync(path.join(SHOTS, name), shots[name]);
      }
      // The committed shot: a PNG of 1280×720 (its IHDR's width and height).
      const file = path.join(SHOTS, name);
      expect(fs.existsSync(file), `${name} is in docs/overlay/screenshots`).toBe(true);
      const png = fs.readFileSync(file);
      expect(png.subarray(1, 4).toString(), `${name} is a PNG`).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], `${name} is 1280×720`).toEqual([1280, 720]);
    }
  } finally {
    await page.close();
  }
});
