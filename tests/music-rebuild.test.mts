// The music falls behind (#428): the renderer's audio thread could not keep up, so the context said "running" while
// nothing reached the air, and the browser restarts did not help. The page now sees a clock that lags or stops
// (scene/music-timing.js behindMeter) and reports it, and every watchdog's first step rebuilds the music on a new
// audio context in the page (scene/music.js rebuild): the page's own ladder (scene/director.js) and the
// controller's (controller/music-health.ts, which sends `music_rebuild` to the kiosk alone). The browser restart
// comes only when that did not bring the sound back.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import * as musicHealth from "../controller/music-health.ts";
import { validateSceneReport } from "../controller/scene-report.ts";
import { startSceneSocket } from "../controller/ws.ts";

const require = createRequire(import.meta.url);
// Read off the module (not named imports), so a missing one fails an assertion rather than the file's loading.
const { createMusicHealth } = musicHealth;
const { REBUILD_AFTER_MS, REBUILD_EVERY_MS, REBUILD_GRACE_MS } = musicHealth as unknown as Record<string, number>;
const timing = require("../scene/music-timing.js");
const director = require("../scene/director.js");

// ---- the page: a clock that lags or stops is "behind" ----------------------------------------------------------

// Feeds the meter every 250 ms for `ms`, the context's clock moving `rate` seconds per real second.
function feed(meter: any, from: { at: number; ctx: number }, ms: number, rate: number, extra: Record<string, unknown> = {}) {
  let last: any = null;
  for (let t = 0; t < ms; t += 250) {
    from.at += 250;
    from.ctx += 0.25 * rate;
    last = meter.sample({ contextTime: from.ctx, now: from.at, running: true, ...extra });
  }
  return last;
}

test("C3: the page's meter: a clock in real time is fine, one that lags for 5 s or stops is behind", () => {
  assert.equal(typeof timing.behindMeter, "function", "scene/music-timing.js has a behind meter");
  const steady = timing.behindMeter();
  const at = { at: 1_000_000, ctx: 0 };
  const fine = feed(steady, at, 30_000, 1);
  assert.equal(fine.behind, false);
  assert.equal(fine.ratio, 1);

  const lagging = timing.behindMeter();
  const lag = { at: 1_000_000, ctx: 0 };
  feed(lagging, lag, 10_000, 1);
  assert.equal(feed(lagging, lag, 4_000, 0.5).behind, false, "under 0.9 for less than 5 s");
  const late = feed(lagging, lag, 6_000, 0.5);
  assert.equal(late.behind, true, "under 0.9 for 5 s");
  assert.ok(late.ratio < 0.9 && late.ratio >= 0, `ratio ${late.ratio}`);
  assert.equal(Math.round(late.ratio * 100) / 100, late.ratio, "two decimals");

  const frozen = timing.behindMeter();
  const stop = { at: 1_000_000, ctx: 0 };
  feed(frozen, stop, 5_000, 1);
  assert.equal(feed(frozen, stop, 2_500, 0).behind, true, "running, with its clock frozen");

  const suspended = timing.behindMeter();
  const off = { at: 1_000_000, ctx: 0 };
  assert.equal(feed(suspended, off, 20_000, 0, { running: false }).behind, false, "a suspended context is not behind");

  // A rising late-note count past the stream's tolerance counts too.
  const busy = timing.behindMeter();
  const b = { at: 1_000_000, ctx: 0 };
  feed(busy, b, 3_000, 1, { late: timing.LATE_NOTES_MAX_PER_MINUTE });
  assert.equal(feed(busy, b, 250, 1, { late: timing.LATE_NOTES_MAX_PER_MINUTE + 3 }).behind, true);
});

test("C3: the page's ladder: behind, the first step is a rebuild; silent, replay then rebuild; reload only after the rebuild fails", () => {
  // Behind: the rebuild comes first, before any replay, restart or reload.
  const behind = director.watchdog();
  let at = 1_000_000;
  assert.equal(behind.check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
  // Still behind: nothing more until 30 s after the rebuild, then the reload.
  for (let t = 250; t < director.RELOAD_SECONDS * 1000; t += 250) assert.equal(behind.check({ at: at + t, db: -20, running: true, muted: false, behind: true }), false);
  assert.equal(behind.check({ at: at + director.RELOAD_SECONDS * 1000, db: -20, running: true, muted: false, behind: true }), "reload");

  // A rebuild that worked: back in time, the ladder starts over.
  const fixed = director.watchdog();
  assert.equal(fixed.check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
  assert.equal(fixed.check({ at: at + 1000, db: -20, running: true, muted: false, behind: false }), false);
  assert.equal(fixed.check({ at: at + 60_000, db: -20, running: true, muted: false, behind: false }), false, "no reload once it caught up");

  // Silent: replay at 2 s, then a rebuild in place of the old engine restart, then the reload.
  const silent = director.watchdog();
  const stages: string[] = [];
  for (let t = 0; t <= 60_000; t += 250) {
    const stage = silent.check({ at: at + t, db: -Infinity, running: true, muted: false, behind: false });
    if (stage) stages.push(stage);
  }
  assert.deepEqual(stages, ["replay", "rebuild", "reload"]);
  assert.ok(!stages.includes("restart"), "the old restart reused the context that went silent");

  // When the page may not reload yet, it rebuilds again instead.
  const guarded = director.watchdog({ canReload: () => false });
  at += 1;
  assert.equal(guarded.check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
  assert.equal(guarded.check({ at: at + director.RELOAD_SECONDS * 1000, db: -20, running: true, muted: false, behind: true }), "rebuild");
});

test("C3: the page's own rebuilds: at most one every 2 minutes, even when behind flaps", () => {
  // scene/main.js's cap, the page's and the controller's rebuilds together.
  let lastRebuildAt: number | null = null;
  const canRebuild = (at: number) => lastRebuildAt === null || at - lastRebuildAt >= director.REBUILD_EVERY_MS;
  const watchdog = director.watchdog({ canReload: () => false, canRebuild });
  const start = 2_000_000;
  const rebuilds: number[] = [];
  // Ten minutes of a meter that flips every 5 s: behind, then caught up and heard.
  for (let t = 0; t <= 10 * 60_000; t += 250) {
    const behind = Math.floor(t / 5000) % 2 === 0;
    const stage = watchdog.check({ at: start + t, db: -20, running: true, muted: false, behind });
    if (stage === "rebuild") {
      rebuilds.push(t);
      lastRebuildAt = start + t;
    }
  }
  assert.ok(rebuilds.length >= 1, "it does rebuild");
  for (let i = 1; i < rebuilds.length; i++) assert.ok(rebuilds[i] - rebuilds[i - 1] >= director.REBUILD_EVERY_MS, `rebuilds at ${rebuilds.join(", ")} ms`);
  assert.ok(rebuilds.length <= 6, `at most one every 2 minutes over 10 minutes: ${rebuilds.length}`);

  // A behind that clears for less than CLEAR_SECONDS does not start the ladder over: the next one climbs to the reload.
  const flapping = director.watchdog();
  const at = 3_000_000;
  assert.equal(flapping.check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
  assert.equal(flapping.check({ at: at + 1000, db: -20, running: true, muted: false, behind: false }), false);
  assert.equal(flapping.check({ at: at + 2000, db: -20, running: true, muted: false, behind: true }), false, "no second rebuild at once");
  assert.equal(flapping.check({ at: at + director.RELOAD_SECONDS * 1000, db: -20, running: true, muted: false, behind: true }), "reload");
  // Caught up and heard for CLEAR_SECONDS: the ladder starts over, and the next behind is a rebuild again.
  const healed = director.watchdog();
  assert.equal(healed.check({ at, db: -20, running: true, muted: false, behind: true }), "rebuild");
  for (let t = 250; t <= director.CLEAR_SECONDS * 1000 + 250; t += 250) healed.check({ at: at + t, db: -20, running: true, muted: false, behind: false });
  assert.equal(healed.check({ at: at + director.CLEAR_SECONDS * 1000 + 500, db: -20, running: true, muted: false, behind: true }), "rebuild");

  // A rebuild the cap refuses waits: the silent ladder takes it when it is allowed.
  let allowed = false;
  const capped = director.watchdog({ canRebuild: () => allowed });
  const stages: string[] = [];
  for (let t = 0; t <= 20_000; t += 250) {
    if (t === 16_000) allowed = true;
    const stage = capped.check({ at: at + t, db: -Infinity, running: true, muted: false, behind: false });
    if (stage) stages.push(`${stage}@${t}`);
  }
  assert.deepEqual(stages, ["replay@2000", "rebuild@16000"]);
});

test("C3: after a reset the meter takes the late-note count as its baseline, so a count that stays is not rising", () => {
  const meter = timing.behindMeter();
  const m = { at: 1_000_000, ctx: 0 };
  feed(meter, m, 2_000, 1, { late: timing.LATE_NOTES_MAX_PER_MINUTE + 5 });
  meter.reset(); // a rebuild: a new context, whatever late count the page reports next
  assert.equal(feed(meter, m, 250, 1, { late: timing.LATE_NOTES_MAX_PER_MINUTE + 5 }).behind, false, "the same count right after the reset");
  assert.equal(feed(meter, m, 250, 1, { late: timing.LATE_NOTES_MAX_PER_MINUTE + 8 }).behind, true, "a count that grows after it");
});

test("C3: a rebuild makes a new audio context at the scene's rate, plays the sheet, and closes the old one once the new one comes in", async (t) => {
  // The loudness steering's timer, which Node would keep alive, and the handover's, moved by hand.
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { Tone, FM } = require("./helpers/web-audio.js");
  require("../scene/samples/samples.js");
  require("../scene/instruments.js");
  require("../scene/multisample.js");
  FM.instruments.create = () => ({ ...FM.renderCost.SYNTHS_ONLY });
  const music = FM.music.create();
  assert.equal(typeof music.rebuild, "function", "scene/music.js rebuilds on a new context");
  await music.start();
  const first = Tone.getContext();
  const { sheet } = FM.renderCost.demoSheet("cumbia", "clasica");
  music.set({ genre: "cumbia", vibe: "upbeat", bpm: 96 });
  music.playSheet(sheet);
  const started: number[] = [];
  const rebuilt = music.rebuild(sheet, () => started.push(1));
  t.mock.timers.tick(500);
  assert.equal(await rebuilt, true);
  const second = Tone.getContext();
  assert.notEqual(second, first, "a new context");
  assert.notEqual(second.rawContext, first.rawContext, "a new audio context, not the same one wrapped again");
  // #462: the old room plays on until the new one's first bar, and fades out over it.
  assert.notEqual(first.rawContext.state, "closed", "the old one still plays while the new one comes in");
  // The new track's bar line (at most a bar and a half away), its first bar and the margin, about 6 s at 96 bpm, and
  // the wait for the old clock's fade, which these mocked seconds do not move: stepped, so each check comes.
  for (let ms = 0; ms < 12_000; ms += 250) t.mock.timers.tick(250);
  await new Promise((r) => setImmediate(r));
  // Its close() settles on the audio thread: up to 2 s of real time.
  for (const until = Date.now() + 2000; Date.now() < until && first.rawContext.state !== "closed"; ) await new Promise((r) => setImmediate(r));
  assert.equal(first.rawContext.state, "closed", "the old one is closed once the new one came in");
  assert.equal(second.rawContext.sampleRate, timing.CONTEXT_OPTIONS.sampleRate);
  assert.equal(second.state, "running");
  assert.equal(music.current(), sheet, "the same sheet plays");
  assert.equal(music.transportState(), "started");
  const lag = music.behind();
  assert.equal(lag.behind, false, "a fresh context is not behind");
  // Disposed (its ticker and its audio closed), so the test process can end.
  Tone.setContext(new Tone.OfflineContext(2, 0.1, 24000), true);
});

// The old track's fade is scheduled on its own context's clock, which lags real time in the very case the watchdogs
// rebuild for (#462): the old room is closed once that clock reaches the fade's end, and a stopped one never holds it.
for (const { rate, name } of [{ rate: 0.7, name: "a slow clock ends its fade" }, { rate: 0, name: "a stopped clock is not waited for" }]) {
  test(`C3 (#462): the room a rebuild replaced is not cut mid-fade: ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
    const { Tone, FM } = require("./helpers/web-audio.js");
    require("../scene/samples/samples.js");
    require("../scene/instruments.js");
    require("../scene/genres.js");
    require("../scene/sheet.js");
    require("../scene/music.js");
    const sheet = FM.sheet.generate({ genre: "cumbia", vibe: "upbeat", bpm: 96, minutes: 2, seed: 7 });
    const music = FM.music.create();
    await music.start();
    music.set({ genre: "cumbia", vibe: "upbeat", bpm: 96 });
    music.playSheet(sheet);
    const old = Tone.getContext();
    let elapsed = 0; // the page's seconds, moved with the mocked timers
    const base = old.now();
    old.now = () => base + elapsed * rate;
    let fadeEnds = 0;
    const ramp = Tone.Param.prototype.linearRampTo;
    Tone.Param.prototype.linearRampTo = function (value: number, seconds: number, at: number) {
      if (this.context === old && value === 0) fadeEnds = Math.max(fadeEnds, at + seconds);
      return ramp.call(this, value, seconds, at);
    };
    t.after(() => {
      Tone.Param.prototype.linearRampTo = ramp;
      Tone.setContext(new Tone.OfflineContext(2, 0.1, 24000), true);
    });
    let closed: { clock: number; elapsed: number } | null = null;
    const dispose = old.dispose.bind(old);
    old.dispose = () => {
      closed ??= { clock: old.now(), elapsed };
      return dispose();
    };
    const rebuilt = music.rebuild(sheet);
    t.mock.timers.tick(500);
    await rebuilt;
    assert.ok(fadeEnds > base, "the old track fades out on its own clock");
    for (let i = 0; i < 200 && !closed; i++) {
      elapsed += 0.1;
      t.mock.timers.tick(100);
    }
    assert.ok(closed, "the old room is closed");
    const at = closed as { clock: number; elapsed: number };
    if (rate > 0) assert.ok(at.clock >= fadeEnds, `closed at ${at.clock} on its clock, its fade ends at ${fadeEnds}`);
    assert.ok(at.elapsed <= fadeEnds - base + 4.2, `closed ${at.elapsed} s after the rebuild at most 4 s past the fade`);
  });
}

test("C3: a rebuild forgets the old context's late notes, so they never come back once the new clock reaches their times", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { Tone, FM } = require("./helpers/web-audio.js");
  require("../scene/samples/samples.js");
  require("../scene/instruments.js");
  require("../scene/multisample.js");
  FM.instruments.create = () => ({ ...FM.renderCost.SYNTHS_ONLY });
  // The page's own counter (the real one), caught as scene/music.js makes it.
  const made = FM.musicTiming.lateCounter;
  let counter: any = null;
  FM.musicTiming.lateCounter = (...args: unknown[]) => (counter = made(...args));
  try {
    const music = FM.music.create();
    await music.start();
    const { sheet } = FM.renderCost.demoSheet("cumbia", "clasica");
    music.playSheet(sheet);
    // The old context had run for hours: its late notes sit near 5000 s on its clock.
    for (let i = 0; i < timing.LATE_NOTES_MAX_PER_MINUTE + 10; i++) counter.noteAt(5000 + i / 10, 5000.5 + i / 10);
    assert.ok(counter.perMinute(5010) > timing.LATE_NOTES_MAX_PER_MINUTE, "late before the rebuild");
    assert.equal(await music.rebuild(sheet, () => {}), true);
    assert.equal(music.lateNotes(), 0, "right after it");
    assert.equal(counter.perMinute(5010), 0, "the new clock at the old times: none of the old notes come back");
  } finally {
    FM.musicTiming.lateCounter = made;
    Tone.setContext(new Tone.OfflineContext(2, 0.1, 24000), true);
  }
});

// ---- the controller: rebuild first, the browser restart only if that did not help ------------------------------

const kiosk = { id: "k1", embed: "standalone" } as const;
const state = (over: Record<string, unknown> = {}) => validateSceneReport({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -22.5, playing: true, ...over }) as any;

function world() {
  let now = 1_000_000;
  const events: any[] = [];
  let restarts = 0;
  let rebuilds = 0;
  const health = createMusicHealth({ now: () => now, record: (e) => events.push(e), requestRestart: () => restarts++, requestRebuild: () => rebuilds++, connected: () => true } as any);
  return { health, events, restarts: () => restarts, rebuilds: () => rebuilds, now: () => now, advance: (ms: number) => (now += ms) };
}

// The page reports every 5 s and the controller checks as often; the air is read every 30 s.
function run(w: ReturnType<typeof world>, ms: number, report: Record<string, unknown>, air: number | null) {
  for (let t = 0; t < ms; t += 5000) {
    w.advance(5000);
    w.health.report(state(report));
    if (air !== null && w.now() % 30_000 === 0) w.health.onAir(air);
    w.health.check();
  }
}

test("C3: the air silent while the page plays: a rebuild for the kiosk first, no browser restart; still silent after the grace, the restart", () => {
  assert.ok(REBUILD_AFTER_MS > 0 && REBUILD_GRACE_MS === 45_000 && REBUILD_EVERY_MS === 120_000, "the rebuild's timings");
  const w = world();
  w.health.report(state());
  w.health.onAir(-91);
  w.health.check();
  run(w, REBUILD_AFTER_MS, {}, -91);
  assert.equal(w.rebuilds(), 1, "the kiosk is asked to rebuild its audio");
  assert.equal(w.restarts(), 0, "and the browser is left alone");
  assert.deepEqual(w.events.at(-1), { type: "music_recovery", severity: "high", details: { stage: "rebuild", source: "on_air", db: -91, silentSeconds: REBUILD_AFTER_MS / 1000 } });
  assert.equal(w.health.status().lastRecovery?.stage, "rebuild");
  // The page then reports the rebuild it made: the same one, not recorded a second time.
  const recorded = w.events.length;
  run(w, 5000, { recovery: { stage: "rebuild", at: w.now() } }, -91);
  assert.equal(w.events.length, recorded, "the controller's rebuild is recorded once");
  run(w, REBUILD_GRACE_MS - 10_000, {}, -91);
  assert.equal(w.restarts(), 0, "within the grace");
  run(w, 5000, {}, -91);
  assert.equal(w.restarts(), 1, "still silent 45 s after the rebuild: the browser restart");
  assert.equal(w.rebuilds(), 1, "one rebuild");
});

test("C3: a rebuild that brings the sound back ends it there; rebuilds are at most one every 2 minutes", () => {
  const w = world();
  w.health.report(state());
  w.health.onAir(-91);
  run(w, REBUILD_AFTER_MS, {}, -91);
  assert.equal(w.rebuilds(), 1);
  w.health.onAir(-24); // the music is back on air
  run(w, 10 * 60_000, {}, -24);
  assert.equal(w.restarts(), 0);
  assert.equal(w.rebuilds(), 1);
  // A page that reports itself behind while it says it plays: a rebuild, then none for 2 minutes.
  const b = world();
  run(b, REBUILD_AFTER_MS + 5000, { behind: true, clockRatio: 0.6 }, null);
  assert.equal(b.rebuilds(), 1);
  assert.equal(b.events.at(-1).details.source, "behind");
  run(b, REBUILD_EVERY_MS - 40_000, { behind: false, clockRatio: 1 }, null);
  run(b, REBUILD_AFTER_MS + 5000, { behind: true, clockRatio: 0.6 }, null);
  assert.equal(b.rebuilds(), 1, "not again within 2 minutes");
});

test("C3: the report carries behind and clockRatio, validated: a boolean and a number from 0 to 2", () => {
  assert.deepEqual(state({ behind: true, clockRatio: 0.42 }).behind, true);
  assert.equal(state({ behind: true, clockRatio: 0.42 }).clockRatio, 0.42);
  assert.deepEqual(validateSceneReport({ ...state(), recovery: { stage: "rebuild", at: 5 } })?.type, "music_state");
  for (const bad of [{ behind: "yes" }, { clockRatio: 2.5 }, { clockRatio: -0.1 }, { clockRatio: Number.NaN }, { clockRatio: "1" }]) {
    assert.equal(validateSceneReport({ type: "music_state", scene: kiosk, running: true, transport: "started", db: -22.5, playing: true, ...bad }), null, JSON.stringify(bad));
  }
});

test("C3: music_rebuild goes to the kiosk's socket alone, never to Monitor, the preview or the lab; the scene takes it from the controller", async () => {
  const socket = await startSceneSocket(0, () => {}, () => {});
  const open = (embed: string) =>
    new Promise<{ ws: WebSocket; got: any[] }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${socket.port()}`);
      const got: any[] = [];
      ws.on("message", (data) => got.push(JSON.parse(String(data))));
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "music_state", scene: { id: embed.slice(0, 5), embed }, running: true, transport: "started", db: -20, playing: true }));
        resolve({ ws, got });
      });
    });
  const clients = await Promise.all(["standalone", "monitor", "preview", "lab"].map(open));
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(typeof (socket as any).sendToKiosk, "function", "the socket sends to the kiosk alone");
    (socket as any).sendToKiosk({ type: "music_rebuild" });
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(clients[0].got, [{ type: "music_rebuild" }]);
    for (const other of clients.slice(1)) assert.deepEqual(other.got, [], "never a viewer's tab");
  } finally {
    for (const c of clients) c.ws.close();
    socket.close();
  }
  // The scene accepts it like the controller's other messages (scene/messages.js), nothing else in it.
  const root: any = (globalThis as any).self ?? {};
  root.FM = root.FM || {};
  const messages = require("../scene/messages.js");
  assert.deepEqual(messages.validate({ type: "music_rebuild", extra: 1 }), { type: "music_rebuild" });
});

test("C3: the kiosk page rebuilds when the controller asks, at most once every 2 minutes; Monitor never does", () => {
  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const s = mainSandbox();
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  s.music.running = true;
  s.link.onMessage({ type: "music_rebuild" });
  assert.equal(s.named("music.rebuild").length, 1, "the kiosk rebuilds its music");
  const report = s.link.reported.at(-1);
  assert.equal(report.type, "music_state");
  assert.equal(report.recovery.stage, "rebuild", "and says so in its report");
  s.advance(60_000);
  s.link.onMessage({ type: "music_rebuild" });
  assert.equal(s.named("music.rebuild").length, 1, "not again within 2 minutes");
  s.advance(director.REBUILD_EVERY_MS);
  s.link.onMessage({ type: "music_rebuild" });
  assert.equal(s.named("music.rebuild").length, 2);
  // A page that reports itself behind: its own watchdog is fed it.
  s.music.behind = true;
  s.advance(250);
  assert.equal(s.named("watchdog.check").at(-1)[0].behind, true);
  // A new quality rebuilds a built room, which takes the cap; before the room is built it takes nothing.
  s.advance(director.REBUILD_EVERY_MS);
  s.music.quality = { sampleRate: 44100 };
  s.link.onMessage({ type: "audio", quality: { sampleRate: 32000 } });
  s.link.onMessage({ type: "music_rebuild" });
  assert.equal(s.named("music.rebuild").length, 2, "a quality change on a built room takes the cap");
  const fresh = mainSandbox();
  fresh.link.onConnection(true);
  fresh.link.onMessage({ type: "hello", mode: "production" });
  fresh.music.running = true;
  fresh.music.built = false;
  fresh.music.quality = { sampleRate: 44100 };
  fresh.link.onMessage({ type: "audio", quality: { sampleRate: 32000 } });
  fresh.music.built = true;
  fresh.link.onMessage({ type: "music_rebuild" });
  assert.equal(fresh.named("music.rebuild").length, 1, "a quality set before the room is built leaves the cap free");
  const monitor = mainSandbox({ search: "?embed=monitor" });
  monitor.link.onConnection(true);
  monitor.link.onMessage({ type: "music_rebuild" });
  assert.equal(monitor.named("music.rebuild").length, 0, "Monitor's copy never rebuilds for the kiosk");
});
