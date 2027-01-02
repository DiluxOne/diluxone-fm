// Laboratorio · Playa y vida and Estelita y visitas, with a family making a castle on the beach (#656, the whole flow of
// #652): a person sent from the Laboratorio crosses past the family to the other side, and a viewer's visit pauses the
// beach's turn until it is over. Read from the scene (FM.life, FM.debug) on every frame, never from pixels; the
// screenshots of the crossing are for the review.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneState, sceneStep, stage } from "./helpers/lab";

let stack: Stack;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  page = await openLab(browser, stack);
  // Three in the afternoon, so the screenshots show the beach whatever the hour of the run.
  await openTool(page, "Hora y clima");
  await page.locator('[data-who="clock"] [data-mode="manual"]').click();
  await page.locator("#hour").fill("15");
  await page.locator("#clock-apply").click();
  await expect.poll(async () => (await sceneState(page)).clock.hour, { timeout: 5_000 }).toBe(15);
});

test.afterAll(async () => {
  await page?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

// An empty beach where nobody comes on their own, then a family from its button, with its castle growing.
async function familyWithCastle() {
  await openTool(page, "Playa y vida");
  await sceneEval(page, () => {
    const { life } = (window as any).FM;
    life.setDensity(0);
    life.clear();
  });
  await page.locator("#kinds button", { hasText: "Chicos en la arena" }).click();
  // The scene advances at most 0.1 s a frame: on a loaded host its time runs slower than the wall clock.
  await expect.poll(() => sceneEval(page, () => {
    const g = (window as any).FM.life.families.groups.find((x: any) => x.activity === "sand" && !x.leaving);
    return g ? g.castle : 0;
  }), { timeout: 90_000, message: "the family's castle" }).toBeGreaterThan(0.03);
}

test("C8: a person sent from the Laboratorio crosses to the other side past a family making a castle, with a screenshot before, beside and past them", async ({}, testInfo) => {
  test.setTimeout(300_000);
  const seen = await sceneStep(page, async () => {
    await familyWithCastle();
    // Recorded in the page on every frame: where the person is against the family, and the canvas at three moments.
    await sceneEval(page, () => {
      const w = window as any;
      const { life, space } = w.FM;
      const known = new Set(life.bodies().map((b: any) => b.id));
      const rec: any = { id: null, xs: [] as number[], family: null, nearest: Infinity, shots: {}, gone: false };
      w.__cross = rec;
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      const shot = (name: string) => (rec.shots[name] = rec.shots[name] || canvas.toDataURL("image/png"));
      const tick = () => {
        if (w.__cross !== rec || rec.gone) return;
        requestAnimationFrame(tick);
        const people = life.bodies().filter((b: any) => b.kind === "person" && !known.has(b.id));
        if (rec.id === null && people.length) rec.id = people[0].id;
        const me = people.find((b: any) => b.id === rec.id);
        if (!me) {
          rec.gone = rec.id !== null;
          return;
        }
        const g = life.families.groups[0];
        const members = g ? g.members : [];
        if (members.length) rec.family = members.reduce((s: number, m: any) => s + m.x, 0) / members.length;
        rec.xs.push(me.x);
        const at = space.toGround(me.x, me.y);
        // Free ground between their feet and each member's (a child's footprint is 0.2 m).
        for (const m of members) rec.nearest = Math.min(rec.nearest, Math.hypot(m.X - at.X, m.Z - at.Z) - space.FOOTPRINT.person - (m.child ? 0.2 : space.FOOTPRINT.person));
        const from = rec.xs[0] < rec.family ? -1 : 1; // the side they came from
        const past = (rec.family - me.x) * from; // how far past the family, px
        // In the frame each time, also with the family camped near its edge.
        const inFrame = me.x > 0 && me.x < 1280;
        const leaving = from < 0 ? me.x > 1250 : me.x < 30;
        if (inFrame && past > -250 && past < -30) shot("before");
        if (Math.abs(past) < 25) shot("beside");
        if (inFrame && past > 30 && (past > 250 || leaving)) shot("past");
      };
      requestAnimationFrame(tick);
    });
    await page.locator("#kinds button", { hasText: "Alguien caminando" }).click();
    await page.locator("#lab-scene").scrollIntoViewIfNeeded();
    await expect.poll(() => sceneEval(page, () => (window as any).__cross.gone), { timeout: 120_000, message: "the person left the beach" }).toBe(true);
    return sceneEval(page, () => {
      const { xs, family, nearest, shots } = (window as any).__cross;
      return { first: xs[0], last: xs[xs.length - 1], family, nearest, shots };
    });
  });
  for (const name of ["before", "beside", "past"]) {
    expect(seen.shots[name], `the screenshot ${name} the family`).toMatch(/^data:image\/png;base64,/);
    await testInfo.attach(`cross-${name}.png`, { body: Buffer.from(seen.shots[name].split(",")[1], "base64"), contentType: "image/png" });
  }
  // In by one side of the frame and out by the other, the family in between, nobody touched.
  expect(Math.min(seen.first, seen.last), "one end of the walk, off the left edge").toBeLessThan(0);
  expect(Math.max(seen.first, seen.last), "the other end, off the right edge").toBeGreaterThan(1280);
  expect(seen.family).toBeGreaterThan(0);
  expect(seen.family).toBeLessThan(1280);
  expect(seen.nearest, "free ground to the nearest of the family, m").toBeGreaterThan(-0.05);
});

test("C6: with the family there a visit sent from the Laboratorio starts and pauses the beach's turn, nobody else comes, and it resumes once the visit is over", async () => {
  test.setTimeout(300_000);
  await sceneStep(page, async () => {
    await familyWithCastle();
    expect((await sceneState(page)).turn).toMatchObject({ on: null, paused: false });
    // Who comes besides the visitor, on every frame while the turn is paused.
    await sceneEval(page, () => {
      const w = window as any;
      const { life } = w.FM;
      const rec = { visitor: null as any, others: 0, groups: 0, paused: 0 };
      w.__visit = rec;
      const tick = () => {
        if (w.__visit !== rec) return;
        requestAnimationFrame(tick);
        const { turn } = w.FM.debug.state();
        if (!turn || !turn.paused) return;
        rec.paused++;
        // As busy as the beach gets: somebody is due from the first frame of the visit.
        life.setDensity(2);
        const who = life.bodies().filter((b: any) => b.kind !== "estelita");
        if (rec.visitor === null && who.length) rec.visitor = who[0].id;
        rec.others = Math.max(rec.others, who.filter((b: any) => b.id !== rec.visitor).length);
        rec.groups = Math.max(rec.groups, life.families.groups.length);
      };
      requestAnimationFrame(tick);
    });
    await openTool(page, "Estelita y visitas");
    await page.locator("#visit-name").fill("Ana");
    await page.locator("#visit-kinds button", { hasText: "Saludar" }).click();
    await expect(stage(page)).toHaveAttribute("data-visit", "greet:Ana", { timeout: 10_000 });
    await expect.poll(async () => (await sceneState(page)).turn.paused, { timeout: 5_000 }).toBe(true);
    await page.locator("#lab-scene").scrollIntoViewIfNeeded();
    await expect.poll(async () => (await sceneState(page)).turn.paused, { timeout: 150_000, message: "the visit is over" }).toBe(false);
    const { turn, visiting } = await sceneState(page);
    expect(visiting).toBeNull();
    expect(turn.on, "a calm first, nobody at once").toBeNull();
    expect(turn.calmUntil).toBeGreaterThan(0);
    const rec = await sceneEval(page, () => (window as any).__visit);
    expect(rec.paused).toBeGreaterThan(0);
    expect(rec.visitor, "the visitor came in").not.toBeNull();
    expect(rec.others, "people and dogs besides the visitor").toBe(0);
    expect(rec.groups, "beach groups at once").toBeLessThanOrEqual(1);
  });
});
