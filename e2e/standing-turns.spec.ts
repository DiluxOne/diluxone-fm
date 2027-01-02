// Nobody floats round on the sand (#703): in a visit, from the visitor coming in to them leaving, every time Estelita or
// the visitor is standing still or turning on the spot, no paw and no foot on the ground moves more than 2 cm until it
// lifts. Read with FM.devProbe.feet() (development only) on every frame of the real scene, in the Laboratorio.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openLab, openTool, sceneEval, sceneStep, stage } from "./helpers/lab";

const SLIDE_M = 0.02;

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

interface Seen {
  turned: Record<string, number>; // by who, the radians turned on the spot
  feet: Record<string, { worst: number; lifts: number }>; // by foot: the most it slid on the ground (m), and its steps
  frames: number;
  phase: string; // the visit's
}

test("C5: in a visit neither her paws nor the visitor's feet slide on the sand as they turn to each other", async ({}, testInfo) => {
  test.setTimeout(240_000);
  await openTool(page, "Playa y vida");
  await sceneStep(page, async () => {
    await sceneEval(page, () => {
      const { FM } = window as any;
      FM.life.setDensity(0);
      FM.life.clear();
      const seen: any = { turned: {}, feet: {}, frames: 0, phase: "waiting" };
      (window as any).__feet = seen;
      const last: any = {}; // by who, where they were and the way they faced
      const at: any = {}; // by foot, where it came down
      let low = -Infinity; // when she was last sitting or lying
      const tick = () => {
        if ((window as any).__feet !== seen) return;
        requestAnimationFrame(tick);
        const visit = FM.life.visiting;
        if (visit) seen.phase = visit.state;
        else if (seen.phase !== "waiting") seen.phase = "over";
        seen.frames++;
        // Who is where, and who is on the spot: a walk is not a turn.
        const spot = new Set<string>();
        for (const b of FM.life.bodies()) {
          const who = b.kind === "estelita" ? "estelita" : `person:${b.id}`;
          const her = b.kind === "estelita" ? FM.estelita.sample() : b;
          const was = last[who];
          last[who] = { x: her.x, y: her.y, heading: her.heading };
          // Sitting, lying down and getting up (a good second) have a move of their own.
          if (b.kind === "estelita" && !["stand", "alert"].includes(her.still)) low = performance.now();
          const upright = b.kind !== "estelita" || performance.now() - low > 2000;
          if (!was || !upright || Math.hypot(her.x - was.x, her.y - was.y) > 0.1) continue;
          spot.add(who);
          const d = her.heading - was.heading;
          seen.turned[who] = (seen.turned[who] ?? 0) + Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
        }
        for (const { id, X, Z, down } of FM.devProbe.feet()) {
          const who = id.slice(0, id.lastIndexOf(":"));
          const foot = (seen.feet[id] ??= { worst: 0, lifts: 0 });
          if (!spot.has(who)) delete at[id];
          else if (!down) {
            if (at[id]) foot.lifts++;
            delete at[id];
          } else if (!at[id]) at[id] = [X, Z];
          else foot.worst = Math.max(foot.worst, Math.hypot(X - at[id][0], Z - at[id][1]));
        }
      };
      requestAnimationFrame(tick);
      if (!FM.life.interaction({ kind: "greet", name: "Ana" })) throw new Error("the visit did not start");
    });
    const read = () => sceneEval(page, () => (window as any).__feet as Seen);
    await expect.poll(async () => (await read()).phase, { timeout: 60_000, message: "she is with the visitor" }).toBe("with");
    await testInfo.attach("with the visitor", { body: await stage(page).screenshot(), contentType: "image/png" });
    await expect.poll(async () => (await read()).phase, { timeout: 90_000, message: "the visitor turns to go and leaves" }).toBe("over");
    const seen = await read();
    const people = Object.keys(seen.turned).filter((who) => who !== "estelita");
    expect(people, "the visitor alone").toHaveLength(1);
    // Both really turned on the spot: she to them, and they half round to go.
    expect(seen.turned.estelita, "how far she turned on the spot").toBeGreaterThan(0.5);
    expect(seen.turned[people[0]], "how far the visitor turned on the spot").toBeGreaterThan(Math.PI / 2);
    expect(Object.keys(seen.feet).sort()).toEqual(["fl", "fr", "hl", "hr"].map((paw) => `estelita:${paw}`).concat(`${people[0]}:left`, `${people[0]}:right`).sort());
    for (const [id, { worst, lifts }] of Object.entries(seen.feet)) {
      expect(worst, `${id} on the ground, over ${seen.frames} frames`).toBeLessThanOrEqual(SLIDE_M);
      expect(lifts, `${id} steps`).toBeGreaterThan(0);
    }
  });
});
