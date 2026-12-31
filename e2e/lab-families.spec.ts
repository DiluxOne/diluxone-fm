// Laboratorio · Playa y vida (#577): the three beach-group buttons, at any hour and date, each bring a group that does
// its thing on the scene (read from FM.life.families, never pixels) and an Actividad line. And the ball group's passes
// with the whole body: thrown and caught with the hands (#668), kicked and stopped with the foot (#669), with a
// screenshot of each for the review. And the castle and the sea with both hands (#670), with a screenshot of each move
// seen.
import type { TestInfo } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { expectActivity, openLab, openTool, sceneEval, sceneState, sceneStep } from "./helpers/lab";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

// What each group is seen doing on the scene, from FM.life.families. The scene advances at most 0.1 s a frame, so on a
// loaded host its time runs slower than the wall clock: the polls leave room for it.
const doing = (activity: string) =>
  sceneEval(page, (a: string) => {
    const st = (window as any).FM.life.families;
    const g = st && st.groups.find((x: any) => x.activity === a && !x.leaving);
    if (!g) return "none";
    if (a === "sea") return g.members.some((m: any) => m.depth > 0.1) ? "in the sea" : g.state;
    if (a === "ball") return g.ball ? "playing ball" : g.state;
    return g.state === "sand" && g.members.some((m: any) => m.child) ? "on the sand" : g.state;
  }, activity);

test("C8: each beach-group button brings its group to the scene, which does it, with its Actividad line", async () => {
  test.setTimeout(360_000);
  await openTool(page, "Playa y vida");
  // An empty beach first, so each group is the one the button asked for.
  await sceneEval(page, () => {
    (window as any).FM.life.setDensity(0);
    (window as any).FM.life.clear();
  });
  const buttons: [string, string, string, RegExp][] = [
    ["family_sea", "Una familia al mar", "in the sea", /Se meten al mar/],
    ["family_ball", "Pelota en la orilla", "playing ball", /Juegan a la pelota en la orilla/],
    ["family_sand", "Chicos en la arena", "on the sand", /Llega una familia a la playa/],
  ];
  for (const [kind, label, what, line] of buttons) {
    const button = page.locator("#kinds button", { hasText: label });
    await sceneStep(page, async () => {
      // Its busy label is checked with every life kind in e2e/lab-estelita.spec.ts.
      await button.click();
      await expectActivity(page, /Llega una familia a la playa/);
      await expect.poll(() => doing(kind.slice(7)), { timeout: 90_000 }).toBe(what);
      await expectActivity(page, line, 30_000);
    });
  }
});

// Three in the afternoon, so the screenshots show the beach whatever the hour of the run.
async function afternoon() {
  await openTool(page, "Hora y clima");
  await page.locator('[data-who="clock"] [data-mode="manual"]').click();
  await page.locator("#hour").fill("15");
  await page.locator("#clock-apply").click();
  await expect.poll(async () => (await sceneState(page)).clock.hour, { timeout: 5_000 }).toBe(15);
  await openTool(page, "Playa y vida");
}

// Some groups throw the ball and some kick it: an empty beach and "Pelota en la orilla" again, until one that plays as
// asked comes.
async function ballGroup(mode: "throw" | "kick") {
  await expect.poll(async () => {
    await sceneEval(page, () => {
      const { life } = (window as any).FM;
      life.setDensity(0);
      life.clear();
    });
    await page.locator("#kinds button", { hasText: "Pelota en la orilla" }).click();
    await expect.poll(() => sceneEval(page, () => (window as any).FM.life.families.groups.length), { timeout: 10_000 }).toBe(1);
    return sceneEval(page, () => (window as any).FM.life.families.groups[0].mode);
  }, { timeout: 120_000, message: `a group that plays by ${mode}` }).toBe(mode);
}

test("C2: the ball group throws and catches with its hands: the ball leaves one and arrives at both raised ones, with a screenshot of each", async ({}, testInfo) => {
  test.setTimeout(360_000);
  await afternoon();
  const seen = await sceneStep(page, async () => {
    await ballGroup("throw");
    // Every frame of the scene: who does what, and the canvas as the ball leaves a hand and as it is caught.
    await sceneEval(page, () => {
      const w = window as any;
      const { life, space } = w.FM;
      const rec: any = { moves: [] as string[], left: null, raised: null, caught: null, shots: {} };
      w.__pass = rec;
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      // A copy of the canvas, turned into an image only at the end: that takes long, and would hold the ball's flight up.
      const shot = () => {
        const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        return copy;
      };
      let was: string | null = null;
      const tick = () => {
        if (w.__pass !== rec || rec.caught !== null) return;
        requestAnimationFrame(tick);
        const g = life.families.groups[0];
        if (!g || !g.ball) return;
        for (const m of g.members) if (m.move && !rec.moves.includes(m.move)) rec.moves.push(m.move);
        const { ball } = g;
        const off = (h: number[]) => Math.hypot(h[0] - ball.x, h[1] - ball.y);
        const thrower = g.members.find((m: any) => m.move === "throw");
        if (ball.state === "arc" && was === "held" && thrower) {
          rec.left = off(thrower.hands[1]); // px from the hand it left
          rec.shots.release = shot();
        }
        was = ball.state;
        if (g.caught) {
          const by = g.members.find((m: any) => m.id === g.caught.by);
          rec.caught = off(by.hands[1]);
          // How high both hands are, as a share of their height.
          rec.raised = [1, -1].map((side) => (by.y - by.hands[side][1]) / (by.Hm * space.ppm(by.y)));
          rec.shots.catch = shot();
        }
      };
      requestAnimationFrame(tick);
    });
    // One in five passes is missed on purpose: the next one is caught.
    await expect.poll(() => sceneEval(page, () => (window as any).__pass.caught !== null), { timeout: 150_000, message: "a pass caught" }).toBe(true);
    return sceneEval(page, () => {
      const { shots, ...rec } = (window as any).__pass;
      return { ...rec, shots: Object.fromEntries(Object.entries(shots).map(([name, copy]) => [name, (copy as HTMLCanvasElement).toDataURL("image/png")])) };
    });
  });
  for (const [name, url] of Object.entries(seen.shots as Record<string, string>)) await testInfo.attach(`${name}.png`, { body: Buffer.from(url.split(",")[1], "base64"), contentType: "image/png" });
  expect(seen.moves).toEqual(expect.arrayContaining(["throw", "catch"]));
  expect(Object.keys(seen.shots).sort()).toEqual(["catch", "release"]);
  expect(seen.left, "px from the hand as it leaves").toBeLessThanOrEqual(4);
  expect(seen.caught, "px from the hand as it arrives").toBeLessThanOrEqual(4);
  for (const h of seen.raised) expect(h, "both hands up in front of the chest").toBeGreaterThan(0.55);
});

test("C3: the ball group kicks it with the leg and stops it with the foot: it leaves at the kicker's foot and stops at the other's, with a screenshot of the swing and of the stop", async ({}, testInfo) => {
  test.setTimeout(360_000);
  await afternoon();
  const seen = await sceneStep(page, async () => {
    // Every figure made from now on notes where the scene draws it, and the tip of its kicking foot, on the 1280 px frame.
    await sceneEval(page, () => {
      const w = window as any;
      if (w.__figures) return;
      w.__figures = [];
      const { human } = w.FM;
      const make = human.create;
      human.create = (look: any) => {
        const man = make(look);
        const { draw } = man;
        const at: any = {};
        w.__figures.push(at);
        man.draw = (ctx: CanvasRenderingContext2D, o: any) => {
          if (o.body) {
            const { a, d, e, f } = ctx.getTransform();
            const toe = human.project(...man.joints(o).toes[1], o.heading);
            const k = ctx.canvas.width / 1280;
            Object.assign(at, { x: e / k, y: f / k, toe: [(e + a * toe[0]) / k, (f + d * toe[1]) / k] });
          }
          return draw(ctx, o);
        };
        return man;
      };
    });
    await ballGroup("kick");
    // Every frame of the scene: who does what, where the ball is as it leaves and as it is stopped, and the canvas in the
    // middle of a swing and as the foot is on the ball.
    await sceneEval(page, () => {
      const w = window as any;
      const { life } = w.FM;
      const rec: any = { moves: [] as string[], before: null, left: null, r: null, planted: null, stopped: null, shots: {} };
      w.__kick = rec;
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      const shot = () => {
        const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        return copy;
      };
      // px from the ball to the tip of someone's kicking foot, as the scene drew it.
      const off = (m: any, q: any) => {
        const far = (at: any) => Math.hypot(at.x - m.x, at.y - m.y);
        const { toe } = w.__figures.filter((at: any) => at.toe).reduce((a: any, b: any) => (far(b) < far(a) ? b : a));
        return Math.hypot(toe[0] - q.x, toe[1] - q.y);
      };
      let was: string | null = null;
      let kicker: any = null;
      const tick = () => {
        if (w.__kick !== rec || rec.stopped !== null) return;
        requestAnimationFrame(tick);
        const g = life.families.groups[0];
        if (!g || !g.ball) return;
        for (const m of g.members) if (m.move && !rec.moves.includes(m.move)) rec.moves.push(m.move);
        const { ball } = g;
        const swinging = g.members.find((m: any) => m.move === "kick");
        if (swinging && ball.state === "foot") {
          if (!kicker || kicker.id !== swinging.id) kicker = { id: swinging.id, X: swinging.X, Z: swinging.Z, frames: 0, back: 0 };
          kicker.frames++;
          // The foot farthest back of the swing.
          const back = off(swinging, ball);
          if (back > kicker.back) {
            kicker.back = back;
            rec.shots.swing = shot();
          }
        }
        if (swinging && ball.state === "rolling" && was === "foot") {
          rec.before = kicker && kicker.id === swinging.id ? kicker.frames : 0; // frames of swing before it left
          rec.left = off(swinging, ball);
          rec.r = ball.r;
          rec.planted = kicker ? Math.hypot(swinging.X - kicker.X, swinging.Z - kicker.Z) : null;
        }
        const stopping = g.members.find((m: any) => m.move === "stop" && m.id === ball.by);
        if (rec.left !== null && stopping && ball.state === "foot" && was === "rolling") {
          rec.shots.stop = shot();
          rec.stopped = off(stopping, ball);
        }
        was = ball.state;
      };
      requestAnimationFrame(tick);
    });
    // One in five kicks is missed on purpose: the next one is stopped.
    await expect.poll(() => sceneEval(page, () => (window as any).__kick.stopped !== null), { timeout: 150_000, message: "a kick stopped" }).toBe(true);
    return sceneEval(page, () => {
      const { shots, ...rec } = (window as any).__kick;
      return { ...rec, shots: Object.fromEntries(Object.entries(shots).map(([name, copy]) => [name, (copy as HTMLCanvasElement).toDataURL("image/png")])) };
    });
  });
  for (const [name, url] of Object.entries(seen.shots as Record<string, string>)) await testInfo.attach(`${name}.png`, { body: Buffer.from(url.split(",")[1], "base64"), contentType: "image/png" });
  expect(seen.moves).toEqual(expect.arrayContaining(["kick", "stop"]));
  expect(Object.keys(seen.shots).sort()).toEqual(["stop", "swing"]);
  expect(seen.before, "frames of the swing before the ball leaves").toBeGreaterThan(0);
  expect(seen.left, "px from the kicker's toe as it leaves").toBeLessThanOrEqual(seen.r + 4);
  expect(seen.planted, "meters the kicker moved during the swing").toBeLessThan(0.05);
  // The foot is over it: its tip a little past the ball, never a step away.
  expect(seen.stopped, "px from the toe that stops it").toBeLessThanOrEqual(seen.r + 12);
});

// Brings a group with a button of Playa y vida, again until one fits, to a beach with nobody else on it.
async function bring(label: string, fits: "with a child" | "grown-ups") {
  await expect.poll(async () => {
    await sceneEval(page, () => {
      const { life } = (window as any).FM;
      life.setDensity(0);
      life.clear();
    });
    await page.locator("#kinds button", { hasText: label }).click();
    await expect.poll(() => sceneEval(page, () => (window as any).FM.life.families.groups.length), { timeout: 10_000 }).toBe(1);
    return sceneEval(page, () => ((window as any).FM.life.families.groups[0].members.some((m: any) => m.child) ? "with a child" : "grown-ups"));
  }, { timeout: 120_000, message: `a group ${fits}` }).toBe(fits);
}

// Watches the group on every frame of the scene: for each move (of a child only, if asked), how far both hands of whoever
// does it went up and down, in shares of their height, without the body's own lift; and the canvas halfway through it.
async function watchMoves(childOnly: boolean) {
  await sceneEval(page, (only: boolean) => {
    const w = window as any;
    const { life, space } = w.FM;
    const rec: any = { order: [] as string[], spans: {}, shots: {}, on: true };
    w.__moves = rec;
    const canvas = document.getElementById("canvas") as HTMLCanvasElement;
    const now: any = {}; // by member: the move under way, its frames and where each hand has been
    const tick = () => {
      if (w.__moves !== rec || !rec.on) return;
      requestAnimationFrame(tick);
      const g = life.families.groups[0];
      for (const m of g ? g.members : []) {
        if (!m.move || (only && !m.child)) {
          delete now[m.id];
          continue;
        }
        if (!rec.order.includes(m.move)) rec.order.push(m.move);
        const at = now[m.id] && now[m.id].move === m.move ? now[m.id] : (now[m.id] = { move: m.move, frames: 0, lo: [9, 9], hi: [-9, -9] });
        at.frames++;
        const size = m.Hm * space.ppm(m.y);
        [1, -1].forEach((side, i) => {
          const h = (m.y - m.hands[side][1]) / size - m.lift / m.Hm;
          at.lo[i] = Math.min(at.lo[i], h);
          at.hi[i] = Math.max(at.hi[i], h);
        });
        const span = at.hi.map((h: number, i: number) => h - at.lo[i]);
        if (!rec.spans[m.move] || Math.min(...span) > Math.min(...rec.spans[m.move])) rec.spans[m.move] = span;
        if (at.frames === 12) {
          const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
          copy.getContext("2d")!.drawImage(canvas, 0, 0);
          rec.shots[m.move] = rec.shots[m.move] || copy;
        }
      }
    };
    requestAnimationFrame(tick);
  }, childOnly);
}

// The moves both hands went at least 0.1 of the height in, so far.
const movesDone = () => sceneEval(page, () => Object.entries((window as any).__moves.spans).filter(([, span]) => Math.min(...(span as number[])) >= 0.1).map(([move]) => move));

// Ends the watching: the moves in the order they came, with a screenshot of each attached.
async function movesSeen(testInfo: TestInfo): Promise<string[]> {
  const { order, shots } = await sceneEval(page, () => {
    const rec = (window as any).__moves;
    rec.on = false;
    return { order: rec.order as string[], shots: Object.fromEntries(Object.entries(rec.shots).map(([name, copy]) => [name, (copy as HTMLCanvasElement).toDataURL("image/png")])) };
  });
  for (const [name, url] of Object.entries(shots)) await testInfo.attach(`${name}.png`, { body: Buffer.from(url.split(",")[1], "base64"), contentType: "image/png" });
  return order;
}

test("C4: a child digs at the castle with both hands, and someone wades into the sea and then jumps, splashes or floats, with a screenshot of each", async ({}, testInfo) => {
  test.setTimeout(480_000);
  await openTool(page, "Playa y vida");
  await sceneStep(page, async () => {
    await bring("Chicos en la arena", "with a child");
    await watchMoves(true);
    await expect.poll(movesDone, { timeout: 120_000, message: "a child digs with both hands" }).toContain("dig");
    expect(await movesSeen(testInfo)).toContain("dig");

    await bring("Una familia al mar", "grown-ups");
    await watchMoves(false);
    const acts = ["jump", "splash", "float"]; // whichever comes: it is drawn by lot
    await expect.poll(async () => (await movesDone()).filter((move) => acts.includes(move)).length, { timeout: 150_000, message: "a jump, a splash or a float with both hands" }).toBeGreaterThan(0);
    const order = await movesSeen(testInfo);
    expect(order.find((move) => ["wade", ...acts].includes(move)), "they wade in first, after a rest at the towel").toBe("wade");
  });
});
