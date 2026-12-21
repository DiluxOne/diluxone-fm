// Laboratorio · Estelita y visitas, Playa y vida (#461): every button gives visible feedback (its busy label and an
// Actividad line) and its effect reaches the scene, read from what the scene says (#stage, FM.debug), never pixels.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { activityLines, expectActivity, openLab, openTool, resetStream, sceneEval, sceneState, sceneStep, stage } from "./helpers/lab";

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

// What the scene tells for each action (scene/activity.js): done at once, or after getting up.
const ACTIONS: Record<string, [string, string]> = {
  bark: ["va a ladrar", "ladra"],
  look_at_camera: ["mira a cámara", "mira a cámara"],
  head_tilt: ["inclina la cabeza", "inclina la cabeza"],
  shake: ["se sacude", "se sacude"],
  sniff: ["olfatea la arena", "olfatea"],
  sit: ["se sienta", "se sienta"],
  lie_down: ["se acuesta", "se acuesta"],
  zoomies: ["corre como loca", "corre como loca"],
  wander: ["sale a pasear", "sale a pasear"],
};
// The line each life kind brings to the beach.
const LIFE: Record<string, [string, RegExp]> = {
  seagulls: ["Gaviotas", /Aterrizan gaviotas/],
  shorebirds: ["Chorlitos", /Llegan chorlitos/],
  dog: ["Un perro suelto", /Pasa un perro suelto/],
  person: ["Alguien caminando", /Pasa alguien caminando/],
  person_greets: ["Alguien que saluda a Estelita", /Viene alguien a saludar a Estelita/],
  jogger: ["Alguien corriendo", /Pasa alguien corriendo/],
  leash: ["Alguien con su perro", /Pasa alguien con su perro/],
  mate: ["Alguien con el mate", /Pasa alguien con el mate/],
  chair: ["Alguien con reposera", /Pasa alguien con reposera/],
  fisherman: ["Pescador en el muelle", /Llega un pescador al muelle/],
  friend: ["Un amigo para Estelita", /Llega .+ a jugar con Estelita/],
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("C1: each action and game of Estelita shows its busy label and an Actividad line, and reaches the scene within 5 s", async () => {
  await openTool(page, "Estelita y visitas");
  for (const [action, [now, then]] of Object.entries(ACTIONS)) {
    const button = page.locator(`#actions button[data-action="${action}"]`);
    // The line comes from the scene itself: she did it, or got up to do it. Each step runs again on a reloaded scene.
    await sceneStep(page, async () => {
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expectActivity(page, new RegExp(`Estelita (${escape(now)}|.*(se levanta|se despierta) y ${escape(then)})`));
    });
  }
  // The games with a dog friend: one comes for the first, and plays each next one.
  const games: Record<string, [string, RegExp]> = {
    chase: ["Persecución", /Llega .+ a jugar con Estelita|Estelita y .+ se persiguen/],
    wrestle: ["Luchita", /Estelita y .+ juegan a la lucha/],
    tug: ["Tironeo", /Estelita y .+ tiran de un palito/],
    ball: ["Pelota para los dos", /Estelita y .+ corren la pelota los dos/],
  };
  for (const [routine, [label]] of Object.entries(games)) {
    const button = page.locator("#actions button", { hasText: label });
    await sceneStep(page, async () => {
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expect.poll(async () => (await sceneState(page)).friend !== null, { timeout: 5_000 }).toBe(true);
      if (routine === "chase") await expectActivity(page, games.chase[1]);
      else await expect.poll(async () => { const f = (await sceneState(page)).friend; return f.routine === routine || f.plan.includes(routine); }, { timeout: 5_000 }).toBe(true);
    });
  }
});

test("C1: each life kind shows its busy label and its Actividad line within 5 s; density, waves and Despejar la playa reach the scene", async () => {
  await openTool(page, "Playa y vida");
  // An empty beach first: the friend of the games goes home, so "Un amigo para Estelita" brings a new one.
  await page.locator("#clear").click();
  await expectActivity(page, /Se despejó la playa/);
  await expect.poll(async () => (await sceneState(page)).friend, { timeout: 5_000 }).toBeNull();
  // In the dev center's order (scene/dev.js LIFE_KINDS); the label turns to "Entrando…" while busy.
  const kinds = page.locator("#kinds button");
  await expect(kinds).toHaveCount(Object.keys(LIFE).length);
  for (const [i, [label, line]] of Object.values(LIFE).entries()) {
    const button = kinds.nth(i);
    await expect(button.locator("b")).toHaveText(label);
    await sceneStep(page, async () => {
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expectActivity(page, line);
    });
  }
  // Nobody walks by on their own, then a lot.
  await page.locator("#density").fill("0");
  await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(0);
  await page.locator("#density").fill("2");
  await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(2);
  await sceneStep(page, async () => {
    await page.locator("#waves").fill("0.8");
    await page.locator("#waves").fill("0.9");
    await expect(stage(page)).toHaveAttribute("data-waves", "0.9", { timeout: 5_000 });
  });
  // With density 2 someone may walk in right after the clear, so its line need not be the newest: it is among the
  // lines above the newest one from before the click (the first clear's line is older, below that one).
  const before = (await activityLines(page))[0];
  await page.locator("#clear").click();
  await expect.poll(async () => (await sceneState(page)).friend, { timeout: 5_000 }).toBeNull();
  await expect.poll(async () => {
    const lines = await activityLines(page);
    const seen = lines.indexOf(before);
    return (seen === -1 ? lines : lines.slice(0, seen)).find((l) => /Se despejó la playa/.test(l)) ?? lines.join(" | ");
  }, { timeout: 5_000 }).toMatch(/Se despejó la playa/);
});

// The visit buttons, in the dev center's order, and what each one's arrival says in Actividad.
const VISITS: [string, string, string, RegExp][] = [
  ["greet", "Saludar", "Ana", /Ana entra a la playa para saludarla/],
  ["play", "Jugar", "Beto", /Beto entra a la playa para jugar con ella/],
  ["treat", "Darle un premio", "Caro", /Caro entra a la playa para darle un premio/],
  ["pet", "Acariciar", "Dani", /Dani entra a la playa para acariciarla/],
  ["play_friend", "Traer un perro amigo", "Eli", /Llega .+ a jugar con Estelita/],
];

test("C1: each visit kind shows its busy label and an Actividad line, and its visitor reaches the scene within 5 s", async () => {
  await openTool(page, "Estelita y visitas");
  const buttons = page.locator("#visit-kinds button");
  await expect(buttons).toHaveCount(VISITS.length);
  for (const [i, [kind, label, name, line]] of VISITS.entries()) {
    // A fresh stream each time: the beach is free, so the visitor walks in now rather than after the one before. The
    // scene took the reset (or reloaded and said hello again) before its #stage is read; a reload of the scene while
    // the visitor walks in loses the visit with its document, so the step runs again on the new one.
    await sceneStep(page, async () => {
      await resetStream(page, stack);
      await expect(stage(page)).toHaveAttribute("data-visit", "");
      await page.locator("#visit-name").fill(name);
      const button = buttons.nth(i);
      await expect(button.locator("b")).toHaveText(label);
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expect(stage(page)).toHaveAttribute("data-visit", `${kind}:${name}`, { timeout: 5_000 });
      await expectActivity(page, line);
    });
  }
});

// Her state as the controller holds it from the scene (scene_state), and as the scene mirrors it.
const held = async () => (await stack.hello()).sceneState?.estelita;

test("C2: each state chip pins her at once with its held mark; A mano holds her 2 minutes, even against the chat, and Automático hands her back", async () => {
  test.setTimeout(240_000); // a real 2-minute hold, her autopilot, director and life timers all running
  await openTool(page, "Estelita y visitas");
  const who = page.locator('[data-who="estelita"]');
  await expect.poll(async () => (await held())?.manual, { timeout: 5_000 }).toBe(false);
  const before = await stage(page).getAttribute("data-estelita");
  // "A mano" pins her where she is.
  await who.locator('[data-mode="manual"]').click();
  await expect(who.locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await held())?.manual, { timeout: 5_000 }).toBe(true);
  await expectActivity(page, /Estelita: a mano/);
  // Each state chip: the scene takes it within 5 s, and the chip shows it is held (no busy state: it holds).
  const chips = page.locator("#states button");
  const states = await chips.evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.value!));
  expect(states.length).toBeGreaterThan(4);
  // Never the state the pass will ask for, so handing her back shows.
  const pinned = states.find((s) => s !== before && s !== "playing_with_friend" && s !== "chasing_foam")!;
  for (const state of [...states.filter((s) => s !== pinned), pinned]) {
    const chip = page.locator(`#states button[data-value="${state}"]`);
    await chip.click();
    await expect(stage(page)).toHaveAttribute("data-estelita", state, { timeout: 5_000 });
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(chip).toHaveClass(/held/);
    await expect(chip).not.toHaveClass(/busy/);
    await expect(page.locator("#states button.held")).toHaveCount(1);
  }
  await expect(page.locator("#lab-badges")).toContainText("Estelita: a mano");
  // Two minutes, looked at every 5 s: she stays in it, and a pass asking for something else does not move her. The
  // look ends at the first slip, so a slip fails at once with what was seen.
  const start = Date.now();
  let asked = false;
  const slips: string[] = [];
  await expect.poll(async () => {
    if (!asked && Date.now() - start > 30_000) {
      await stack.chat([{ author: "@espuma", text: "que estelita persiga la espuma" }]);
      const errors = (await stack.round()).errors ?? [];
      if (errors.length) slips.push(`the pass failed: ${errors.join(", ")}`);
      asked = true;
    }
    const now = await stage(page).getAttribute("data-estelita");
    if (now !== pinned) slips.push(`she went ${now} at ${Date.now() - start} ms`);
    if ((await held())?.manual !== true) slips.push(`not held at ${Date.now() - start} ms`);
    return slips.length ? Infinity : Date.now() - start;
  }, { timeout: 150_000, intervals: [5_000] }).toBeGreaterThanOrEqual(120_000);
  expect(slips).toEqual([]);
  expect(asked).toBe(true);
  await expect(stage(page)).toHaveAttribute("data-estelita", pinned);
  // "Automático" hands her back: no longer held, and in the pass's state, her own behaviour again.
  await who.locator('[data-mode="auto"]').click();
  await expect.poll(async () => (await held())?.manual, { timeout: 5_000 }).toBe(false);
  await expectActivity(page, /Estelita: automático/);
  await expect(page.locator("#states button.held")).toHaveCount(0);
  await expect(page.locator("#lab-badges")).toContainText("Estelita: automático");
  await expect(stage(page)).toHaveAttribute("data-estelita", "chasing_foam", { timeout: 5_000 });
});

test("C6: three visits from the visit buttons: one walks in, the other two wait in the line shown, and each comes in its turn", async () => {
  test.setTimeout(180_000); // a visit holds the beach 30 s before the next one walks in
  await openTool(page, "Estelita y visitas");
  // A reload of the scene in the middle loses the beach with its document: the visits start over on the new one.
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    await expect(stage(page)).toHaveAttribute("data-visit", "");
    const line = page.locator("[data-visit-line]");
    const visit = async (name: string, label: string) => {
      await page.locator("#visit-name").fill(name);
      // By position: while busy its label reads "En la fila…".
      const button = page.locator("#visit-kinds button").nth(VISITS.findIndex(([, l]) => l === label));
      await expect(button.locator("b")).toHaveText(label);
      await button.click();
      await expect(button).toHaveClass(/busy/);
    };
    await visit("Ana", "Saludar");
    await visit("Beto", "Darle un premio");
    await visit("Caro", "Acariciar");
    // The first walks in at once; the line shows who waits, in order.
    await expect(stage(page)).toHaveAttribute("data-visit", "greet:Ana", { timeout: 5_000 });
    await expect(line).toContainText("Ahora en la playa: Ana saluda");
    await expect(line).toContainText("Esperando: 1. Beto (darle un premio) · 2. Caro (acariciar)");
    expect((await stack.hello()).visits.waiting.map((v: any) => v.name)).toEqual(["Beto", "Caro"]);
    // Then the second, while the third still waits; then the third.
    await expect(stage(page)).toHaveAttribute("data-visit", "treat:Beto", { timeout: 45_000 });
    await expect(line).toContainText("Ahora en la playa: Beto le da un premio");
    await expect(line).toContainText("Esperando: 1. Caro (acariciar)");
    await expectActivity(page, /Beto entra a la playa para darle un premio/);
    await expect(stage(page)).toHaveAttribute("data-visit", "pet:Caro", { timeout: 45_000 });
    await expect(line).toContainText("Ahora en la playa: Caro la acaricia");
    await expect(line).toContainText("Esperando: nadie");
  });
});

// A play visit's throw (#553): the scene's own record of it, sampled in the scene every 25 ms from the dev view
// (FM.debug, FM.life.ball): the visit's step and throwK, the ball's state and what Estelita looks at. The frames
// of the wind-up, the release and the follow-through are taken from the scene's canvas at that very moment, in the
// scene, so a slow screenshot never misses a phase that lasts a fraction of a second.
type ThrowSample = { at: number; state: string | null; step: string | null; style: string | null; throwK: number; throws: number; ball: string | null; focus: string | null };
type ThrowShots = Partial<Record<"wind-up" | "release" | "follow-through", string>>;

test("C5: a play visit throws with the whole body; Estelita looks at the ball before it leaves and brings it back", async ({}, testInfo) => {
  test.setTimeout(150_000); // she walks up, the visitor throws, she runs and brings it back
  await openTool(page, "Estelita y visitas");
  const record = () => sceneEval(page, () => ({ samples: ((window as any).__throws ?? []) as ThrowSample[], shots: ((window as any).__shots ?? {}) as ThrowShots }));
  let seen: ThrowSample[] = [];
  let shots: ThrowShots = {};
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    await expect(stage(page)).toHaveAttribute("data-visit", "");
    await sceneEval(page, () => {
      const w = window as any;
      w.__throws = [];
      w.__shots = {};
      const canvas = document.getElementById("canvas") as HTMLCanvasElement;
      const t0 = performance.now();
      let releasedAt = -1;
      setInterval(() => {
        const s = w.FM?.debug?.state();
        const v = s?.visiting;
        if (!v || v.kind !== "play") return;
        const ball = w.FM.life.ball;
        const sample = { at: Math.round(performance.now() - t0), state: v.state, step: v.step, style: v.style, throwK: v.throwK, throws: v.throws, ball: ball ? ball.state : null, focus: s.estelita.focus ?? null, bx: ball ? Math.round(ball.x) : null, by: ball ? Math.round(ball.y) : null, ex: Math.round(s.estelita.x), ey: Math.round(s.estelita.y), still: s.estelita.still, sp: s.estelita.speed } as any;
        w.__throws.push(sample);
        if (w.__throws.length > 6000) w.__throws.splice(0, 1000);
        const shot = (name: string) => { if (!w.__shots[name]) w.__shots[name] = canvas.toDataURL("image/png"); };
        if (sample.state !== "throw" || sample.step !== "swing") return;
        if (!ball && sample.throwK > 0.15) shot("wind-up");
        else if (ball && ball.state === "flying") {
          if (releasedAt < 0) { releasedAt = sample.throwK; shot("release"); }
          else if (sample.throwK >= Math.min(0.95, releasedAt + (1 - releasedAt) / 2)) shot("follow-through");
        }
      }, 25);
    });
    await page.locator("#visit-name").fill("Beto");
    await page.locator("#visit-kinds button").nth(VISITS.findIndex(([kind]) => kind === "play")).click();
    await expect(stage(page)).toHaveAttribute("data-visit", "play:Beto", { timeout: 5_000 });
    // The three moments of the first throw, then she brings it back and drops it at their feet: they pick it up.
    await expect.poll(async () => Object.keys((await record()).shots).sort().join(","), { timeout: 60_000, intervals: [250] }).toBe("follow-through,release,wind-up");
    await expect.poll(async () => (await record()).samples.some((x) => x.state === "pickup"), { timeout: 60_000, intervals: [250] }).toBe(true);
    ({ samples: seen, shots } = await record());
  });
  for (const [name, url] of Object.entries(shots)) await testInfo.attach(`throw-${name}.png`, { body: Buffer.from(url!.split(",")[1], "base64"), contentType: "image/png" });
  console.log("DBG", JSON.stringify(seen.filter((s, i) => i === 0 || s.state !== seen[i - 1].state || s.ball !== seen[i - 1].ball || s.step !== seen[i - 1].step)));
  const first = seen.findIndex((s) => s.ball === "flying");
  expect(first).toBeGreaterThan(0);
  const before = seen.slice(0, first);
  // They wound up before letting go, with a style chosen for the throw (standing and facing the spot first, which may
  // take a single frame when they already are: tests/throw.test.js C4).
  expect(before.some((s) => s.step === "swing" && s.throwK > 0)).toBe(true);
  expect(["underarm", "overarm"]).toContain(before.findLast((s) => s.style)?.style);
  // Estelita looks at the ball in the hand during the wind-up, before it leaves...
  const windUp = before.filter((s) => s.state === "throw" && s.step === "swing");
  expect(windUp.length).toBeGreaterThan(0);
  expect(windUp.every((s) => s.focus === "ball")).toBe(true);
  // ... and runs after it once it flies, still on the ball.
  expect(seen[first].focus).toBe("ball");
  // She brought it back: carried, then dropped at their feet for the pickup. A ball that lands by their feet is
  // carried for a single frame, shorter than a sample, so the drop (380 ms, only ever from her mouth) proves it too.
  expect(seen.slice(first).some((s) => s.ball === "carried" || s.ball === "drop")).toBe(true);
});
