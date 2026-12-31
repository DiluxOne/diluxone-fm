// The music engine in a real Chromium (#462): the scene on a development stack as it runs on air (its own page at
// 1280×720), driven from Laboratorio's controls, with the music bus's level read in the scene's page every 250 ms
// (FM.devProbe, development only, e2e/helpers/music-probe.ts) and its instruments from the music_state reports it
// sends. Laboratorio's own preview of the scene is left blank: a second scene on the same machine would take the
// audio thread's time the on-air one needs (a 2-core runner then starts tracks late and rebuilds), and every scene
// gets the same commands from the controller.
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { openTool } from "./helpers/lab";
import { catalog, longestSilence, namesPresetInstruments, newTrackSounded, pageNow, presetInstruments, probe, readSamples, startSampler, watchMusicStates, type Instruments } from "./helpers/music-probe";
import { CLOCK_WAIT_MS, keepsUp, slowClockReason } from "./helpers/slow-clock.mts";
import { othersLeft } from "./helpers/others-running";

// How long it waits for the run's other tests to end before it measures anyway (the clock's own wait comes after).
const OTHERS_WAIT_MS = 10 * 60_000;

let stack: Stack;
let scene: Page;
let lab: Page;
let reports: any[];

test.describe.configure({ mode: "serial" });

// The limits below are wall-clock, so nothing is measured until the page's audio clock keeps up with real time. When it
// never does within CLOCK_WAIT_MS, the reason to skip (the maintainer's answer on #462); null otherwise.
async function tooSlow(): Promise<string | null> {
  const from = reports.length;
  const deadline = Date.now() + CLOCK_WAIT_MS;
  while (!keepsUp(reports.slice(from)) && Date.now() < deadline) await scene.waitForTimeout(500);
  return slowClockReason(reports.slice(from));
}

test.beforeAll(async ({ browser }) => {
  // The other workers' last specs, then the stack, the first load probe and the clock's wait (60 s at most each).
  test.setTimeout(OTHERS_WAIT_MS + 240_000);
  const alone = Date.now() + OTHERS_WAIT_MS;
  while (othersLeft() > 0 && Date.now() < alone) await new Promise((r) => setTimeout(r, 1_000));
  stack = await startStack("development");
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  reports = watchMusicStates(scene);
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
  await startSampler(scene.mainFrame());
  // The page's first render-load probe (scene/main.js PROBE_FIRST_MS, 30 s after it loads) renders offline on the
  // same CPU: it is done before anything is measured (the next one comes 10 minutes later).
  await expect.poll(() => reports.some((r) => typeof r.load === "number"), { timeout: 60_000 }).toBe(true);
  const slow = await tooSlow();
  test.skip(slow !== null, slow ?? "");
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
const FRESH_RUNNER_GENRE = "bossa";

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
  // The track heard may still be the one before the reset, with the fresh stream's first track coming in at its next
  // bar: held like any change, so the vote's track never waits on a track that is itself arriving.
  await scene.waitForTimeout(HOLD_MS);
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

// Holds the change until the new track sounds (the in-page sampler), then HOLD_MS more.
async function untilSounds(at: number, genre: string, style: string | null = null) {
  const frame = scene.mainFrame();
  await expect.poll(async () => newTrackSounded(await readSamples(frame, at), (await probe(frame)).silentDb, genre, style), { message: genre, timeout: 15_000 }).toBe(true);
  await scene.waitForTimeout(HOLD_MS);
}

// The longest silence the sampler read since `at`, with its levels for the message.
async function silenceSince(at: number) {
  const samples = await readSamples(scene.mainFrame(), at);
  const { silentDb } = await probe(scene.mainFrame());
  const ms = longestSilence(samples, silentDb);
  // Where it was, for the message: the readings around the longest run.
  let where = "";
  for (let i = 0, from = -1; i < samples.length; i++) {
    if (samples[i].db <= silentDb && from < 0) from = i;
    if ((samples[i].db > silentDb || i === samples.length - 1) && from >= 0) {
      if (samples[i].at - samples[from].at === ms) where = samples.slice(Math.max(0, from - 8), i + 4).map((s) => `${s.genre}:${Math.round(s.db)}/${s.played}`).join(" ");
      from = -1;
    }
  }
  return { ms, readings: samples.length, where };
}

// The leaving track keeps its level until the arriving one's first bar and fades out over it (scene/music.js play).
test("C2: a chain of block changes through every genre and back, and one through a real block end, never leaves the bus silent over 1 s", async () => {
  test.setTimeout(300_000);
  const { genres } = catalog();
  await byHand();
  // Each genre once as the one leaving and once as the one arriving: the chain starts from the last one and closes
  // back on it.
  await lab.locator(`#genres button[data-value="${genres.at(-1)}"]`).click();
  await untilSounds(await pageNow(scene.mainFrame()), genres.at(-1)!);
  const chain = await pageNow(scene.mainFrame());
  for (const genre of [...genres]) {
    const at = await pageNow(scene.mainFrame());
    await lab.locator(`#genres button[data-value="${genre}"]`).click();
    await untilSounds(at, genre);
  }
  const chained = await silenceSince(chain);
  expect(chained.readings, "the sampler read the whole chain").toBeGreaterThan(genres.length * 20);
  expect(chained.ms, `the longest silence across the chain (ms): ${chained.where}`).toBeLessThanOrEqual(1_000);
  // A real block end: the vote counted in code, then "Fin de bloque ahora", on a fresh stream (no music hold).
  await automatic();
  await freshStream();
  const playing = (await scene.mainFrame().evaluate(() => (window as any).FM.devProbe.genre())).genre;
  // Neither the genre the scene plays nor the one a fresh round runner starts on (controller/round.ts `music`, bossa,
  // while the scene's autopilot plays its own): a vote for that one is "already so" and changes nothing.
  const next = genres.find((g) => g !== playing && g !== FRESH_RUNNER_GENRE)!;
  await vote("@cambio_de_bloque", `pongan ${next}`);
  const at = await pageNow(scene.mainFrame());
  await lab.getByRole("button", { name: "Fin de bloque ahora" }).click();
  await untilSounds(at, next);
  expect((await silenceSince(at)).ms, "the longest silence across the block's end (ms)").toBeLessThanOrEqual(1_000);
});

// A rebuild builds the new context while the old one keeps playing, then switches over (scene/music.js rebuild).
test("C3: an Audio quality change rebuilds the music on a new context without the bus silent over 2 s", async () => {
  test.setTimeout(180_000);
  await byHand();
  await lab.locator('#genres button[data-value="jazz"]').click();
  await untilSounds(await pageNow(scene.mainFrame()), "jazz");
  const contextOf = () => scene.mainFrame().evaluate(() => { const w = window as any; w.__fmContexts = w.__fmContexts || new WeakMap(); const c = w.Tone.getContext().rawContext; if (!w.__fmContexts.has(c)) w.__fmContexts.set(c, ++w.__fmContextCount || (w.__fmContextCount = 1)); return { id: w.__fmContexts.get(c), rate: c.sampleRate }; });
  // Administración › Música › Calidad de audio (#526 moved it there from Claude), on the same control page.
  const admin = lab;
  await admin.goto(`${stack.controlUrl}/#/musica`);
  for (const rate of [24000, 44100]) {
    const before = await contextOf();
    const at = await pageNow(scene.mainFrame());
    // The save's own toast, recorded as it is added: others (a composer at its hourly cap after C1 and C2) may come
    // after it and push it out of the stack.
    await admin.evaluate(() => {
      const w = window as any;
      w.__fmToasts = [];
      w.__fmToastWatch?.disconnect();
      w.__fmToastWatch = new MutationObserver((changes) => {
        for (const c of changes) for (const n of c.addedNodes) if (n instanceof HTMLElement && n.classList.contains("toast")) w.__fmToasts.push(n.textContent);
      });
      w.__fmToastWatch.observe(document.getElementById("toasts")!, { childList: true, subtree: true });
    });
    await admin.locator("#admin-audio-sampleRate").selectOption(String(rate));
    await admin.locator("#admin-audio-save").click();
    await expect.poll(() => admin.evaluate(() => (window as any).__fmToasts.some((t: string) => t.includes("Calidad de audio guardada")))).toBe(true);
    // The scene rebuilt its music on a new context at that rate, and the music came back.
    await expect.poll(async () => { const c = await contextOf(); return c.id !== before.id && c.rate === rate; }, { message: `${rate} Hz`, timeout: 10_000 }).toBe(true);
    await untilSounds(await pageNow(scene.mainFrame()), "jazz");
    const silence = await silenceSince(at);
    expect(silence.ms, `the longest silence across the rebuild at ${rate} Hz (ms): ${silence.where}`).toBeLessThanOrEqual(2_000);
  }
  await lab.goto(`${stack.controlUrl}/#/laboratorio`);
  await openTool(lab, "Música");
});

// The scene loaded again with every sample request held (scene/instruments.js loads them in the background): the
// music must sound on its synths, and once the requests go through, the sampled instruments take over with the bus
// never silent over 1 s. The new page replaces the measured one (one scene at a time on the machine).
test("C4: with the samples held the music sounds on synths, and once they arrive the sampled instruments take over without a gap over 1 s", async ({ browser }) => {
  test.setTimeout(300_000);
  await scene.close();
  scene = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  reports = watchMusicStates(scene);
  const held: { continue: () => Promise<void> }[] = [];
  let released = false;
  // The sample files themselves (scene/samples/**/*.ogg), never the map the page loads as a script.
  await scene.route(`${new URL(stack.sceneUrl).origin}/samples/**/*.ogg`, (route) => (released ? route.continue() : void held.push(route)));
  await scene.goto(stack.sceneUrl);
  await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
  await startSampler(scene.mainFrame());
  scene.on("load", () => void startSampler(scene.mainFrame()).catch(() => {}));
  // The page's first render-load probe (30 s after it loads) is done before anything is measured.
  await expect.poll(() => reports.some((r) => typeof r.load === "number"), { timeout: 60_000 }).toBe(true);
  const slow = await tooSlow();
  test.skip(slow !== null, slow ?? "");
  expect(held.length, "the scene asked for its samples").toBeGreaterThan(0);

  // Held: the music sounds, every instrument on its synth.
  const frame = scene.mainFrame();
  await expect.poll(async () => { const last = (await readSamples(frame)).at(-1); return Boolean(last && last.played > 0 && last.db > (await probe(frame)).silentDb); }, { message: "sounds with the samples held", timeout: 20_000 }).toBe(true);
  const onSynths = reports.filter((r) => Array.isArray(r.instruments) && r.instruments.length > 0);
  expect(onSynths.length, "a music_state named what played").toBeGreaterThan(0);
  expect(onSynths.flatMap((r) => r.instruments).filter((i: any) => i.source !== "synth"), "nothing from samples while they are held").toEqual([]);
  const synths = new Set(onSynths.flatMap((r) => r.instruments.map((i: any) => `${i.part}:${i.instrument}`)));

  // Released: the same instruments come from their samples, the bus never silent over 1 s meanwhile.
  const from = reports.length;
  const at = await pageNow(frame);
  released = true;
  await Promise.all(held.splice(0).map((r) => r.continue().catch(() => {})));
  await expect
    .poll(() => reports.slice(from).some((r) => (r.instruments || []).some((i: any) => i.source === "samples" && synths.has(`${i.part}:${i.instrument}`))), { message: `one of ${[...synths].join(", ")} from its samples`, timeout: 90_000 })
    .toBe(true);
  const silence = await silenceSince(at);
  expect(silence.readings, "the sampler read the take-over").toBeGreaterThan(0);
  expect(silence.ms, `the longest silence from the release to the samples (ms): ${silence.where}`).toBeLessThanOrEqual(1_000);
});

// Ten minutes of the autopilot's music (Laboratorio's "Automático"), read every 250 ms. Declared only with
// FM_E2E_LONG=1: it would add ten minutes to the E2E job, so it runs by hand or in a nightly run (no workflow adds it
// yet). Not a test.skip: the "Test first" check takes a spec with a skipped case as one that did not run
// (tests/e2e-slow-clock.test.mts).
if (process.env.FM_E2E_LONG === "1") {
  test("C5: ten minutes of the autopilot's music, sampled every 250 ms, never leave the bus silent over 2 s", async () => {
    const MINUTES = 10;
    test.setTimeout((MINUTES + 3) * 60_000);
    await automatic();
    let reloads = 0;
    const reloaded = () => reloads++;
    scene.on("load", reloaded);
    const frame = scene.mainFrame();
    const at = await pageNow(frame);
    await scene.waitForTimeout(MINUTES * 60_000);
    scene.off("load", reloaded);
    // A watchdog's reload starts the page and its sampler over: a reload is a gap the readings would not show.
    expect(reloads, "the page never reloaded").toBe(0);
    const silence = await silenceSince(at);
    expect(silence.readings, "the sampler read the ten minutes").toBeGreaterThan(MINUTES * 60 * 4 * 0.9);
    expect(silence.ms, `the longest silence in ${MINUTES} minutes (ms): ${silence.where}`).toBeLessThanOrEqual(2_000);
  });
}
