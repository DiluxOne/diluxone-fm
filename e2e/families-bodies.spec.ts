// The beach groups with the whole body, from end to end (#650, its last part #671): the Laboratorio's three buttons bring
// three groups whose people all move their hands, those who only wait or rest included, read from FM.life.families on every
// frame of the scene. And the scene's own groups, seeded and stepped by hand (helpers/family-frames.ts), with a screenshot
// of a throw, a catch, a kick, the castle, someone floating, waiting, resting and each small gesture, for the review.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneStep } from "./helpers/lab";
import { familyFrame, type Moment } from "./helpers/family-frames";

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

test("C8: the three beach-group buttons bring groups whose people all move their hands, waiting and resting too", async () => {
  test.setTimeout(420_000);
  await openTool(page, "Playa y vida");
  await sceneStep(page, async () => {
    // An empty beach first, so each group is the one a button asked for.
    await sceneEval(page, () => {
      const w = window as any;
      const { life, space } = w.FM;
      life.setDensity(0);
      life.clear();
      const seen: any = {}; // by activity: the moves of its people and, by member, how far each hand has gone
      w.__hands = seen;
      const tick = () => {
        if (w.__hands !== seen) return;
        requestAnimationFrame(tick);
        for (const g of life.families.groups) {
          if (g.leaving || g.state !== g.activity) continue;
          const group = (seen[g.activity] ??= { moves: [], members: {} });
          for (const m of g.members) {
            const own = (group.members[m.id] ??= { child: m.child, spans: [0, 0], first: null });
            // What the legs do is not the hands' doing: only with a move of the body's.
            if (!m.move) {
              own.first = null;
              continue;
            }
            if (!group.moves.includes(m.move)) group.moves.push(m.move);
            const size = m.Hm * space.ppm(m.y);
            const hands = [1, -1].map((side) => [(m.hands[side][0] - m.x) / size, (m.y - m.hands[side][1]) / size - m.lift / m.Hm]);
            own.first ??= hands;
            hands.forEach((h, i) => (own.spans[i] = Math.max(own.spans[i], Math.hypot(h[0] - own.first[i][0], h[1] - own.first[i][1]))));
          }
        }
      };
      requestAnimationFrame(tick);
    });
    for (const label of ["Una familia al mar", "Pelota en la orilla", "Chicos en la arena"]) await page.locator("#kinds button", { hasText: label }).click();
    const read = () => sceneEval(page, () => (window as any).__hands as Record<string, { moves: string[]; members: Record<string, { child: boolean; spans: [number, number] }> }>);
    await expect
      .poll(
        async () => {
          const seen = await read();
          return ["sea", "ball", "sand"].map((activity) => {
            const group = seen[activity];
            if (!group) return `${activity}: not there yet`;
            const still = Object.values(group.members).filter((m) => Math.min(...m.spans) < 0.03);
            if (still.length) return `${activity}: ${still.length} with a still hand`;
            return group.moves.some((move) => move === "rest" || move === "ready") ? `${activity}: all move` : `${activity}: nobody waits or rests`;
          });
        },
        { timeout: 240_000, message: "both hands of everyone in the three groups" },
      )
      .toEqual(["sea: all move", "ball: all move", "sand: all move"]);
    await sceneEval(page, () => {
      (window as any).__hands = null;
    });
  });
});

// What each picture shows, besides the picture.
const MOMENTS: [Moment, (f: { move: string | null; raised: [number, number]; lie: number; ball: string | null }) => void][] = [
  ["throw", (f) => expect([f.move, f.ball], "the ball has just left").toEqual(["throw", "flying"])],
  ["catch", (f) => {
    expect([f.move, f.ball]).toEqual(["catch", "held"]);
    expect(Math.min(...f.raised), "both hands up").toBeGreaterThan(0.55);
  }],
  ["kick", (f) => expect([f.move, f.ball], "the ball has just left").toEqual(["kick", "rolling"])],
  ["castle", (f) => {
    expect(f.move).toBe("dig");
    expect(Math.max(...f.raised), "down at it").toBeLessThan(0.5);
  }],
  ["float", (f) => {
    expect(f.move).toBe("float");
    expect(f.lie, "on their back").toBeGreaterThan(0.99);
  }],
  ["ready", (f) => {
    expect(f.move).toBe("ready");
    expect(Math.min(...f.raised), "the hands half up").toBeGreaterThan(0.45);
  }],
  ["rest", (f) => expect(f.move).toBe("rest")],
  ["hair", (f) => expect(Math.max(...f.raised), "a hand at the head").toBeGreaterThan(0.85)],
  ["shade", (f) => expect(Math.max(...f.raised), "a hand over the brows").toBeGreaterThan(0.85)],
  ["arm", (f) => expect(f.move).toBe("arm")],
  ["hips", (f) => expect(f.move).toBe("hips")],
  ["rub", (f) => expect(f.move).toBe("rub")],
];

test("C8: the scene's own groups, stepped by hand: a screenshot of a throw, a catch, a kick, the castle, someone floating, waiting, resting and each small gesture", async ({}, testInfo) => {
  test.setTimeout(240_000);
  for (const [moment, check] of MOMENTS) {
    const frame = await sceneStep(page, () => familyFrame(page, moment));
    if (!frame) throw new Error(`no ${moment} in the seeds tried`);
    await testInfo.attach(`${moment}.png`, { body: frame.shot, contentType: "image/png" });
    await test.step(`${moment}, seed ${frame.seed}`, () => check(frame));
  }
});
