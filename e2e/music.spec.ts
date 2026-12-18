// The music engine in a real Chromium (#462): the scene on a development stack as it runs on air (its own page at
// 1280×720), driven from Laboratorio's controls, with the music bus's level read in the scene's page every 250 ms
// (FM.devProbe, development only, e2e/helpers/music-probe.ts) and its instruments from the music_state reports it
// sends. Laboratorio's own preview of the scene is left blank: a second scene on the same machine would take the
// audio thread's time the on-air one needs (a 2-core runner then starts tracks late and rebuilds), and every scene
// gets the same commands from the controller.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openTool } from "./helpers/lab";
import { catalog, namesPresetInstruments, newTrackSounded, pageNow, presetInstruments, probe, readSamples, startSampler, watchMusicStates, type Instruments } from "./helpers/music-probe";

let stack: Stack;
let scene: Page;
let lab: Page;
let reports: any[];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  stack = await startStack("development");
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  reports = watchMusicStates(scene);
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
  await startSampler(scene.mainFrame());
  // The page's first render-load probe (scene/main.js PROBE_FIRST_MS, 30 s after it loads) renders offline on the
  // same CPU: it is done before anything is measured (the next one comes 10 minutes later).
  await expect.poll(() => reports.some((r) => typeof r.load === "number"), { timeout: 60_000 }).toBe(true);
  // A watchdog's reload starts the page over: the sampler with it.
  scene.on("load", () => void startSampler(scene.mainFrame()).catch(() => {}));
  lab = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await lab.route(`${new URL(stack.sceneUrl).origin}/**`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>preview off</title>" }));
  await lab.goto(`${stack.controlUrl}/#/laboratorio`);
  await openTool(lab, "Música");
});

test.afterAll(async () => {
  await lab?.close();
  await scene?.close();
  await stack?.stop();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

// Where a change starts: the reports so far and the scene page's clock.
async function mark() {
  return { reports: reports.length, at: await pageNow(scene.mainFrame()) };
}

// Within 5 s of the change: the new track above silence once it has played (the in-page sampler) and a music_state
// for the genre (and style) that names the preset's instruments.
async function expectSounds(from: { reports: number; at: number }, genre: string, style: string | null, lists: Instruments) {
  const frame = scene.mainFrame();
  const label = style ? `${genre}/${style}` : genre;
  await expect
    .poll(
      async () => {
        const samples = await readSamples(frame, from.at);
        const { silentDb } = await probe(frame);
        const named = reports.slice(from.reports).filter((r) => r.genre === genre && (!style || r.style === style));
        const fits = named.some((r) => namesPresetInstruments(r.instruments, lists));
        // The genre's first style is what the genre alone asks for: the scene may hold no style for it.
        const heard = newTrackSounded(samples, silentDb, genre, style === (catalog().styles[genre] ?? [])[0] ? null : style);
        if (heard && fits) return "sounds";
        const last = reports.at(-1);
        return `${label}: heard ${heard}, levels ${samples.map((s) => `${Math.round(s.db)}/${s.played}`).join(" ")}, instruments ${JSON.stringify(named.at(-1)?.instruments ?? null)}, last report ${JSON.stringify({ ...last, scene: undefined })}`;
      },
      { message: label, timeout: 5_000, intervals: [250] },
    )
    .toBe("sounds");
  await scene.waitForTimeout(HOLD_MS);
}
const HOLD_MS = 6_000;

const who = () => lab.locator('[data-who="music"]');

async function byHand() {
  await who().locator('[data-mode="manual"]').click();
  await expect(who().locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await stack.hello()).sceneState?.music?.manual, { timeout: 5_000 }).toBe(true);
}

async function automatic() {
  await who().locator('[data-mode="auto"]').click();
  await expect.poll(async () => (await stack.hello()).sceneState?.music?.manual, { timeout: 5_000 }).toBe(false);
}

// Laboratorio's "Empezar transmisión nueva" (two clicks): round 1 again, with no music hold.
async function freshStream() {
  const reset = lab.locator("#reset");
  await reset.click();
  await expect(reset).toHaveText(/Seguro/);
  await reset.click();
  await expect(reset).toHaveText("Empezar transmisión nueva");
  const at = await pageNow(scene.mainFrame());
  await expect.poll(async () => (await stack.hello()).reports.length, { timeout: 5_000 }).toBe(0);
  // The fresh stream's first track plays before the vote: a change measured from a track that never started says
  // nothing about the change.
  await expect.poll(async () => { const last = (await readSamples(scene.mainFrame(), at)).at(-1); return Boolean(last && last.played > 0 && last.db > -70); }, { timeout: 20_000 }).toBe(true);
}

// One viewer's vote through Laboratorio's emulated chat, in the controller's chat before it returns.
async function vote(author: string, text: string) {
  await lab.locator("#author").fill(author);
  await lab.locator("#text").fill(text);
  await lab.locator("#composer").getByRole("button", { name: "Enviar" }).click();
  await expect.poll(async () => (await stack.hello()).history.some((m: any) => m.author === author && m.text === text), { timeout: 5_000 }).toBe(true);
}

test("C1: every genre chosen by hand and every style voted in Laboratorio sounds within 5 s, and music_state names the preset's instruments", async () => {
  test.setTimeout(400_000);
  const { genres, styles } = catalog();
  // The genres by their A mano chips.
  await byHand();
  for (const genre of genres) {
    const from = await mark();
    await lab.locator(`#genres button[data-value="${genre}"]`).click();
    await expectSounds(from, genre, null, presetInstruments(genre, (styles[genre] ?? [])[0]));
  }
  // The styles through the emulated chat: one vote each, then the block ends now. A new genre or style holds 3
  // minutes (controller/decide.ts HOLD_MINUTES), so each style starts on a fresh stream ("Empezar transmisión
  // nueva": new rounds, the settings kept).
  await automatic();
  for (const [genre, list] of Object.entries(styles)) {
    for (const style of list) {
      await freshStream();
      await vote(`@estilo_${style}`, `pongan ${genre} ${style}`);
      const from = await mark();
      await lab.getByRole("button", { name: "Fin de bloque ahora" }).click();
      await expectSounds(from, genre, style, presetInstruments(genre, style));
    }
  }
});
