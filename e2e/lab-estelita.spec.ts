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
// The line each life kind brings to the beach, and the kind of line it is, whose summary holds it once it folds with
// others (scene/group-log.js); the friend's line has none.
const LIFE: Record<string, [string, RegExp, string?]> = {
  seagulls: ["Gaviotas", /Aterrizan gaviotas/, "birds"],
  shorebirds: ["Chorlitos", /Llegan chorlitos/, "birds"],
  dog: ["Un perro suelto", /Pasa un perro suelto/, "dog"],
  person: ["Alguien caminando", /Pasa alguien caminando/, "person"],
  person_toward: ["Alguien hacia Estelita", /Pasa alguien caminando/, "person"],
  person_greets: ["Alguien que saluda a Estelita", /Viene alguien a saludar a Estelita/, "person"],
  jogger: ["Alguien corriendo", /Pasa alguien corriendo/, "person"],
  leash: ["Alguien con su perro", /Pasa alguien con su perro/, "person"],
  mate: ["Alguien con el mate", /Pasa alguien con el mate/, "person"],
  chair: ["Alguien con reposera", /Pasa alguien con reposera/, "person"],
  fisherman: ["Pescador en el muelle", /Llega un pescador al muelle/, "fisherman"],
  catch: ["Pique en el muelle", /Hay pique en el muelle|Llega un pescador al muelle/, "catch"],
  friend: ["Un amigo para Estelita", /Llega .+ a jugar con Estelita/],
  family_sea: ["Una familia al mar", /Llega una familia a la playa/, "family"],
  family_ball: ["Pelota en la orilla", /Llega una familia a la playa/, "family"],
  family_sand: ["Chicos en la arena", /Llega una familia a la playa/, "family"],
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

// #555: the ball the friend's owner throws goes to one of them, about evenly and never 3 times in a row to the same
// one, so within a few throws each brings some back (the debug view counts them, per friend). A friend who goes home
// (or a scene that reloads and loses the beach) keeps what it counted, and the game is asked for again.
test("C3: Pelota para los dos: over several throws Estelita brings the ball back some times and the friend others", async () => {
  // The friend walks in and says hello, then a throw every 10 to 20 s: about a minute and a half on an idle machine.
  // The scene's clock steps at most 250 ms a frame (scene/beach.js), so on a loaded one (the whole suite on a busy
  // runner) its game runs slower than real time: the budget leaves room for that.
  test.setTimeout(600_000);
  await openTool(page, "Estelita y visitas");
  await resetStream(page, stack);
  const button = page.locator("#actions button", { hasText: "Pelota para los dos" });
  const kept = { her: 0, friend: 0 };
  let now = { her: 0, friend: 0 };
  let asked = 0;
  await expect.poll(async () => {
    const f = (await sceneState(page)).friend;
    if (!f || f.phase === "leaving") {
      kept.her += now.her;
      kept.friend += now.friend;
      now = { her: 0, friend: 0 };
      if (!f && Date.now() - asked > 20_000) {
        await button.click();
        asked = Date.now();
      }
    } else now = { her: f.fetches.her, friend: f.fetches.friend };
    const her = kept.her + now.her;
    const friend = kept.friend + now.friend;
    // What the friend is doing goes along, so a failure says where the game stood.
    return `her ${Math.min(her, 1)} friend ${Math.min(friend, 1)} (Estelita ${her}, the friend ${friend}; ${f ? `${f.phase}:${f.routine}, ball ${f.ball ? f.ball.state : "in hand"}` : "no friend"})`;
  }, { timeout: 570_000, intervals: [2_000] }).toMatch(/^her 1 friend 1 /);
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
  for (const [i, [label, line, kind]] of Object.values(LIFE).entries()) {
    const button = kinds.nth(i);
    await expect(button.locator("b")).toHaveText(label);
    await sceneStep(page, async () => {
      const before = await activityLines(page);
      await button.click();
      await expect(button).toHaveClass(/busy/);
      await expectActivity(page, line, 5_000, { kind, before });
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

// Her moments on her own (#556): the line each one tells (scene/activity.js, the same as the public beach log).
const WHIMS: Record<string, [string, string]> = {
  dig: ["Cavar un pozo", "Estelita cava un pozo en la arena"],
  roll: ["Revolcarse", "Estelita se revuelca en la arena"],
  stretch: ["Estirarse y bostezar", "Estelita se estira y bosteza"],
  scratch: ["Rascarse una oreja", "Estelita se rasca una oreja"],
  stick: ["Palito o caracol", "Estelita encontró un palito y juega con él"],
  gulls: ["Correr a las gaviotas", "Estelita corre a las gaviotas"],
  joy_run: ["Correr de alegría", "Estelita corre de alegría"],
  look_far: ["Mirar a lo lejos", "Estelita se queda mirando a lo lejos"],
};

test("C5 (#556): each Por su cuenta button makes Estelita do it on the scene, the Actividad feed tells it, with a screenshot of each", async ({}, testInfo) => {
  test.setTimeout(240_000); // eight whims of 5 to 20 s each, on a machine the parallel suite loads
  await openTool(page, "Estelita y visitas");
  // A free beach first: a visit left by the test before (C6's last one) comes first and ends a whim at once.
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    await expect(stage(page)).toHaveAttribute("data-visit", "");
  });
  for (const [whim, [label, line]] of Object.entries(WHIMS)) {
    const button = page.locator(`#whims button[data-whim="${whim}"]`);
    await expect(button).toContainText(label);
    await sceneStep(page, async () => {
      await button.click();
      await expect(button).toHaveClass(/busy/);
      // She is doing it on the scene: read there first, since the feed's line goes through the controller and,
      // on a loaded machine, can arrive after a short whim (scratch, about 5 s) is already over.
      await expect.poll(async () => (await sceneState(page)).estelita.whim, { timeout: 10_000, intervals: [100, 250] }).toBe(whim);
      await expectActivity(page, new RegExp(escape(line)), 10_000);
    });
    // The shot once she is past its start (in the middle of it, or already done with it).
    await expect.poll(() => sceneEval(page, (id) => {
      const s = (window as any).FM.estelita.sample();
      return s.whim !== id || s.whimPhase !== (window as any).FM.whims.WHIMS[id].phases[0].id;
    }, whim), { timeout: 10_000 }).toBe(true);
    await expect(stage(page)).toHaveAttribute("data-connected", "true");
    await testInfo.attach(`whim-${whim}.png`, { body: await page.locator("#lab-scene").screenshot(), contentType: "image/png" });
  }
});

test("C6: Alguien hacia Estelita walks at her on her row, curves round her asleep and goes on, with screenshots before, beside and after her", async ({}, testInfo) => {
  test.setTimeout(180_000); // she walks to her bed and falls asleep first, then someone walks the beach past her
  const shot = async (name: string) => testInfo.attach(name, { body: await page.locator("#lab-scene").screenshot(), contentType: "image/png" });
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    await openTool(page, "Playa y vida");
    await page.locator("#density").fill("0");
    await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(0);
    expect(Array.isArray((await sceneState(page)).walkers), "the scene's snapshot lists who walks past").toBe(true);
    // Asleep in her bed, on the walkers' lane band: the others go round her (#554).
    await openTool(page, "Estelita y visitas");
    await page.locator('[data-who="estelita"] [data-mode="manual"]').click();
    await page.locator('#states button[data-value="sleeping"]').click();
    await expect(stage(page)).toHaveAttribute("data-estelita", "sleeping", { timeout: 5_000 });
    await expect.poll(async () => (await sceneState(page)).estelita.asleep, { timeout: 90_000 }).toBe(true);
    await openTool(page, "Playa y vida");
    await page.locator("#clear").click();
    await expect.poll(async () => (await sceneState(page)).walkers.length, { timeout: 5_000 }).toBe(0);
    const toward = page.locator("#kinds button", { hasText: "Alguien hacia Estelita" });
    await expect(toward, "the dev center sends someone toward Estelita").toHaveCount(1);
    await toward.click();
    await expectActivity(page, /Pasa alguien caminando/);
    await expect.poll(async () => (await sceneState(page)).walkers.length, { timeout: 5_000 }).toBe(1);
    const first = (await sceneState(page)).walkers[0];
    const her = (await sceneState(page)).estelita;
    // On her row, coming at her.
    expect(Math.abs(first.Z - her.Z), "the walker's row is hers").toBeLessThan(0.3);
    const way = first.dir === 1 ? 0 : Math.PI;
    const shots = { before: false, beside: false, after: false };
    let turned = 0;
    let besideGap = Infinity;
    await expect.poll(async () => {
      const s = await sceneState(page);
      const w = s.walkers.find((x: any) => x.id === first.id);
      // Past her and gone off the frame's edge (her bed is near it) is past too: a loaded machine polls late.
      if (!w) return shots.after || shots.beside ? "past" : "lost";
      const ahead = (s.estelita.X - w.X) * w.dir; // m still to go to her
      turned = Math.max(turned, Math.abs(Math.atan2(Math.sin(w.heading - way), Math.cos(w.heading - way))));
      if (!shots.before && ahead > 3 && w.x > 0 && w.x < 1280) { shots.before = true; await shot("before her"); }
      // Level with her: the first sample that reaches her, however late the poll comes.
      if (!shots.beside && ahead < 0.4 && ahead > -1.5) { shots.beside = true; besideGap = Math.abs(w.Z - s.estelita.Z); await shot("beside her"); }
      else if (shots.beside && !shots.after && ahead < -1.5) { shots.after = true; await shot("after her"); }
      return shots.after ? "past" : `ahead ${ahead.toFixed(2)} m`;
    }, { timeout: 90_000, intervals: [100] }).toBe("past");
    expect(shots.beside, "level with her once").toBe(true);
    expect(besideGap, "beside her, off her row: it went round her").toBeGreaterThan(0.4);
    expect(turned, "its body turned toward the lane round her").toBeGreaterThan(5 * Math.PI / 180);
    // The beach back to its normal density: at 0 nobody comes, and the pier sends everyone home (#576's test, later).
    await page.locator("#density").fill("1");
    await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(1);
  });
  await openTool(page, "Estelita y visitas");
  await page.locator('[data-who="estelita"] [data-mode="auto"]').click();
});

// #589: the tug's stick is a stick held in both mouths. "Tironeo" from the Laboratorio, then, during the pull, the
// stick the scene drew last and the canvas's pixels of that same frame, read in one task of the scene's page.
test("C4: during the tug's pull the stick sits between the two mouths at its fixed length, brown on the sand", async ({}, testInfo) => {
  test.setTimeout(150_000); // the friend walks in, is unclipped, says hello, and both get head to head first
  await openTool(page, "Estelita y visitas");
  const seen = await sceneStep(page, async () => {
    await resetStream(page, stack);
    const button = page.locator("#actions button", { hasText: "Tironeo" });
    await button.click();
    await expect(button).toHaveClass(/busy/);
    // The scene on screen while they play: Chromium stops animating a frame scrolled out of view.
    await page.locator("#lab-scene").scrollIntoViewIfNeeded();
    let frame: any = null;
    const waits: string[] = [];
    await expect.poll(async () => {
      frame = await sceneEval(page, () => {
        const f = (window as any).FM?.debug?.state()?.friend;
        const st = f && f.routine === "tug" ? f.stick : null;
        if (!st || st.mode !== "pull" || st.held !== "between") return { waiting: f ? { phase: f.phase, routine: f.routine, plan: f.plan, stick: f.stick && { held: f.stick.held, mode: f.stick.mode, mouths: f.stick.mouths, ppm: f.stick.ppm } } : null };
        const canvas = document.getElementById("canvas") as HTMLCanvasElement;
        const mid = [Math.round((st.a[0] + st.b[0]) / 2), Math.round((st.a[1] + st.b[1]) / 2)];
        const px = Array.from(canvas.getContext("2d")!.getImageData(mid[0], mid[1], 1, 1).data);
        return { ...st, mid, px };
      });
      if (frame.waiting !== undefined) {
        waits.push(JSON.stringify(frame.waiting));
        return false;
      }
      return true;
    }, { timeout: 120_000, intervals: [100], message: "the tug's pull" }).toBe(true).catch((e) => {
      throw new Error(`${e.message}\nlast: ${waits.slice(-5).join("\n")}`);
    });
    return frame;
  });
  await testInfo.attach("tug-pull.png", { body: await page.frameLocator("#lab-scene").locator("#canvas").screenshot(), contentType: "image/png" });
  const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  // Its length is the stick's 0.7 m at their depth, and each end is at a mouth, within the stick's thickness.
  expect(Math.abs(dist(seen.a, seen.b) - 0.7 * seen.ppm)).toBeLessThanOrEqual(0.05 * 0.7 * seen.ppm);
  expect(dist(seen.a, seen.mouths.her)).toBeLessThanOrEqual(seen.thick);
  expect(dist(seen.b, seen.mouths.friend)).toBeLessThanOrEqual(seen.thick);
  // The pixel at its middle is the stick's brown, not the sand.
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const brown = hex(seen.color);
  const off = Math.max(...brown.map((v: number, i: number) => Math.abs(v - seen.px[i])));
  expect(off, `the stick's middle is rgb(${seen.px.slice(0, 3)}), its colour ${seen.color}`).toBeLessThanOrEqual(24);
});

// #609: nobody is drawn over a person who crouches. A petting visit and walkers sent from the Laboratorio while the
// visitor walks in; the scene's drawn bodies (FM.life.bodies(), no names) are read about every 150 ms while she is
// petted and measured with the scene's own measure (FM.bodySpace.overlaps): no person's box overlaps the crouching
// one's for more than half a second.
test("C7: a petting visit and a walker sent from the Laboratorio: no person is drawn over the one crouching", async () => {
  test.setTimeout(150_000); // the visit walks in, waits for her to lie down and pets her about 9 s
  await openTool(page, "Estelita y visitas");
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    await expect(stage(page)).toHaveAttribute("data-visit", "");
    await page.locator("#visit-name").fill("Dani");
    const pet = page.locator("#visit-kinds button").nth(VISITS.findIndex(([kind]) => kind === "pet"));
    await pet.click();
    await expect(stage(page)).toHaveAttribute("data-visit", "pet:Dani", { timeout: 5_000 });
    await openTool(page, "Playa y vida");
    const walker = page.locator("#kinds button").nth(Object.keys(LIFE).indexOf("person"));
    await expect(walker.locator("b")).toHaveText(LIFE.person[0]);
    await walker.click();
    await expectActivity(page, LIFE.person[1]);
    // The scene samples itself every 150 ms on its own timer (window.__bodies), so no wait here depends on the runner's
    // load: the spec waits on what it measured, the petting seen and then the visit over.
    await sceneEval(page, () => {
      const w = window as any;
      const FM = w.FM;
      const B = FM.bodySpace;
      const seen = { samples: 0, crouched: 0, walkers: 0, longest: 0, worst: "", run: 0, last: performance.now(), ended: false };
      clearInterval(w.__bodiesTimer);
      w.__bodies = seen;
      w.__bodiesTimer = setInterval(() => {
        const people = FM.life.bodies().filter((b: any) => b.kind === "person" && b.sit < 0.5 && b.x > -40 && b.x < 1320);
        const crouching = people.filter((b: any) => b.crouch > B.CROUCHING);
        const over = crouching.flatMap((c: any) => people.filter((o: any) => o.id !== c.id && B.overlaps(c, o)).map((o: any) => `${c.id}/${o.id}`));
        const visit = FM.life.visiting && FM.life.visiting.state;
        const now = performance.now();
        seen.samples++;
        if (crouching.length) seen.crouched++;
        if (crouching.length && people.some((b: any) => b.walking)) seen.walkers++;
        seen.run = over.length ? seen.run + (now - seen.last) : 0;
        if (seen.run > seen.longest) {
          seen.longest = seen.run;
          seen.worst = over.join(", ");
        }
        seen.last = now;
        if (seen.crouched > 10 && (visit === "bye" || visit === "leaving" || !visit)) {
          seen.ended = true;
          clearInterval(w.__bodiesTimer);
        }
      }, 150);
    });
    const measured = () => sceneEval(page, () => (window as any).__bodies);
    // Another walker once she is being petted, so one walks by during it.
    await expect.poll(async () => (await measured()).crouched, { timeout: 60_000 }).toBeGreaterThan(0);
    await walker.click();
    await expect.poll(async () => (await measured()).ended, { timeout: 90_000 }).toBe(true);
    const seen = await measured();
    expect(seen.crouched, `petting seen in ${seen.samples} samples`).toBeGreaterThan(10);
    expect(seen.walkers, "a walker on the beach while she was petted").toBeGreaterThan(0);
    expect(seen.longest, `drawn over the one crouching (${seen.worst})`).toBeLessThanOrEqual(500);
  });
});

// The pier at night (#576): with the hour forced to 22 people fish there; the fisherman button brings one more and the
// catch button gives one of them a bite. The scene's own state shows them fishing, and Actividad tells both lines.
test("C6 (#576): at night the fisherman and catch buttons show people fishing on the pier, and Actividad says both lines", async () => {
  test.setTimeout(150_000); // a walk out along the deck to the spot, then the bite
  expect(await sceneEval(page, () => Boolean((window as any).FM?.pier?.fishermen)), "the pier keeps a list of the people fishing").toBe(true);
  await openTool(page, "Hora y clima");
  const who = page.locator('[data-who="clock"]');
  await who.locator('[data-mode="manual"]').click();
  await page.locator("#hour").fill("22");
  await page.locator("#clock-apply").click();
  await expect.poll(async () => (await sceneState(page)).clock?.hour, { timeout: 5_000 }).toBe(22);
  await expect.poll(async () => (await sceneState(page)).pier?.period, { timeout: 5_000 }).toBe("night");
  await openTool(page, "Playa y vida");
  const labels = await page.locator("#kinds button b").allTextContents();
  const fisherman = page.locator("#kinds button").nth(labels.indexOf("Pescador en el muelle"));
  const bite = page.locator("#kinds button").nth(labels.indexOf("Pique en el muelle"));
  let seen: string[] = []; // Actividad's rows right after it said the fisherman's line
  await sceneStep(page, async () => {
    const before = (await sceneState(page)).pier.count;
    let rows = await activityLines(page);
    await fisherman.click();
    await expect(fisherman).toHaveClass(/busy/);
    await expectActivity(page, /Llega un pescador al muelle/, 5_000, { kind: "fisherman", before: rows });
    seen = await activityLines(page);
    await expect.poll(async () => (await sceneState(page)).pier.count, { timeout: 5_000 }).toBeGreaterThan(before);
    // The pier shows people fishing: walked out to their spots, the line in the water.
    await expect.poll(async () => (await sceneState(page)).pier.fishing, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    rows = await activityLines(page);
    await bite.click();
    await expect(bite).toHaveClass(/busy/);
    await expectActivity(page, /Hay pique en el muelle/, 10_000, { kind: "catch", before: rows });
    const pier = (await sceneState(page)).pier;
    expect(pier.states.some((s: { state: string }) => s.state === "catch" || s.state === "cast")).toBe(true);
  });
  // "Llega un pescador al muelle" was proven right after its click, and is not read again: Actividad keeps its latest 6
  // rows only. Six other hours of the night set by hand, each a row of its own, push out every row it had then (#646).
  await openTool(page, "Hora y clima");
  for (const hour of [23, 0, 1, 2, 3, 4]) {
    await sceneStep(page, async () => {
      await page.locator("#hour").fill(String(hour));
      await page.locator("#clock-apply").click();
      await expectActivity(page, new RegExp(`Reloj: forzado a las ${hour}:00`));
    });
  }
  const last = await activityLines(page);
  expect(seen.length, "the rows with the fisherman's line").toBeGreaterThan(0);
  expect(last.filter((row) => seen.includes(row)), "none of the rows from then is left").toEqual([]);
  // The radio's clock back to the real hour.
  await who.locator('[data-mode="auto"]').click();
  await expect.poll(async () => (await sceneState(page)).clock?.hour, { timeout: 5_000 }).toBeNull();
});

// #606: a friend's game looked frozen on air. Started from the Laboratorio (Luchita's button, and bows through the
// command its routine buttons send, which has no button of its own), the dogs are at different places in two frames
// taken during a lunge or a shift.
test("C5: wrestle and bows started from the Laboratorio show the dogs at different places in two frames of the game", async () => {
  test.setTimeout(150_000); // the friend walks in and says hello before the first game
  await openTool(page, "Estelita y visitas");
  await sceneStep(page, async () => {
    await resetStream(page, stack);
    for (const routine of ["wrestle", "bows"]) {
      if (routine === "wrestle") {
        const button = page.locator("#actions button", { hasText: "Luchita" });
        await button.click();
        await expect(button).toHaveClass(/busy/);
      } else {
        const res = await stack.post("/api/dev", { command: "friend_routine", routine });
        expect(res.status).toBeLessThan(300);
      }
      await expect.poll(async () => { const f = (await sceneState(page)).friend; return f && f.phase === "play" ? f.routine : null; }, { timeout: 60_000 }).toBe(routine);
      // Frames every half second for up to 7 s (two lunge cycles of bows, more than a shift of wrestle), while the game
      // lasts, until two of them show a dog at places more than 6 px apart.
      const shots: { her: [number, number]; friend: [number, number] }[] = [];
      const apart = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      let moved = 0;
      await expect.poll(async () => {
        const s = await sceneState(page);
        if (s.friend && s.friend.routine === routine && Number.isFinite(s.friend.x)) shots.push({ her: [s.estelita.x, s.estelita.y], friend: [s.friend.x, s.friend.y] });
        for (const a of shots) for (const b of shots) moved = Math.max(moved, apart(a.her, b.her), apart(a.friend, b.friend));
        return moved;
      }, { timeout: 7_000, intervals: [500] }).toBeGreaterThan(6);
      expect(shots.length, `${routine}: frames of the game`).toBeGreaterThan(1);
    }
  });
});

// #611: a friend's rest read as a frozen scene on air. Started from the Laboratorio's "Descanso", the dogs and the
// owner keep moving: two captures of the pose signature the scene reports (FM.debug.state().friend.pose), 4 s apart,
// differ by a visible movement of a dog's body, head, ear, tail or paw, or of the owner's place, facing, crouch or
// gesture.
test("C6: Descanso starts a rest with the friend, and the dogs' or the owner's pose differs 4 s apart", async () => {
  await openTool(page, "Estelita y visitas");
  const button = page.locator("#actions button", { hasText: "Descanso" });
  await expect(button).toBeVisible();
  const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  const dogMoved = (a: any, b: any) =>
    Math.hypot(b.x - a.x, b.y - a.y) > 2 || turn(a.heading, b.heading) > 0.12 || turn(a.head, b.head) > 0.12 || Math.abs(b.ears[0] - a.ears[0]) > 0.15
    || Math.abs(b.ears[1] - a.ears[1]) > 0.15 || Math.abs(b.tail - a.tail) > 0.15 || Math.abs(b.paw - a.paw) > 4 || Math.abs(b.roll - a.roll) > 0.12
    || (b.fidget !== null && b.fidget !== a.fidget) || b.still !== a.still;
  const ownerMoved = (a: any, b: any) =>
    Math.hypot(b.x - a.x, b.y - a.y) > 4 || turn(a.face, b.face) > 0.3 || Math.abs(b.crouch - a.crouch) > 0.2 || b.gesture !== a.gesture;
  await sceneStep(page, async () => {
    await button.click();
    await expect(button).toHaveClass(/busy/);
    // A friend comes for it (or the one on the beach rests now): the rest starts, with its pose signature.
    await expect.poll(async () => { const f = (await sceneState(page)).friend; return f ? `${f.phase}:${f.routine}:${Boolean(f.pose)}` : "none"; }, { timeout: 45_000 }).toBe("play:rest:true");
    const first = (await sceneState(page)).friend;
    const at = Date.now();
    // The second capture once 4 s have passed (polled, never a fixed wait), judged once: what moved, or why not.
    let verdict: string | null = null;
    await expect.poll(async () => {
      if (verdict === null && Date.now() - at >= 4_000) {
        const second = (await sceneState(page)).friend;
        if (!second || second.routine !== "rest") verdict = `not resting 4 s later: ${second ? second.routine : "no friend"}`;
        else {
          const moved = dogMoved(first.pose.her, second.pose.her) || dogMoved(first.pose.friend, second.pose.friend) || ownerMoved(first.pose.owner, second.pose.owner);
          verdict = moved ? "moved" : `no visible change in 4 s: ${JSON.stringify({ first: first.pose, second: second.pose })}`;
        }
      }
      return verdict ?? "waiting";
    }, { timeout: 15_000, intervals: [250] }).toBe("moved");
  });
  // The friend goes home, so the next tests start on an empty beach.
  await openTool(page, "Playa y vida");
  await page.locator("#clear").click();
  await expect.poll(async () => (await sceneState(page)).friend, { timeout: 5_000 }).toBeNull();
});

// #618, #631: in the simulated rain a visit takes her out from under the umbrella, its visitor in a hood; a storm
// that starts then lets the visit end before she goes back, and in the storm the next visit takes her out again. Read
// from what the scene says (FM.life), never pixels.
test("#618, #631: in the simulated rain a visit takes Estelita out with the visitor in a hood, and in a storm she still goes out", async () => {
  test.setTimeout(240_000);
  const beach = () => sceneEval(page, () => {
    const life = (window as any).FM?.life;
    return life ? { outing: life.outingState, visiting: life.visiting } : null;
  });
  await openTool(page, "Hora y clima");
  const who = page.locator('[data-who="weather"]');
  try {
    await sceneStep(page, async () => {
      await resetStream(page, stack);
      await page.locator("#w-rain").fill("2");
      await expect(stage(page)).toHaveAttribute("data-weather", "lluvia", { timeout: 5_000 });
      await openTool(page, "Estelita y visitas");
      await page.locator("#visit-name").fill("Ana");
      await page.locator("#visit-kinds button").nth(VISITS.findIndex(([kind]) => kind === "greet")).click();
      // She goes out at once for the visit, and the visitor comes in a hood.
      await expect.poll(async () => (await beach())?.outing?.open, { timeout: 10_000 }).toBe(true);
      await expect.poll(async () => (await beach())?.visiting?.hood, { timeout: 10_000 }).toBe(true);
      // A storm starts: the visit under way gets to its end, then the outing closes and she goes back (#631).
      const since = (await beach())?.outing?.since;
      await openTool(page, "Hora y clima");
      await page.locator("#w-storm").check();
      await expect(stage(page)).toHaveAttribute("data-weather", "tormenta", { timeout: 5_000 });
      expect((await beach())?.visiting, "the visit goes on in the storm").toBeTruthy();
      await expect.poll(async () => (await beach())?.outing?.open, { timeout: 60_000 }).toBe(false);
      // In the storm a visit takes her out again once she has rested (REST_MS) under the umbrella.
      await openTool(page, "Estelita y visitas");
      await page.locator("#visit-name").fill("Beto");
      await page.locator("#visit-kinds button").nth(VISITS.findIndex(([kind]) => kind === "greet")).click();
      await expect.poll(async () => { const o = (await beach())?.outing; return Boolean(o?.open && o.since !== since); }, { timeout: 60_000 }).toBe(true);
      await expect.poll(async () => (await beach())?.visiting?.hood, { timeout: 10_000 }).toBe(true);
    });
  } finally {
    await openTool(page, "Hora y clima");
    await who.locator('[data-mode="auto"]').click();
  }
});
