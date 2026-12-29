// The closed vote (#486): with a library that plays three genres, the block's vote offers them numbered 1 to 3, the
// chat answers with the number or the name, and the scene shows the options with their live counts (labels and
// counts only) in the vote panel and in the strip's "Votación:" line, in a real Chromium at 1280×720.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";

const stripMessages = require("../scene/strip-messages.js");

// `frames` silent MPEG-1 Layer III frames (128 kbps, 44.1 kHz).
const mp3 = (frames: number) => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
};

// Six approved tracks (library.minApproved) for cumbia, rock and pop in every vibe: three eligible genres.
function seedThreeGenres(dataDir: string) {
  const dir = path.join(dataDir, "library");
  const tracks = ["cumbia", "rock", "pop"].flatMap((genre) =>
    ["tranqui", "arriba", "de noche"].flatMap((vibe) =>
      Array.from({ length: 6 }, (_, i) => {
        const id = `${genre}-${vibe.replace(" ", "-")}-0${i + 1}`;
        return {
          id, genre, vibe, file: `${genre}-${vibe.replace(" ", "-")}/${id}.mp3`, durationSeconds: 26.122, bpm: 100, key: null, loudnessLufs: -16, gainDb: 0,
          sha256: Buffer.from(id).toString("hex").padEnd(64, "0").slice(0, 64), status: "approved", rating: null, importedAt: "2026-12-16T12:00:00.000Z",
          provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: `instrumental ${genre}` },
        };
      }),
    ),
  );
  for (const t of tracks) {
    fs.mkdirSync(path.join(dir, path.dirname(t.file)), { recursive: true });
    fs.writeFileSync(path.join(dir, t.file), mp3(20));
  }
  fs.writeFileSync(path.join(dir, "library.json"), JSON.stringify({ version: 1, tracks }, null, 2));
}

// The options as the panel paints them (#515): "1 Cumbia 4 votos" for "[1] Cumbia 4 votos", the badge, the genre and the
// count apart, one string per option.
const optionTexts = (page: Page, root = "#vote") =>
  page.evaluate((root) => [...document.querySelectorAll(`${root} .vote-option`)].map((o) => [...o.children].map((c) => c.textContent).join(" ")), root);

// #636: the band shows a shorter form of the vote line, or another line, while the full one would cover Estelita, and
// the drawn dog rests near the band in these scenes; these tests read the vote's own text, so her box is kept out of
// the band's way here (e2e/band-fit.spec.ts covers the band beside her).
const clearOfEstelita = (page: Page) =>
  page.addInitScript(() => addEventListener("DOMContentLoaded", () => ((window as any).FM.frameMath.guards = () => [])));

// The strip with only the vote line on, every 10 s, so the test reads it without waiting for the whole rotation.
const VOTE_ONLY = { items: stripMessages.defaults().map((m: any) => (m.id === "vote" ? { ...m, everySec: 10, showSec: 60 } : { ...m, enabled: false })) };

test.describe("the closed vote on air", () => {
  test.describe.configure({ mode: "serial" });
  let stack: Stack;
  let scene: Page;

  test.beforeAll(async ({ browser }) => {
    stack = await startStack("development", { screenMessages: VOTE_ONLY }, seedThreeGenres);
    scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await clearOfEstelita(scene);
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-connected", "true");
    // With no vote the schedule plays the library (#561), and these tracks are silent frames: muted, the page's watchdog
    // (scene/director.js) never climbs to its reload mid-test. The mute is held, so the pages opened later get it too.
    await stack.post("/api/dev", { command: "mute", muted: true });
    await expect.poll(() => scene.evaluate(() => Boolean((window as any).Tone?.getDestination().mute)), { timeout: 20_000 }).toBe(true);
  });

  test.afterAll(async () => {
    await scene?.close();
    await stack?.stop();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
  });

  // #515: the panel only shows at its moments; on a scene with a fake clock, two quiet minutes after the vote opened
  // on it the panel is hidden and the vote is only the band's line.
  test("two quiet minutes into the vote the panel is hidden and the vote is the band's line (#515 C1)", async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await clearOfEstelita(page);
    try {
      await page.clock.install();
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      // The vote opens on this scene: the panel is up for its moment.
      await expect(page.locator("#vote")).toHaveClass(/\bon\b/, { timeout: 15_000 });
      await page.clock.fastForward("02:00");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
      await expect(page.locator("#strip-text")).toHaveText(/^Votación: /, { timeout: 30_000 });
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
    } finally {
      await page.close();
    }
  });

  test("the vote panel and the strip show the numbered options with their live counts and no author (C3)", async () => {
    // From the moment the vote opens, before anyone votes: the three options at 0.
    await expect.poll(() => optionTexts(scene), { timeout: 15_000 }).toEqual(["1 Cumbia 0 votos", "2 Rock 0 votos", "3 Pop 0 votos"]);
    await stack.chat([
      { author: "@vota_dos", text: "2" },
      { author: "@vota_rock", text: "rock" },
      { author: "@vota_tres", text: "#3" },
      { author: "@vota_reggae", text: "reggae" },
    ]);
    await expect.poll(() => optionTexts(scene)).toEqual(["1 Cumbia 0 votos", "2 Rock 2 votos", "3 Pop 1 voto"]);
    // The band leaves the vote line out while the panel is up (#515): the moment after a vote (20 s) ends first, and a
    // new track's line may still come before the vote's turn.
    await expect(scene.locator("#vote")).not.toHaveClass(/\bon\b/, { timeout: 45_000 });
    await expect(scene.locator("#strip-text")).toHaveText(/^Votación: \[1\] Cumbia 0 votos · \[2\] Rock 2 votos · \[3\] Pop 1 voto · cierra en \d+:\d\d$/, { timeout: 30_000 });
    // Labels and counts only: no handle, no message, and reggae (not an option) nowhere.
    // The music on air ("ahora: …", "Suena: …") may be reggae itself (#515): it is what plays, not a vote, so it is left out.
    for (const text of [await scene.locator("#vote").innerText(), await scene.locator("#strip").innerText()]) {
      expect(text.replace(/(ahora|Suena): [^\n·]*/g, "")).not.toMatch(/vota_|@|reggae/i);
    }
  });

  test("while the panel is up the band carries no vote line, and the panel's one countdown is the controller's close (#515 C3)", async () => {
    await stack.chat([{ author: "@cuenta_c3", text: "3" }]);
    await expect(scene.locator("#vote")).toHaveClass(/\bon\b/);
    const closesAt = (await stack.config()).block.closesAt as number;
    for (let i = 0; i < 5; i++) {
      const seen = await scene.evaluate(() => ({
        now: Date.now(),
        panel: document.getElementById("vote")!.classList.contains("on"),
        head: document.querySelector("#vote .vote-head")?.textContent ?? null,
        band: document.getElementById("strip")!.classList.contains("on") ? document.getElementById("strip-text")!.textContent! : "",
      }));
      if (!seen.panel) break;
      // A read once found the panel on with no head yet (a flake in pre-pr); look again rather than read null.
      if (seen.head === null) {
        await scene.waitForTimeout(200);
        continue;
      }
      expect(seen.band).not.toMatch(/Votación|\d+:\d\d/);
      const m = seen.head.match(/cierra en (\d+):(\d\d)/);
      expect(m, seen.head).not.toBeNull();
      expect(seen.head.match(/\d+:\d\d/g)).toHaveLength(1);
      expect(Math.abs(Number(m![1]) * 60 + Number(m![2]) - (closesAt - seen.now) / 1000)).toBeLessThanOrEqual(1);
      await scene.waitForTimeout(1000);
    }
  });

  test("a vote that moves the count brings the panel up for its moment, and it hides after (#515 C2)", async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await clearOfEstelita(page);
    try {
      await page.clock.install();
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      await expect(page.locator("#vote .vote-options")).toHaveCount(1, { timeout: 15_000 });
      await page.clock.fastForward("01:00");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
      await stack.chat([{ author: "@mueve_uno", text: "1" }]);
      await expect(page.locator("#vote")).toHaveClass(/\bon\b/);
      await page.clock.fastForward("00:25");
      await expect(page.locator("#vote")).not.toHaveClass(/\bon\b/);
    } finally {
      await page.close();
    }
  });

  // #515 C6: the options read as options (a number badge, the genre and the count apart) with how to vote while the
  // vote is open; after the close the panel keeps the final counts and names the winner, never the next vote's zeros.
  test("the panel's options are badges with their counts apart and how to vote, and after the close it says the winner with the final counts (#515 C6)", async () => {
    await expect(scene.locator("#vote .vote-option")).toHaveCount(3, { timeout: 15_000 });
    await expect(scene.locator("#vote .vote-badge")).toHaveText(["1", "2", "3"]);
    await expect(scene.locator("#vote .vote-count").first()).toHaveText(/^\d+ votos?$/);
    await expect(scene.locator("#vote .vote-hint")).toHaveText("Votá en el chat: el número o el nombre");
    // #562 C5: the invitation says the number or the name works, on one line inside the panel at 1280×720.
    const line = await scene.evaluate(() => {
      const hint = document.querySelector("#vote .vote-hint")!;
      const panel = document.querySelector("#vote")!.getBoundingClientRect();
      const box = hint.getBoundingClientRect();
      return { height: box.height, lineHeight: parseFloat(getComputedStyle(hint).lineHeight), left: box.left, right: box.right, panelLeft: panel.left, panelRight: panel.right, scrollWidth: (hint as HTMLElement).scrollWidth, clientWidth: (hint as HTMLElement).clientWidth };
    });
    expect(line.height).toBe(line.lineHeight);
    expect(line.left).toBeGreaterThanOrEqual(line.panelLeft);
    expect(line.right).toBeLessThanOrEqual(line.panelRight);
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    await test.info().attach("vote-panel-hint.png", { body: await scene.screenshot(), contentType: "image/png" });
    // A vibe and a speed vote with the options: their rows come after the hint, so the panel's height cap (97 px)
    // takes a row, never how to vote, which sits right under the options (the panel's 4 px gap).
    await stack.chat([
      { author: "@onda_c6", text: "tranqui" },
      { author: "@ritmo_c6", text: "más rápido" },
    ]);
    await expect(scene.locator("#vote .vote-row")).toHaveCount(2, { timeout: 15_000 });
    const fit = await scene.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const [panel, options, hint] = [box("#vote"), box("#vote .vote-options"), box("#vote .vote-hint")];
      return { panelTop: panel.top, panelBottom: panel.bottom, panelHeight: panel.height, optionsBottom: options.bottom, hintTop: hint.top, hintBottom: hint.bottom, hintHeight: hint.height };
    });
    expect(fit.panelHeight).toBeLessThanOrEqual(97);
    expect(fit.hintHeight).toBeGreaterThanOrEqual(22);
    expect(Math.abs(fit.hintTop - fit.optionsBottom - 4)).toBeLessThanOrEqual(1);
    expect(fit.hintTop).toBeGreaterThanOrEqual(fit.panelTop);
    expect(fit.hintBottom).toBeLessThanOrEqual(fit.panelBottom);
    // The badge stands apart from the genre and the count: its own box, left of the genre's.
    const apart = await scene.evaluate(() => {
      const o = document.querySelector("#vote .vote-option")!;
      const [badge, label, count] = [...o.children].map((c) => c.getBoundingClientRect());
      return { badgeRight: badge.right, labelLeft: label.left, labelRight: label.right, countLeft: count.left, badgeBg: getComputedStyle(o.children[0]).backgroundColor };
    });
    expect(apart.labelLeft).toBeGreaterThan(apart.badgeRight);
    expect(apart.countLeft).toBeGreaterThan(apart.labelRight);
    expect(apart.badgeBg).not.toBe("rgba(0, 0, 0, 0)");
    // The close, as the controller sends it (controller/round.ts closeBlock): the next vote's options at 0 and the
    // closed one's result, painted by the scene's own modules in a panel of its own.
    const closed = await scene.evaluate(() => {
      const FM = (window as any).FM;
      const now = Date.now();
      const m = FM.messages.validate({
        type: "vote",
        endsAt: now + 4 * 60_000,
        closesAt: now - 1000,
        fields: [{ field: "music.genre", onAir: { value: "lofi", label: "lofi" }, values: [] }],
        options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "jazz", label: "Jazz", votes: 0 }, { n: 3, value: "rock", label: "Rock", votes: 0 }],
        result: {
          value: "pop", label: "Pop", n: 3,
          options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "rock", label: "Rock", votes: 2 }, { n: 3, value: "pop", label: "Pop", votes: 3 }],
          fields: [],
        },
        decidedAt: now - 1000,
      });
      const node = document.createElement("div");
      node.id = "vote-closed";
      node.className = "vote";
      node.style.bottom = "140px";
      document.getElementById("overlay")!.append(node);
      const panel = FM.vote.create(document, node);
      panel.render(m, now);
      panel.show(true);
      return { band: FM.stripMessages.voteText(m, now) };
    });
    await expect(scene.locator("#vote-closed .vote-when")).toHaveText(/^Ganó: Pop · empieza en [34]:\d\d$/);
    await expect.poll(() => optionTexts(scene, "#vote-closed")).toEqual(["1 Cumbia 0 votos", "2 Rock 2 votos", "3 Pop 3 votos"]);
    await expect(scene.locator("#vote-closed .vote-option.win .vote-label")).toHaveText("Pop");
    await expect(scene.locator("#vote-closed .vote-hint")).toHaveCount(0);
    await expect(scene.locator("#vote-closed")).toBeVisible();
    expect(closed.band).toMatch(/^Votación cerrada: \[1\] Cumbia 0 · \[2\] Rock 2 · \[3\] Pop 3 · cambia en [34]:\d\d · sigue Pop$/);
    await scene.evaluate(() => document.getElementById("vote-closed")!.remove());
  });

  // #564 C3: with the panel up the band (28 px, in two lines for a long line) sits right above it, never over it and
  // never into rows 240 to 480, and each one fades while it would cover Estelita. The scene's own page with its frame
  // loop paused and an overlay of its own, so what is read is what that overlay set, in one step.
  test("the band lifted over the panel does not overlap it, and both fade over Estelita (#564 C3)", async ({ browser }, testInfo) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await clearOfEstelita(page);
    try {
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      await page.evaluate(() => {
        (window as any).requestAnimationFrame = () => 0;
        for (const id of ["strip", "vote"]) document.getElementById(id)!.style.transition = "none";
      });
      const read = (text: string) =>
        page.evaluate((text) => {
          const FM = (window as any).FM;
          const now = Date.now();
          const overlay = FM.overlay.create(document);
          overlay.messages(FM.stripMessages.defaults().map((m: any) => (["visits", "playing"].includes(m.id) ? m : { ...m, enabled: false })), now);
          overlay.playing({ genre: "reggae", vibe: "upbeat" });
          const options = [1, 2, 3].map((n) => ({ n, value: ["cumbia", "rock", "pop"][n - 1], label: ["Cumbia", "Rock", "Pop"][n - 1], votes: n }));
          overlay.vote(FM.messages.validate({ type: "vote", endsAt: now + 30 * 60_000, closesAt: now + 25 * 60_000, fields: [], options, result: null, decidedAt: null }), now);
          if (text) overlay.visit(text);
          const stage = document.getElementById("stage")!.getBoundingClientRect();
          const r = (id: string) => {
            const b = document.getElementById(id)!.getBoundingClientRect();
            return { x: b.left - stage.left, y: b.top - stage.top, w: b.width, h: b.height, top: b.top - stage.top, bottom: b.bottom - stage.top };
          };
          const cls = (id: string) => document.getElementById(id)!.className;
          overlay.update(now + 50, []);
          const band = r("strip");
          const panel = r("vote");
          const clear = { band: cls("strip"), panel: cls("vote"), font: parseFloat(getComputedStyle(document.getElementById("strip-text")!).fontSize) };
          // Estelita right under the band, then right under the panel.
          overlay.update(now + 100, [{ x: band.x + 40, y: band.y + 4, w: 120, h: 40 }]);
          const overBand = cls("strip");
          overlay.update(now + 150, [{ x: panel.x + 40, y: panel.y + 4, w: 120, h: 40 }]);
          const overPanel = cls("vote");
          return { band, panel, clear, overBand, overPanel };
        }, text);
      for (const text of ["", "Estelita saluda a Maximiliano Ezequiel, Florencia Guadalupe, Juan Bautista Gómez y 999 más"]) {
        const seen = await read(text);
        expect(seen.clear.panel, "the panel is up").toMatch(/\bon\b/);
        expect(seen.clear.band, "the band shows, lifted").toMatch(/\bon\b.*\blifted\b|\blifted\b.*\bon\b/);
        expect(seen.clear.font, "the band's default size").toBe(28);
        expect(seen.band.bottom, "the band right above the panel, not over it").toBeLessThanOrEqual(seen.panel.top);
        expect(seen.panel.top, "the panel keeps its place").toBeGreaterThanOrEqual(599);
        expect(seen.band.top, "the band below the middle third").toBeGreaterThanOrEqual(480);
        expect(seen.clear.band).not.toMatch(/dodge/);
        expect(seen.clear.panel).not.toMatch(/dodge/);
        expect(seen.overBand, "the band fades over Estelita").toMatch(/\bdodge\b/);
        expect(seen.overPanel, "the panel fades over Estelita").toMatch(/\bdodge\b/);
      }
      await testInfo.attach("band-over-panel.png", { body: await page.screenshot(), contentType: "image/png" });
    } finally {
      await page.close();
    }
  });

  // #564 C3: the guard the maintainer asked for, forced in a real browser. Today's sizes never reach row 480, so the band
  // is made taller than any setting (44 px, more than one line) and its lift is left to move: the guard reads where the
  // band settles over the panel, not where its `bottom` transition is, and holds it to one line until the panel leaves.
  // One synchronous step, so the scene's own overlay does not touch the band meanwhile.
  test("a lifted band whose two lines would reach row 480 keeps to one line while its lift still moves (#564 C3)", async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await clearOfEstelita(page);
    try {
      await page.goto(stack.sceneUrl);
      await expect(page.locator("#stage")).toHaveAttribute("data-connected", "true");
      const seen = await page.evaluate(() => {
        (window as any).requestAnimationFrame = () => 0;
        const FM = (window as any).FM;
        const now = Date.now();
        const strip = document.getElementById("strip")!;
        const stage = document.getElementById("stage")!.getBoundingClientRect();
        const top = () => strip.getBoundingClientRect().top - stage.top;
        const overlay = FM.overlay.create(document);
        overlay.messages(FM.stripMessages.defaults().map((m: any) => (["visits", "playing"].includes(m.id) ? m : { ...m, enabled: false })), now);
        overlay.playing({ genre: "reggae", vibe: "upbeat" });
        overlay.visit("Estelita saluda a Maximiliano Ezequiel, Florencia Guadalupe, Juan Bautista Gómez y 999 más");
        // At the bottom, at once, with the long line at 44 px.
        strip.style.transition = "none";
        strip.style.fontSize = "44px";
        overlay.update(now + 20, []);
        const bottom = { cls: strip.className, top: top(), settled: 720 - FM.overlay.LIFTED_BOTTOM - strip.offsetHeight };
        // Only the lift moves from here.
        strip.style.transition = "bottom 0.6s ease";
        const options = [1, 2, 3].map((n) => ({ n, value: ["cumbia", "rock", "pop"][n - 1], label: ["Cumbia", "Rock", "Pop"][n - 1], votes: n }));
        overlay.vote(FM.messages.validate({ type: "vote", endsAt: now + 30 * 60_000, closesAt: now + 25 * 60_000, fields: [], options, result: null, decidedAt: null }), now);
        overlay.update(now + 50, []);
        return { bottom, cls: strip.className, moving: top() };
      });
      expect(seen.bottom.cls, "the long line shows at the bottom").toMatch(/\bon\b/);
      expect(seen.bottom.cls).not.toMatch(/\blifted\b/);
      expect(seen.bottom.settled, "lifted, its lines at 44 px would reach row 480").toBeLessThan(480);
      expect(seen.cls, "the band is lifted over the panel").toMatch(/\blifted\b/);
      expect(seen.moving, "its lift is still moving: it reads below row 480").toBeGreaterThanOrEqual(480);
      expect(seen.cls, "so it keeps to one line").toMatch(/\bone-line\b/);
      expect(seen.cls, "and the long line, which does not fit one, waits whole").not.toMatch(/\bon\b/);
    } finally {
      await page.close();
    }
  });

  // #587 C4: a closed vote nobody voted says what stays, with the one countdown, in the panel and the band; nothing on
  // air says nobody voted.
  test("a close nobody voted says Seguimos con Pop with the countdown in the panel and the band, never nadie votó (#587 C4)", async () => {
    const quiet = await scene.evaluate(() => {
      const FM = (window as any).FM;
      const now = Date.now();
      const m = FM.messages.validate({
        type: "vote",
        endsAt: now + 4 * 60_000,
        closesAt: now - 1000,
        fields: [{ field: "music.genre", onAir: { value: "pop", label: "Pop" }, values: [] }],
        options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "jazz", label: "Jazz", votes: 0 }, { n: 3, value: "rock", label: "Rock", votes: 0 }],
        result: {
          value: "pop", label: "Pop", n: null,
          options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "rock", label: "Rock", votes: 0 }, { n: 3, value: "reggae", label: "Reggae", votes: 0 }],
          fields: [],
        },
        decidedAt: now - 1000,
      });
      const node = document.createElement("div");
      node.id = "vote-quiet";
      node.className = "vote";
      node.style.bottom = "140px";
      document.getElementById("overlay")!.append(node);
      const panel = FM.vote.create(document, node);
      panel.render(m, now);
      panel.show(true);
      return { band: FM.stripMessages.voteText(m, now) };
    });
    await expect(scene.locator("#vote-quiet .vote-when")).toHaveText(/^Seguimos con Pop · cambia en [34]:\d\d$/);
    await expect(scene.locator("#vote-quiet")).toBeVisible();
    expect(quiet.band).toMatch(/^Seguimos con Pop · cambia en [34]:\d\d$/);
    expect(await scene.locator("body").innerText()).not.toMatch(/nadie vot/i);
    await scene.evaluate(() => document.getElementById("vote-quiet")!.remove());
  });

  // #605 C4: a close nobody voted that hands the music to the schedule says what comes next, never "Seguimos con".
  test("a close nobody voted that changes the music says Ahora with what comes next in the panel and the band (#605 C4)", async () => {
    const changes = await scene.evaluate(() => {
      const FM = (window as any).FM;
      const now = Date.now();
      const m = FM.messages.validate({
        type: "vote",
        endsAt: now + 4 * 60_000,
        closesAt: now - 1000,
        fields: [{ field: "music.genre", onAir: { value: "cumbia", label: "Cumbia" }, values: [] }],
        options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "jazz", label: "Jazz", votes: 0 }, { n: 3, value: "rock", label: "Rock", votes: 0 }],
        result: {
          value: "pop", label: "Pop", n: null,
          options: [{ n: 1, value: "cumbia", label: "Cumbia", votes: 0 }, { n: 2, value: "rock", label: "Rock", votes: 0 }, { n: 3, value: "reggae", label: "Reggae", votes: 0 }],
          fields: [],
          kept: false,
          next: "Pop tranqui",
        },
        decidedAt: now - 1000,
      });
      const node = document.createElement("div");
      node.id = "vote-changes";
      node.className = "vote";
      node.style.bottom = "140px";
      document.getElementById("overlay")!.append(node);
      const panel = FM.vote.create(document, node);
      panel.render(m, now);
      panel.show(true);
      return { band: FM.stripMessages.voteText(m, now) };
    });
    await expect(scene.locator("#vote-changes .vote-when")).toHaveText(/^Ahora: Pop tranqui · empieza en [34]:\d\d$/);
    await expect(scene.locator("#vote-changes")).toBeVisible();
    expect(changes.band).toMatch(/^Ahora: Pop tranqui · empieza en [34]:\d\d$/);
    expect(await scene.locator("#vote-changes").innerText()).not.toMatch(/Seguimos/);
    await scene.evaluate(() => document.getElementById("vote-changes")!.remove());
  });

  test("Votación de la música in Administración switches the next vote to the open one, and back (C5)", async ({ page }) => {
    await page.goto(`${stack.controlUrl}/#/musica`);
    const select = page.locator("#vote-mode");
    await expect(select).toHaveValue("closed");
    await select.selectOption("open");
    await page.locator("#blocks-save").click();
    await expect(page.locator("#vote-note")).toContainText("cualquier género");
    await expect.poll(async () => (await stack.config()).settings.vote).toEqual({ mode: "open" });
    // The vote already open keeps its options until it closes; the next one is today's open vote.
    await expect(scene.locator("#vote .vote-options")).toHaveCount(1);
    await stack.endBlock();
    await expect(scene.locator("#vote .vote-options")).toHaveCount(0);
    // With "Temas ya creados" (#569) the open vote counts only what the library plays: reggae counts for nothing, rock does.
    await stack.chat([{ author: "@abierta", text: "reggae" }]);
    await stack.chat([{ author: "@abierta2", text: "rock" }]);
    await expect(scene.locator("#vote")).toContainText("rock");
    await expect(scene.locator("#vote")).not.toContainText("reggae");
    // Closed again: the options come back at the next opening.
    await select.selectOption("closed");
    await page.locator("#blocks-save").click();
    await expect(page.locator("#vote-note")).toContainText("3 géneros");
    await stack.endBlock();
    await expect.poll(() => optionTexts(scene)).toEqual([expect.stringMatching(/^1 \S+ 0 votos$/), expect.stringMatching(/^2 \S+ 0 votos$/), expect.stringMatching(/^3 \S+ 0 votos$/)]);
  });
});
