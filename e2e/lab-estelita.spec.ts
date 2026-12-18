// Laboratorio · Estelita y visitas, Playa y vida (#461): every button gives visible feedback (its busy label and an
// Actividad line) and its effect reaches the scene, read from what the scene says (#stage, FM.debug), never pixels.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { activityLines, expectActivity, openLab, openTool, sceneState, stage } from "./helpers/lab";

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
    await button.click();
    await expect(button).toHaveClass(/busy/);
    // The line comes from the scene itself: she did it, or got up to do it.
    await expectActivity(page, new RegExp(`Estelita (${escape(now)}|.*(se levanta|se despierta) y ${escape(then)})`));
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
    await button.click();
    await expect(button).toHaveClass(/busy/);
    await expect.poll(async () => (await sceneState(page)).friend !== null, { timeout: 5_000 }).toBe(true);
    if (routine === "chase") await expectActivity(page, games.chase[1]);
    else await expect.poll(async () => { const f = (await sceneState(page)).friend; return f.routine === routine || f.plan.includes(routine); }, { timeout: 5_000 }).toBe(true);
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
    await button.click();
    await expect(button).toHaveClass(/busy/);
    await expectActivity(page, line);
  }
  // Nobody walks by on their own, then a lot.
  await page.locator("#density").fill("0");
  await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(0);
  await page.locator("#density").fill("2");
  await expect.poll(async () => (await sceneState(page)).density, { timeout: 5_000 }).toBe(2);
  await page.locator("#waves").fill("0.9");
  await expect(stage(page)).toHaveAttribute("data-waves", "0.9", { timeout: 5_000 });
  await page.locator("#clear").click();
  await expect.poll(async () => (await sceneState(page)).friend, { timeout: 5_000 }).toBeNull();
  await expect.poll(async () => (await activityLines(page))[0], { timeout: 5_000 }).toMatch(/Se despejó la playa/);
});

// The visit buttons, in the dev center's order, and what each one's arrival says in Actividad.
const VISITS: [string, string, string, (name: string) => RegExp][] = [
  ["greet", "Saludar", "Ana", (n) => new RegExp(`${n} entra a la playa para saludarla`)],
  ["play", "Jugar", "Beto", (n) => new RegExp(`${n} entra a la playa para jugar con ella`)],
  ["treat", "Darle un premio", "Caro", (n) => new RegExp(`${n} entra a la playa para darle un premio`)],
  ["pet", "Acariciar", "Dani", (n) => new RegExp(`${n} entra a la playa para acariciarla`)],
  ["play_friend", "Traer un perro amigo", "Eli", () => /Llega .+ a jugar con Estelita/],
];

test("C1: each visit kind shows its busy label and an Actividad line, and its visitor reaches the scene within 5 s", async () => {
  await openTool(page, "Estelita y visitas");
  const buttons = page.locator("#visit-kinds button");
  await expect(buttons).toHaveCount(VISITS.length);
  for (const [i, [kind, label, name, line]] of VISITS.entries()) {
    // A fresh stream each time: the beach is free, so the visitor walks in now rather than after the one before.
    await stack.post("/api/reset");
    await expect(stage(page)).toHaveAttribute("data-visit", "");
    await page.locator("#visit-name").fill(name);
    const button = buttons.nth(i);
    await expect(button.locator("b")).toHaveText(label);
    await button.click();
    await expect(button).toHaveClass(/busy/);
    await expect(stage(page)).toHaveAttribute("data-visit", `${kind}:${name}`, { timeout: 5_000 });
    await expectActivity(page, line(name));
  }
});
