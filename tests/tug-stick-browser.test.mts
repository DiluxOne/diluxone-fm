// #589 C4: the tug's stick drawn in a real browser. The scene's own modules (the beach, Estelita, her friend, the
// ball and the beach's life) run in Chromium on a real 1280×720 canvas, with a seeded random and a fixed frame
// clock, a dog friend pinned to "tug". During the pull, in the same task that drew the frame, the stick the scene
// drew last is read from `FM.life.friend.stick` and the canvas's pixel at its middle: each end sits at a mouth,
// the ends are the stick's 0.7 m apart at the dogs' depth, and the pixel is the stick's brown, not the sand.
// The same check in the full stack, from the Laboratorio's "Tironeo", is e2e/lab-estelita.spec.ts's C4.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "@playwright/test";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCENE = path.join(ROOT, "scene");
// In the order scene/index.html loads them.
const FILES = ["weather-model.js", "space.js", "body-space.js", "beach.js", "pier.js", "sky-weather.js", "type-scale.js", "estelita.js", "human.js", "friends.js", "ball.js", "beach-turn.js", "life.js"];

// Playwright's own Chromium when it is installed (`make pre-pr`, the e2e job), else the runner's Chrome or Chromium.
function browserPath(): string | undefined {
  const candidates = [chromium.executablePath(), "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return candidates.find((p) => p && fs.existsSync(p));
}

async function launch(): Promise<Browser> {
  const executablePath = browserPath();
  assert.ok(executablePath, "a Chromium to run the scene in (npx playwright install chromium)");
  // No extra flags: Playwright's own launch defaults, as in the e2e suite (the kiosk's sandbox rule is about the VM, infra/).
  return chromium.launch({ executablePath });
}

test("C4: in a real browser, during the tug's pull the stick sits between the two mouths at its fixed length, brown on the sand (#589)", { timeout: 120_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.setContent('<!doctype html><html><body style="margin:0"><canvas id="canvas" width="1280" height="720"></canvas></body></html>');
    // A seeded Math.random, as the unit runs use, so the walk in and the pull repeat exactly.
    await page.evaluate(() => {
      let s = 13 >>> 0;
      Math.random = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    });
    for (const file of FILES) await page.addScriptTag({ content: fs.readFileSync(path.join(SCENE, file), "utf8") + `\n//# sourceURL=${file}` });
    assert.deepEqual(errors, [], "the scene's modules load");

    const seen = await page.evaluate(() => {
      const FM = (window as any).FM;
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const life = FM.life.create({ random: Math.random });
      const dog = FM.estelita.create({ random: Math.random });
      FM.life.setDensity(0);
      const P = FM.beach.PALETTES.day;
      const FRAME = 1000 / 30;
      const waits: string[] = [];
      for (let i = 0; i < 30 * 120; i++) {
        const t = i * FRAME;
        if (i === 0) FM.life.trigger("friend", { friend: { temperament: "playful", plan: ["tug"] } });
        const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: P.light, period: "day", life, palette: P };
        dog.update(1 / 30, t, env);
        life.update(1 / 30, t, env, dog.info());
        FM.beach.draw(ctx, P, t, 0.5, { umbrella: false });
        life.draw(ctx, t, env, "shadows");
        dog.drawShadow(ctx);
        life.draw(ctx, t, env, "back", dog.position[1]);
        dog.draw(ctx, t, env);
        life.draw(ctx, t, env, "front", dog.position[1]);
        const f = FM.life.friend;
        const st = f && f.routine === "tug" ? f.stick : null;
        if (st && st.mode === "pull" && st.held === "between") {
          const mid = [Math.round((st.a[0] + st.b[0]) / 2), Math.round((st.a[1] + st.b[1]) / 2)];
          const px = Array.from(ctx.getImageData(mid[0], mid[1], 1, 1).data);
          return { ...st, mid, px, t };
        }
        if (i % 30 === 0) waits.push(f ? `${f.phase}:${f.routine || ""}:${st ? st.mode : ""}` : "none");
      }
      return { waiting: waits.slice(-8) };
    });
    assert.deepEqual(errors, [], "the frames draw");
    assert.ok(!("waiting" in seen), `the tug reached its pull (${JSON.stringify((seen as any).waiting)})`);
    const s = seen as any;
    const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const length = dist(s.a, s.b);
    assert.ok(Math.abs(length - 0.7 * s.ppm) <= 0.05 * 0.7 * s.ppm, `the stick is ${(length / s.ppm).toFixed(2)} m long, not 0.7 m`);
    assert.ok(dist(s.a, s.mouths.her) <= s.thick, `one end at her mouth (${s.a} vs ${s.mouths.her})`);
    assert.ok(dist(s.b, s.mouths.friend) <= s.thick, `the other at the friend's mouth (${s.b} vs ${s.mouths.friend})`);
    const brown = [1, 3, 5].map((i) => parseInt(s.color.slice(i, i + 2), 16));
    const off = Math.max(...brown.map((v: number, i: number) => Math.abs(v - s.px[i])));
    assert.ok(off <= 24, `the stick's middle is rgb(${s.px.slice(0, 3)}), its colour ${s.color}`);
  } finally {
    await browser.close();
  }
});
