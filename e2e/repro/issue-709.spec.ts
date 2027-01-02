// Issue #709: when the composed music changes from reggae to electrónica the bus must never be under -70 dB for more
// than 1 s. Reggae is put on in Laboratorio (A mano) with several vibes, left to play, then electrónica is asked for;
// each change is read in a window that starts at the click and lasts a fixed time whenever the new track's bar line
// falls (the scene's own 250 ms sampler on the page's clock, FM.devProbe), and the longest run at or under the
// silence level in that window is the verdict. The same 1 s limit and -70 dB as e2e/music.spec.ts C2.
import { test, expect, type Page } from "../fixtures";
import { startStack } from "../stack";
import { openTool } from "../helpers/lab";
import { longestSilence, newTrackSounded, pageNow, probe, readSamples, startSampler, watchMusicStates } from "../helpers/music-probe";
import { CLOCK_WAIT_MS, keepsUp, slowClockReason } from "../helpers/slow-clock.mts";

const LEAVING = "reggae";
const ARRIVING = "electronic";
// The window after each click, longer than the 3.4 s the next bar line can take plus the crossfade.
const WINDOW_MS = 8_000;
// Reggae is in its sparse intro for a while after it starts: the change comes after different holds of it.
const HOLDS_MS = [6_000, 7_000, 8_000];
// The vibes, "de noche" in most of the changes (the silence showed there).
const VIBES = ["night", "night", "chill", "night", "upbeat"];
const CHANGES = 16;

test("reggae changing to electrónica never leaves the music bus silent over 1 s, in a window read from the click", async ({ browser }) => {
  test.setTimeout(900_000);
  const stack = await startStack("development");
  const scene: Page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const lab: Page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  try {
    const reports = watchMusicStates(scene);
    await scene.goto(stack.sceneUrl);
    await expect(scene.locator("#stage")).toHaveAttribute("data-dev", "true");
    const frame = scene.mainFrame();
    await startSampler(frame);
    // The page's first render-load probe is done before anything is measured.
    await expect.poll(() => reports.some((r) => typeof r.load === "number"), { timeout: 60_000 }).toBe(true);
    // The limit is wall-clock: a page whose audio clock lags real time gives no verdict.
    const deadline = Date.now() + CLOCK_WAIT_MS;
    const from = reports.length;
    while (!keepsUp(reports.slice(from)) && Date.now() < deadline) await scene.waitForTimeout(500);
    const slow = slowClockReason(reports.slice(from));
    if (slow !== null) throw new Error(`no verdict: ${slow}`);
    scene.on("load", () => void startSampler(scene.mainFrame()).catch(() => {}));

    // Laboratorio's own preview of the scene is left blank: a second scene would take the audio thread's time.
    await lab.route(`${new URL(stack.sceneUrl).origin}/**`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>preview off</title>" }));
    await lab.goto(`${stack.controlUrl}/#/laboratorio`);
    await openTool(lab, "Música");
    const who = lab.locator('[data-who="music"]');
    await who.locator('[data-mode="manual"]').click();
    await expect(who.locator('[data-mode="manual"]')).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await stack.hello()).sceneState?.music?.manual, { timeout: 5_000 }).toBe(true);

    const worst: string[] = [];
    let longest = { ms: 0, note: "" };
    for (let i = 0; i < CHANGES; i++) {
      const vibe = VIBES[i % VIBES.length];
      const asked = await pageNow(frame);
      await lab.locator(`#vibes button[data-value="${vibe}"]`).click();
      await lab.locator(`#genres button[data-value="${LEAVING}"]`).click();
      await expect
        .poll(async () => newTrackSounded(await readSamples(frame, asked), (await probe(frame)).silentDb, LEAVING, null), { message: `${LEAVING} ${vibe} sounds`, timeout: 20_000 })
        .toBe(true);
      await scene.waitForTimeout(HOLDS_MS[i % HOLDS_MS.length]);

      // The change: a window of fixed length from the click, whenever the new track's bar line falls.
      const at = await pageNow(frame);
      await lab.locator(`#genres button[data-value="${ARRIVING}"]`).click();
      await scene.waitForTimeout(WINDOW_MS);
      const { silentDb } = await probe(frame);
      const samples = (await readSamples(frame, at)).filter((s) => s.at <= at + WINDOW_MS);
      // Enough readings whatever the bar line's place: 8 s at one every 250 ms is 32, and a busy page may read fewer.
      expect(samples.length, `the sampler read the ${vibe} change's window`).toBeGreaterThan(16);
      const ms = longestSilence(samples, silentDb);
      const note = `${LEAVING}->${ARRIVING} ${vibe} (change ${i + 1}): ${samples.map((s) => `${s.genre}:${Math.round(s.db)}/${s.played}`).join(" ")}`;
      worst.push(`${vibe}:${ms}`);
      if (ms > longest.ms) longest = { ms, note };
    }
    expect(longest.ms, `the longest silence in a reggae to electrónica change (ms) over ${worst.join(" ")}: ${longest.note}`).toBeLessThanOrEqual(1_000);
  } finally {
    await lab.close();
    await scene.close();
    await stack.stop();
  }
});
