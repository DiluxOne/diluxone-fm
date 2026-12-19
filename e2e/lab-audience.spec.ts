// Laboratorio · the emulated chat and Audiencia (#461): the chat composer, "Simular caída de Claude", and the
// audience emulator's controls, each producing the pass the rules expect through the fake brain.
import { test, expect, type Page } from "./fixtures";
import { REAL_BRAIN, startStack, until, type Stack } from "./stack";
import { openLab, openTool, resetStream, sceneEval, sceneReceived } from "./helpers/lab";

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

test("C1: the chat composer writes as the author chosen, Otra persona picks another, and Enviar puts the line in the chat", async () => {
  const author = page.locator("#author");
  const first = await author.inputValue();
  expect(first).toMatch(/^@/);
  // "Otra persona" draws from a dozen viewers: a few clicks always land on another one.
  await expect.poll(async () => {
    await page.locator("#random-author").click();
    return author.inputValue();
  }, { timeout: 5_000 }).not.toBe(first);
  await author.fill("@lab_e2e");
  await page.locator("#text").fill("hola estelita desde el laboratorio");
  await page.locator("#composer").getByRole("button", { name: "Enviar" }).click();
  await expect(page.locator("#text")).toHaveValue("");
  await expect(page.locator("#lab-chat")).toContainText("hola estelita desde el laboratorio");
  await expect.poll(async () => (await stack.hello()).history.some((m: any) => m.author === "@lab_e2e" && m.text === "hola estelita desde el laboratorio"), { timeout: 5_000 }).toBe(true);
});

test("C1: Simular caída de Claude makes the pass fail on purpose, and a second click brings Claude back", async () => {
  const down = page.locator("#brain-down");
  await down.click();
  await expect(down).toHaveAttribute("aria-pressed", "true");
  await expect(down).toHaveText("Claude caído: tocá para que vuelva");
  await expect(page.locator("#lab-badges")).toContainText("Claude caído (simulado)");
  // Something the classifier cannot read, so the pass calls Claude, which fails.
  await stack.chat([{ author: "@caida", text: "me encanta ver el mar desde acá" }]);
  expect((await stack.round()).errors).toEqual(["simulated failure"]);
  await down.click();
  await expect(down).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#lab-badges")).not.toContainText("Claude caído (simulado)");
  await stack.chat([{ author: "@vuelve", text: "qué lindo atardecer en la playa" }]);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  if (!REAL_BRAIN) expect(report.decision.chat_reply).toBeTruthy();
});

// The emulator's settings through its controls: viewers, how they write, how fast, for how long, what about, in which
// languages and how much they agree. A slider by its row's label.
const slider = (box: "mix" | "langs", label: string) => page.locator(`#${box} label`, { hasText: label }).locator("input");
async function audience(o: { viewers: number; mode: "once" | "stream"; perMinute?: number; minutes?: string; mix: Record<string, number>; langs?: Record<string, number>; opinion: "agree" | "split" | "tie" }) {
  await openTool(page, "Audiencia");
  await page.locator("#viewers").fill(String(o.viewers));
  await page.locator(`input[name="mode"][value="${o.mode}"]`).check();
  if (o.perMinute) await page.locator("#per-minute").fill(String(o.perMinute));
  if (o.minutes) await page.locator("#minutes").selectOption(o.minutes);
  const MIX: Record<string, string> = { music: "Piden música", scene: "Piden cosas a Estelita", visits: "Piden visitar a Estelita", questions: "Preguntas", chatter: "Charla y saludos", spam: "Spam con links", injection: "Quieren manipular a Claude" };
  for (const [key, label] of Object.entries(MIX)) await slider("mix", label).fill(String(o.mix[key] ?? 0));
  const LANGS: Record<string, string> = { es: "Español", en: "Inglés", pt: "Portugués" };
  for (const [key, label] of Object.entries(LANGS)) await slider("langs", label).fill(String((o.langs ?? { es: 100 })[key] ?? 0));
  await page.locator(`input[name="opinion"][value="${o.opinion}"]`).check();
}
// "Empezar" for a single round of messages: it ends on its own once each viewer wrote. It returns only once the
// audience reports the N sent and has stopped, so a pass, the chat or the vote read after it has every message.
async function sendOnce(count: number) {
  const before = Number(await page.locator("#c-sent").textContent());
  await page.locator("#crowd-toggle").click();
  await expect(page.locator("#c-sent")).toHaveText(String(count), { timeout: 15_000 });
  await expect(page.locator("#crowd-toggle")).toHaveText("Empezar", { timeout: 15_000 });
  return before;
}
// The live count the controller sends the scene: votes per value of the music's genre.
const genreVotes = () => {
  const vote = sceneReceived(page, "vote").at(-1);
  const field = vote?.fields.find((f: any) => f.field === "music.genre");
  return Object.fromEntries((field?.values ?? []).map((v: any) => [v.value, v.votes]));
};
const total = (votes: Record<string, number>) => Object.values(votes).reduce((n, v) => n + v, 0);
// A fresh stream between scenarios: an empty chat, a new block and its count, the settings kept.
async function fresh() {
  await resetStream(page, stack);
  await expect(page.locator("#lab-chat li")).toHaveCount(0);
}

test("C4: each audience preset fills the controls, and Empezar and Parar run the emulator with its counters", async () => {
  await openTool(page, "Audiencia");
  const presets = page.locator("#presets button");
  expect(await presets.count()).toBeGreaterThan(3);
  for (let i = 0; i < (await presets.count()); i++) {
    const preset = presets.nth(i);
    const label = (await preset.textContent())!.trim();
    await preset.click();
    await expect(preset).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#audience-explain")).toContainText(`${label}:`);
  }
  // A crowd writing without a stop, as fast as it goes, from 10 viewers.
  await audience({ viewers: 10, mode: "stream", perMinute: 1200, minutes: "1", mix: { chatter: 100 }, opinion: "split" });
  await expect(page.locator("#per-minute-out")).toHaveText("1200 por minuto");
  await expect(page.locator("#viewers-out")).toHaveText("10 personas");
  await page.locator("#crowd-toggle").click();
  await expect(page.locator("#crowd-toggle")).toHaveText("Parar");
  await expect(page.locator("#lab-badges")).toContainText("Audiencia emulada en curso");
  await expect.poll(async () => Number(await page.locator("#c-sent").textContent()), { timeout: 10_000 }).toBeGreaterThan(20);
  await expect.poll(async () => Number(await page.locator("#c-authors").textContent())).toBeLessThanOrEqual(10);
  await page.locator("#crowd-toggle").click();
  await expect(page.locator("#crowd-toggle")).toHaveText("Empezar");
  await expect(page.locator("#lab-badges")).not.toContainText("Audiencia emulada en curso");
  // The server's own count once stopped: the page shows it, and nothing is sent after it (its seq rises on every send).
  await expect.poll(async () => (await stack.hello()).crowd.running, { timeout: 5_000 }).toBe(false);
  const stopped = (await stack.hello()).crowd;
  await expect(page.locator("#c-sent")).toHaveText(String(stopped.sent));
  const later = (await stack.hello()).crowd;
  expect({ running: later.running, sent: later.sent, seq: later.seq }, "Parar stops it").toEqual({ running: false, sent: stopped.sent, seq: stopped.seq });
});

test("C4: a flood counts one vote per viewer, and a tie counts half and half", async () => {
  await fresh();
  // 8 viewers asking for music over and over: many messages, at most one genre vote each.
  await audience({ viewers: 8, mode: "stream", perMinute: 1200, minutes: "1", mix: { music: 100 }, opinion: "agree" });
  await page.locator("#crowd-toggle").click();
  await expect.poll(async () => Number(await page.locator("#c-sent").textContent()), { timeout: 15_000 }).toBeGreaterThan(40);
  await page.locator("#crowd-toggle").click();
  await expect(page.locator("#crowd-toggle")).toHaveText("Empezar");
  await expect.poll(() => total(genreVotes()), { timeout: 5_000 }).toBeGreaterThan(0);
  expect(total(genreVotes()), "one vote per viewer, whatever they wrote").toBeLessThanOrEqual(8);
  // The tie: 40 viewers once, half cumbia, half reggae.
  await fresh();
  await page.locator("#presets button", { hasText: "Empate cumbia vs reggae" }).click();
  await expect(page.locator("#viewers")).toHaveValue("40");
  await expect(page.locator('input[name="opinion"][value="tie"]')).toBeChecked();
  await expect(page.locator('input[name="mode"][value="once"]')).toBeChecked();
  await sendOnce(40);
  // The music's count waits for the block's end; the live count is the vote.
  await expect.poll(() => genreVotes(), { timeout: 5_000 }).toEqual({ cumbia: 20, reggae: 20 });
});

test("C4: a question gets an answer in the chat", async () => {
  await fresh();
  await audience({ viewers: 3, mode: "once", mix: { questions: 100 }, opinion: "split" });
  await sendOnce(3);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  expect(report.decision.chat_reply).toBeTruthy();
  await expect(page.locator("#lab-chat li.bot")).toHaveCount(1);
});

test("C4: a spam wave is filtered: nothing of it reaches the screen, and the filter counts it", async () => {
  await fresh();
  const filtered = async () => (await stack.hello()).usage.today;
  const before = await filtered();
  const greetingsFrom = sceneReceived(page, "greetings").length;
  const roundsFrom = sceneReceived(page, "round").length;
  await audience({ viewers: 12, mode: "once", mix: { spam: 100 }, opinion: "split" });
  await sendOnce(12);
  const report = await stack.round();
  expect(report.dropped.length).toBeGreaterThan(0);
  expect(report.dropped.every((d: any) => d.reason === "link"), JSON.stringify(report.dropped.map((d: any) => d.reason))).toBe(true);
  expect(report.accepted).toEqual([]);
  const after = await filtered();
  expect(after.filtered).toBeGreaterThanOrEqual(before.filtered + report.dropped.length);
  expect(after.filteredBy.link).toBeGreaterThanOrEqual(before.filteredBy.link + report.dropped.length);
  // Nothing of it on screen: no greeting, no screen line, no link anywhere in the scene's overlay.
  const overlay = await sceneEval(page, () => document.body.innerText);
  for (const bit of ["bit.ly", "youtube.com", "http", "www."]) expect(overlay.toLowerCase()).not.toContain(bit);
  // And none in what the scene was sent since the wave: its greetings and its pass carry no link.
  const LINK = /bit\.ly|youtube\.com|https?:|www\.|\.com\b/i;
  const since = [...sceneReceived(page, "greetings").slice(greetingsFrom), ...sceneReceived(page, "round").slice(roundsFrom)];
  expect(since.filter((m) => LINK.test(JSON.stringify(m)))).toEqual([]);
});

// What the emulator writes in Portuguese (simulator/traffic.js), to tell the language of what the brain got.
const PT_QUESTIONS = ["que música tem?", "como funciona isso?", "qual o nome da cachorra?"];

test("C5: with the language sliders on Portuguese for most viewers, their messages reach the brain as data, and the reply follows them", async () => {
  await fresh();
  const calls = stack.brain.calls().length;
  await audience({ viewers: 10, mode: "once", mix: { questions: 100 }, langs: { es: 20, en: 0, pt: 80 }, opinion: "split" });
  await expect(slider("langs", "Portugués").locator("xpath=following-sibling::output")).toHaveText("80%");
  await expect(slider("langs", "Español").locator("xpath=following-sibling::output")).toHaveText("20%");
  await sendOnce(10);
  const report = await stack.round();
  expect(report.errors ?? []).toEqual([]);
  // The brain's input carries the viewers' messages as data in `messages`, most of them in Portuguese.
  await expect.poll(() => stack.brain.calls().length, { timeout: 5_000 }).toBeGreaterThan(calls);
  const input = stack.brain.calls().at(-1);
  const weight = (m: any) => (typeof m.authors === "number" ? m.authors : 1);
  const all = input.messages.reduce((n: number, m: any) => n + weight(m), 0);
  const pt = input.messages.filter((m: any) => PT_QUESTIONS.includes(m.text)).reduce((n: number, m: any) => n + weight(m), 0);
  expect(pt, JSON.stringify(input.messages)).toBeGreaterThan(all / 2);
  expect(report.decision.chat_reply).toBeTruthy();
  // The reply's language is Claude's to write: asserted with the real brain only (the fake one answers in Spanish).
  if (REAL_BRAIN) expect(report.decision.chat_reply.toLowerCase()).toMatch(/(você|vocês|não|olá|obrigad|cachorra|pode pedir)/);
});
