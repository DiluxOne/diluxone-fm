// The Audio quality setting (#428): what the music's graph costs the browser's audio thread, an admin's choice in
// Administración. Kept in settings.json, validated, applied live (the controller sends it to every scene, which
// rebuilds its music on a new audio context with it), with today's sound as the default; and the render load the
// kiosk measures with it, reported in music_state and shown next to the setting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { AUDIO_DEFAULTS, AUDIO_LIGHTEST, audioErrors } from "../controller/audio-quality.ts";
import { DEFAULTS, SettingsStore } from "../controller/settings.ts";
import { startController } from "../controller/controller.ts";
import { createMusicHealth } from "../controller/music-health.ts";
import { validateSceneReport, LOAD_MAX } from "../controller/scene-report.ts";
import { SimulatedChat } from "../controller/chat.ts";

const require = createRequire(import.meta.url);
const timing = require("../scene/music-timing.js");
const messages = require("../scene/messages.js");

test("the defaults are the sound as it always was: 44.1 kHz, the 2.4 s room, 4x, 2048 points, the comb filter, no lower cap", () => {
  assert.deepEqual(AUDIO_DEFAULTS, { sampleRate: 44100, reverb: "room", oversample: "4x", shaperPoints: 2048, plucked: "comb", maxPolyphony: 16 });
  assert.deepEqual(DEFAULTS.audio, AUDIO_DEFAULTS, "settings.json's defaults");
  assert.deepEqual(timing.QUALITY_DEFAULTS, AUDIO_DEFAULTS, "the scene's own, the same");
  const cost = timing.graphCost(AUDIO_DEFAULTS);
  assert.deepEqual({ ...cost }, { roomSeconds: 2.4, shaperPoints: 2048, oversample: "4x", plucked: "comb", maxPolyphony: 16 });
  assert.deepEqual({ ...timing.graphCost(AUDIO_LIGHTEST) }, { roomSeconds: 1.2, shaperPoints: 1024, oversample: "none", plucked: "synth", maxPolyphony: 6 });
});

test("a quality is checked choice by choice, nothing coerced; the page keeps each valid choice and defaults the rest", () => {
  assert.deepEqual(audioErrors(AUDIO_DEFAULTS), []);
  assert.deepEqual(audioErrors(AUDIO_LIGHTEST), []);
  assert.deepEqual(audioErrors(null), ["audio: an object"]);
  assert.deepEqual(audioErrors([]), ["audio: an object"]);
  const bad = audioErrors({ ...AUDIO_DEFAULTS, sampleRate: 22050, reverb: "hall", oversample: 4, shaperPoints: "2048", plucked: "", maxPolyphony: 17, extra: 1 });
  for (const key of ["extra", "sampleRate", "reverb", "oversample", "shaperPoints", "plucked", "maxPolyphony"]) assert.ok(bad.some((e) => e.startsWith(`audio.${key}:`)), key);
  assert.ok(audioErrors({ ...AUDIO_DEFAULTS, maxPolyphony: 6.5 }).length);
  assert.ok(audioErrors({ ...AUDIO_DEFAULTS, maxPolyphony: 5 }).length);
  assert.deepEqual(timing.quality({ sampleRate: 24000, reverb: "nope", maxPolyphony: 99 }), { ...AUDIO_DEFAULTS, sampleRate: 24000 });
  assert.deepEqual(timing.quality(undefined), AUDIO_DEFAULTS);
  assert.deepEqual(timing.quality("x"), AUDIO_DEFAULTS);
});

test("settings.json keeps it: a partial change merges, a bad one changes nothing, an older file loads the defaults", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-audio-"));
  const file = path.join(dir, "settings.json");
  const store = new SettingsStore({ file });
  assert.deepEqual(store.get().audio, AUDIO_DEFAULTS);
  const changes: any[] = [];
  store.on("change", (s) => changes.push(s.audio));
  store.update({ audio: { sampleRate: 24000, reverb: "short" } });
  assert.deepEqual(store.get().audio, { ...AUDIO_DEFAULTS, sampleRate: 24000, reverb: "short" });
  assert.equal(changes.length, 1, "announced, so the controller applies it live");
  assert.throws(() => store.update({ audio: { sampleRate: 22050 as any } }), /audio\.sampleRate/);
  assert.equal(store.get().audio.sampleRate, 24000, "nothing changed");
  // An unknown key is left out, never stored.
  store.update({ audio: { maxPolyphony: 8, louder: true } as any });
  assert.deepEqual(Object.keys(store.get().audio).sort(), Object.keys(AUDIO_DEFAULTS).sort());
  assert.equal(new SettingsStore({ file }).get().audio.maxPolyphony, 8, "kept across restarts");
  // A file from before the setting.
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  delete old.audio;
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(new SettingsStore({ file }).get().audio, AUDIO_DEFAULTS);
});

test("the scene takes the controller's `audio` only whole and valid", () => {
  assert.deepEqual(messages.validate({ type: "audio", quality: AUDIO_LIGHTEST }), { type: "audio", quality: AUDIO_LIGHTEST });
  assert.equal(messages.validate({ type: "audio", quality: { ...AUDIO_LIGHTEST, sampleRate: 96000 } }), null);
  assert.equal(messages.validate({ type: "audio" }), null);
});

test("the controller sends the quality to each scene as it connects, and again to every scene when an admin changes it", async () => {
  const chat = new SimulatedChat();
  const settings = new SettingsStore();
  const controller = await startController({ chat, sink: chat, settings, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: 0, weather: false, log: () => {} });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  try {
    const got: any[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data))));
    await new Promise((r) => ws.once("open", r));
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.find((m) => m.type === "audio"), { type: "audio", quality: AUDIO_DEFAULTS }, "on connect");
    got.length = 0;
    settings.update({ audio: { sampleRate: 32000 } });
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.filter((m) => m.type === "audio"), [{ type: "audio", quality: { ...AUDIO_DEFAULTS, sampleRate: 32000 } }]);
    got.length = 0;
    settings.update({ blocks: { passMinutes: 4 } });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(got.filter((m) => m.type === "audio").length, 0, "another setting does not rebuild the music");
  } finally {
    ws.close();
    controller.close();
  }
});

test("the kiosk's render load: validated in music_state, kept in the music's health for Administración", () => {
  const scene = { id: "k1", embed: "standalone" };
  const report = (over: Record<string, unknown>) => validateSceneReport({ type: "music_state", scene, running: true, transport: "started", db: -20, playing: true, ...over }) as any;
  assert.equal(report({ load: 0.42 }).load, 0.42);
  assert.equal(report({}).load, undefined);
  for (const bad of [-0.1, LOAD_MAX + 1, Number.NaN, "0.4", null]) assert.equal(report({ load: bad }), null, String(bad));
  let now = 1_000;
  const health = createMusicHealth({ now: () => now, record: () => {}, requestRestart: () => {}, connected: () => true });
  assert.equal(health.status().render, null, "no report yet");
  health.report(report({ load: 0.42, clockRatio: 0.98, behind: false }));
  assert.deepEqual(health.status().render, { load: 0.42, clockRatio: 0.98, behind: false, at: 1_000 });
  now += 5000;
  health.report(report({ behind: true, clockRatio: 0.6 }));
  assert.deepEqual(health.status().render, { load: null, clockRatio: 0.6, behind: true, at: 6_000 }, "a new quality is measuring");
  health.report(report({ scene: { id: "m1", embed: "monitor" }, load: 9 }));
  assert.equal(health.status().render?.load, null, "only the kiosk counts");
});

test("the probe renders what plays at a quality and answers its load; anything else is an error", async () => {
  const { Tone, FM } = require("./helpers/web-audio.js");
  const probe = require("../scene/load-probe.js");
  const { sheet, bpm } = FM.renderCost.demoSheet("bossa", null);
  const result = await probe.measure(Tone, { sheet, bpm, quality: AUDIO_LIGHTEST, seconds: 2 }, () => performance.now());
  assert.ok(Number.isFinite(result.load) && result.load > 0 && result.load <= probe.LOAD_MAX, JSON.stringify(result));
  assert.equal(Math.round(result.load * 100) / 100, result.load, "two decimals");
  assert.deepEqual(await probe.measure(Tone, null, () => 0), { error: true });
  assert.deepEqual(await probe.measure(Tone, { sheet: "x" }, () => 0), { error: true });
  assert.deepEqual(await probe.measure(Tone, { sheet: { sections: "broken" }, bpm, quality: AUDIO_LIGHTEST, seconds: 1 }, () => 0), { error: true });
});

test("the probe never holds the page's main thread: its ticks yield every few milliseconds, and so does its setup", async () => {
  const { FM } = require("./helpers/web-audio.js");
  const probe = require("../scene/load-probe.js");
  // The tick loop on a context whose every tick costs 1 ms of a fake clock: it yields as each slice reaches sliceMs.
  let clock = 0;
  let ticks = 0;
  const yields: number[] = [];
  const context = { sampleRate: 8192, _duration: 0.5, _currentTime: 0, emit: () => { ticks++; clock += 1; } };
  const longest = await FM.renderCost.renderClock(context, { sliceMs: 4, clock: () => clock, wait: async () => { yields.push(ticks); } });
  assert.equal(ticks, 33, "every tick of the duration, as Tone's own clock runs them");
  assert.ok(longest <= 4, `longest slice ${longest} ms`);
  assert.ok(yields.length >= 8, `${yields.length} yields`);
  for (let i = 1; i < yields.length; i++) assert.ok(yields[i] - yields[i - 1] <= 4, "never more than 4 ticks (4 ms) between yields");
  // Without sliceMs it never yields (the CI's render cost, timed apart from the ticks).
  const idle = { sampleRate: 8192, _duration: 0.5, _currentTime: 0, emit: () => {} };
  let waited = 0;
  await FM.renderCost.renderClock(idle, { wait: async () => { waited++; } });
  assert.equal(waited, 0);

  // The probe asks for slices of SLICE_MS, a few milliseconds.
  const measure = FM.renderCost.measure;
  let asked: any = null;
  FM.renderCost.measure = async (_tone: unknown, _sheet: unknown, options: any) => {
    asked = options;
    return { ratio: 0.2 };
  };
  try {
    assert.deepEqual(await probe.measure({}, { sheet: {}, bpm: 90, seconds: 2 }, () => 0), { load: 0.2 });
  } finally {
    FM.renderCost.measure = measure;
  }
  assert.ok(probe.SLICE_MS > 0 && probe.SLICE_MS <= 5, `SLICE_MS ${probe.SLICE_MS}`);
  assert.equal(asked.sliceMs, probe.SLICE_MS);

  // A real render with slices: the setup and the ticks both give the event loop its turn along the way.
  const { Tone } = require("./helpers/web-audio.js");
  const { sheet, bpm } = FM.renderCost.demoSheet("bossa", null);
  let turns = 0;
  const result = await FM.renderCost.measure(Tone, sheet, { bpm, quality: AUDIO_LIGHTEST, seconds: 6, sliceMs: 1, wait: async () => { turns++; } });
  assert.ok(result.peak > 0, "it still renders the music");
  assert.ok(turns >= 3, `${turns} turns`);
});

test("a new quality rebuilds the music on a new audio context at its rate; the same one changes nothing", async (t) => {
  // The loudness steering's timer, which Node would keep alive, and the rebuild's handover, moved by hand.
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { Tone, FM } = require("./helpers/web-audio.js");
  require("../scene/samples/samples.js");
  require("../scene/instruments.js");
  require("../scene/multisample.js");
  FM.instruments.create = () => ({ ...FM.renderCost.SYNTHS_ONLY });
  const music = FM.music.create({ quality: { sampleRate: 32000 } });
  assert.deepEqual(music.quality(), { ...AUDIO_DEFAULTS, sampleRate: 32000 });
  await music.start();
  assert.equal(Tone.getContext().rawContext.sampleRate, 32000, "built at the page's quality");
  const { sheet } = FM.renderCost.demoSheet("rock", null);
  music.playSheet(sheet);
  const first = Tone.getContext();
  assert.equal(await music.setQuality({ ...AUDIO_DEFAULTS, sampleRate: 32000 }), false, "the same quality: no rebuild");
  assert.equal(Tone.getContext(), first);
  const rebuilt = music.setQuality(AUDIO_LIGHTEST);
  t.mock.timers.tick(500);
  assert.equal(await rebuilt, true);
  const second = Tone.getContext();
  assert.notEqual(second, first, "a new context");
  assert.equal(second.rawContext.sampleRate, 24000);
  // #462: the old room plays on until the new track comes in, fades out over its first bar, and is then closed.
  assert.notEqual(first.rawContext.state, "closed", "the old one plays while the new one comes in");
  // The new track's bar line (at most a bar and a half away), its first bar and the margin, about 6 s at 96 bpm, and
  // the wait for the old clock's fade, which these mocked seconds do not move: stepped, so each check comes.
  for (let ms = 0; ms < 12_000; ms += 250) t.mock.timers.tick(250);
  for (const until = Date.now() + 2000; Date.now() < until && first.rawContext.state !== "closed"; ) await new Promise((r) => setImmediate(r));
  assert.equal(first.rawContext.state, "closed", "the old one is closed once the new one came in");
  assert.equal(music.current(), sheet, "the same sheet plays on");
  assert.deepEqual(music.quality(), AUDIO_LIGHTEST);
  // Built, nothing playing yet: the room alone is rebuilt at the new rate.
  const quiet = FM.music.create();
  const starting = quiet.start();
  t.mock.timers.tick(500);
  await starting;
  const quietRebuilt = quiet.setQuality({ ...AUDIO_DEFAULTS, sampleRate: 48000 });
  t.mock.timers.tick(500);
  assert.equal(await quietRebuilt, true);
  assert.equal(Tone.getContext().rawContext.sampleRate, 48000);
  assert.equal(quiet.current(), null, "nothing plays until a sheet comes");
  Tone.setContext(new Tone.OfflineContext(2, 0.1, 24000), true);
});

test("the page: a new quality rebuilds its music and is measured again in a hidden frame; Monitor never measures", () => {
  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const s = mainSandbox();
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  s.music.quality = { ...AUDIO_DEFAULTS };
  s.music.current = { genre: "rock" };
  // The defaults again (the hello's): nothing to rebuild, nothing to measure.
  s.link.onMessage({ type: "audio", quality: AUDIO_DEFAULTS });
  assert.equal(s.named("music.setQuality").length, 1);
  s.link.reported.length = 0;
  s.link.onMessage({ type: "audio", quality: AUDIO_LIGHTEST });
  assert.deepEqual(s.music.quality, AUDIO_LIGHTEST, "the music has the new quality");
  assert.equal(s.link.reported.at(-1).type, "music_state", "reported at once");
  assert.equal(s.link.reported.at(-1).load, undefined, "its load is measured again");
  // The probe: a hidden frame of its own, asked once it is ready, its answer reported as `load`.
  s.advance(15_000);
  const frame = s.doc.body.children.at(-1);
  assert.equal(frame.tagName ?? frame.tag, "iframe");
  assert.equal(frame.src, "load-probe.html");
  assert.equal(frame.hidden, true);
  const posted: any[] = [];
  frame.contentWindow = { postMessage: (m: any, origin: string) => posted.push([m, origin]) };
  const answer = (data: any, source = frame.contentWindow, origin = "http://127.0.0.1:8081") => s.windowListeners.message({ source, origin, data });
  answer({ type: "load_probe_ready" }, frame.contentWindow, "http://evil.example");
  assert.equal(posted.length, 0, "another origin is not the probe");
  answer({ type: "load_probe_ready" });
  assert.equal(posted[0][0].type, "load_probe");
  assert.deepEqual(posted[0][0].quality, AUDIO_LIGHTEST);
  assert.deepEqual(posted[0][0].sheet, { genre: "rock" });
  assert.equal(posted[0][1], "http://127.0.0.1:8081", "to its own origin only");
  answer({ type: "load_probe_result", load: 0.31 });
  assert.equal(s.doc.body.children.includes(frame), false, "the frame goes");
  s.advance(5000);
  assert.equal(s.link.reported.at(-1).load, 0.31);
  // A probe that never answers is given up, and the load stays what it was.
  s.advance(10 * 60_000);
  const stuck = s.doc.body.children.at(-1);
  assert.notEqual(stuck, frame);
  s.advance(30_000);
  assert.equal(s.doc.body.children.includes(stuck), false, "given up after its timeout");
  assert.equal(s.link.reported.at(-1).load, 0.31);

  const monitor = mainSandbox({ search: "?embed=monitor" });
  monitor.music.current = { genre: "rock" };
  monitor.music.quality = { ...AUDIO_DEFAULTS };
  monitor.advance(60_000);
  assert.equal(monitor.doc.body.children.length, 0, "Monitor's copy never measures");
});
