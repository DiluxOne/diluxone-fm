// The library on air (#485, C3): a block whose bucket (genre and vibe) has at least library.minApproved approved
// tracks plays only those, shuffled and weighted by rating, never the same one twice within the block nor within
// library.repeatHours, crossfading library.crossfadeSeconds between them; a bucket below that number plays composed
// music as today. The selection is a pure function (controller/library.ts pickLibraryTrack); the scene's library
// voice (scene/music.js playLibrary) crossfades under the Tone stub.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { createComposer } from "../controller/composer.ts";
import { startController } from "../controller/controller.ts";
import { libraryBucket, pickLibraryTrack, bucketForMusic, type LibraryTrack } from "../controller/library.ts";
import { MUSIC_DEFAULTS } from "../controller/music-settings.ts";
import { SettingsStore } from "../controller/settings.ts";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const HOUR = 3_600_000;
const MIN = 60_000;
const NOW = Date.parse("2026-12-16T21:00:00-03:00");
// The controller starts at a fixed Argentina 13:00, never the real time: in part of the 18:30 to 20:30 slot the radio's
// own schedule (scene/autopilot.js) is already jazz tranqui, so the library played before the vote and the tests failed.
const START = Date.parse("2026-12-16T13:00:00-03:00");

const bucket = (n: number, rating: number | null = null, status = "approved") =>
  Array.from({ length: n }, (_, i) => libraryTrack(`cumbia-tranqui-${String(i + 1).padStart(2, "0")}`, { status, rating })) as LibraryTrack[];
// A seeded random, so a test of the weights is the same every run.
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

// ---- the selection ---------------------------------------------------------------------------------------------

test("C3: the selection never repeats a track within the block, and plays only approved ones", () => {
  const tracks = [...bucket(6), libraryTrack("cumbia-tranqui-07", { status: "pending" }), libraryTrack("cumbia-tranqui-08", { status: "discarded" })] as LibraryTrack[];
  const history: { id: string; at: number; block: number }[] = [];
  const rng = seeded(7);
  for (let i = 0; i < 6; i++) {
    const at = NOW + i * 4 * MIN;
    const pick = pickLibraryTrack(tracks, history, at, { repeatHours: 0, block: 5 }, rng)!;
    assert.ok(pick, "a track");
    assert.equal(pick.status, "approved");
    assert.ok(!history.some((h) => h.id === pick.id), `${pick.id} twice in the block`);
    history.push({ id: pick.id, at, block: 5 });
  }
  assert.equal(new Set(history.map((h) => h.id)).size, 6);
  // Every one played in this block: the one played longest ago comes back, never the last one.
  const seventh = pickLibraryTrack(tracks, history, NOW + 30 * MIN, { repeatHours: 0, block: 5 }, rng)!;
  assert.equal(seventh.id, history[0].id);
  // Nothing approved: nothing to play.
  assert.equal(pickLibraryTrack(bucket(3, null, "pending"), [], NOW, { repeatHours: 3, block: 1 }, rng), null);
});

test("C3: a track played within repeatHours is not picked again, even in a new block; after that it can be", () => {
  const tracks = bucket(6);
  // Five played in the last 3 hours (other blocks): only the sixth may play.
  const history = tracks.slice(0, 5).map((t, i) => ({ id: t.id, at: NOW - (i + 1) * 30 * MIN, block: 1 + i }));
  for (let seed = 1; seed < 40; seed++) assert.equal(pickLibraryTrack(tracks, history, NOW, { repeatHours: 3, block: 9 }, seeded(seed))!.id, "cumbia-tranqui-06");
  // Four hours later they are all free again.
  const later = new Set<string>();
  for (let seed = 1; seed < 80; seed++) later.add(pickLibraryTrack(tracks, history, NOW + 4 * HOUR, { repeatHours: 3, block: 9 }, seeded(seed))!.id);
  assert.equal(later.size, 6);
  // All excluded by the hours but none in this block: the one played longest ago.
  const all = tracks.map((t, i) => ({ id: t.id, at: NOW - (i + 1) * 20 * MIN, block: 1 }));
  assert.equal(pickLibraryTrack(tracks, all, NOW, { repeatHours: 3, block: 2 }, seeded(3))!.id, "cumbia-tranqui-06");
});

test("C3: higher-rated tracks are picked more often (unrated counts as 3)", () => {
  const tracks = [libraryTrack("cumbia-tranqui-01", { rating: 5 }), libraryTrack("cumbia-tranqui-02", { rating: 1 }), libraryTrack("cumbia-tranqui-03")] as LibraryTrack[];
  const counts: Record<string, number> = {};
  const rng = seeded(11);
  for (let i = 0; i < 3000; i++) {
    const id = pickLibraryTrack(tracks, [], NOW, { repeatHours: 3, block: 1 }, rng)!.id;
    counts[id] = (counts[id] || 0) + 1;
  }
  assert.ok(counts["cumbia-tranqui-01"] > counts["cumbia-tranqui-03"], JSON.stringify(counts));
  assert.ok(counts["cumbia-tranqui-03"] > counts["cumbia-tranqui-02"], JSON.stringify(counts));
  // Close to 5 : 3 : 1.
  assert.ok(Math.abs(counts["cumbia-tranqui-01"] / 3000 - 5 / 9) < 0.05, JSON.stringify(counts));
});

test("the bucket of the music on air: the genre (a style but the first) and the library's vibe word", () => {
  assert.equal(bucketForMusic({ genre: "cumbia", vibe: "chill" }), "cumbia-tranqui");
  assert.equal(bucketForMusic({ genre: "cumbia", style: "clasica", vibe: "night" }), "cumbia-de-noche");
  assert.equal(bucketForMusic({ genre: "cumbia", style: "villera", vibe: "upbeat" }), "cumbia-villera-arriba");
  assert.equal(bucketForMusic({ genre: "jazz", vibe: "nope" }), null);
});

// ---- the controller: the block plays the library, or composes below the threshold --------------------------------

function fakeClock(start: number) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setTimeout(r, 30));
    },
  };
}

function listen(port: number): Promise<{ messages: any[]; close: () => void }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const messages: any[] = [];
    ws.on("message", (data) => messages.push(JSON.parse(String(data))));
    ws.on("open", () => resolve({ messages, close: () => ws.terminate() }));
  });
}

// Jazz in every vibe, `approved` of each approved (120 s long), the rest pending; `named`: each with a name (#501).
async function jazzLibrary(t: { after: (fn: () => void) => void }, approved: number, named = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-onair-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tracks = ["tranqui", "arriba", "de-noche"].flatMap((vibe) =>
    Array.from({ length: 8 }, (_, i) => ({
      ...libraryTrack(`jazz-${vibe}-${String(i + 1).padStart(2, "0")}`, { status: i < approved ? "approved" : "pending", durationSeconds: 120, gainDb: 1.5 }),
      ...(named && { name: `Faro ${vibe} número ${"ABCDEFGH"[i]}`.padEnd(40, "o") }),
    })),
  );
  return openTestLibrary(dir, tracks);
}

function composer(calls: { genre: string; vibe: string }[]) {
  let seed = 100;
  return createComposer({
    settings: () => ({ ...MUSIC_DEFAULTS, composer: "claude" }),
    brain: async (input: any) => {
      calls.push({ genre: input.genre, vibe: input.vibe });
      return { ok: true as const, decision: { ...sheets.generate({ genre: input.genre, vibe: input.vibe, bpm: 84, minutes: 3, seed: ++seed }), title: "Gaviotas sobre el muelle" }, durationMs: 10, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.001, model: "claude-haiku-4-5", engine: "api" as const } };
    },
  });
}

// The tracks are approved while the vote is open (#561): with approved jazz from the start the schedule would play
// it before any vote. At 21:00 the schedule's lofi is composed until then.
async function voteJazz(t: { after: (fn: () => void) => void }, approved: number, named = false) {
  const library = await jazzLibrary(t, 0, named);
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const clock = fakeClock(NOW);
  const calls: { genre: string; vibe: string }[] = [];
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } });
  const controller = await startController({
    chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, storage, composer: composer(calls), settings, library,
    musicSettings: () => ({ ...MUSIC_DEFAULTS, composer: "claude" }),
    engine: () => ({ engine: "api", billing: "api", composerEffort: "low", roundEffort: "low", thinking: false }) as any,
  });
  const scene = await listen(controller.wsPort());
  t.after(() => {
    scene.close();
    controller.close();
  });
  await new Promise((r) => setTimeout(r, 50));
  for (const a of ["@a", "@b", "@c"]) chat.post(a, "pongan jazz");
  await library.setStatusMany(library.tracks().filter((x) => Number(x.id.slice(-2)) <= approved).map((x) => x.id), "approved");
  await clock.advance(25 * MIN); // the vote closes
  const composedAtClose = calls.length;
  await clock.advance(5 * MIN); // the boundary: block 2 is jazz
  return { controller, storage, scene, clock, calls, composedAtClose, chat };
}

test("C3: a block whose bucket has minApproved approved tracks plays them, crossfading, with no repeat and no composer call", async (t) => {
  const { scene, storage, clock, calls, composedAtClose, controller } = await voteJazz(t, 6);
  const library = () => scene.messages.filter((m) => m.type === "library_track");
  const first = library().at(-1);
  assert.ok(first, "a library track went to the scene");
  assert.match(first.id, /^jazz-(tranqui|arriba|de-noche)-0[1-6]$/, "only approved tracks of the voted bucket");
  assert.equal(first.title, `Jazz ${first.id.includes("arriba") ? "arriba" : first.id.includes("noche") ? "de noche" : "tranqui"}`);
  assert.equal(first.gainDb, 1.5);
  assert.equal(first.crossfadeSeconds, 4);
  const track = scene.messages.filter((m) => m.type === "track").at(-1);
  assert.equal(track.number, first.number);
  assert.equal(track.title, first.title);
  // No composer call for the library block: not at the close, not at the boundary, not for the next tracks.
  assert.equal(calls.filter((c) => c.genre === "jazz").length, 0, JSON.stringify(calls));
  assert.equal(composedAtClose, calls.length);
  const sheetsBefore = scene.messages.filter((m) => m.type === "track_sheet").length;

  // The next one comes crossfadeSeconds before the end (120 s − 4 s), each a different track, within the block.
  await clock.advance(116_000);
  assert.equal(library().length >= 2, true);
  for (let i = 0; i < 4; i++) await clock.advance(116_000);
  const ids = library().map((m) => m.id);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 6, `no repeat within the block: ${ids}`);
  assert.equal(scene.messages.filter((m) => m.type === "track_sheet").length, sheetsBefore, "no sheet meanwhile");
  assert.equal(calls.filter((c) => c.genre === "jazz").length, 0);
  // Each kept in the records as the library's, with its id.
  await new Promise((r) => setTimeout(r, 20)); // the records are written in the background
  const kept = (await storage.tracks({ pageSize: 50 })).items.filter((x) => x.source === "library");
  assert.deepEqual(kept.map((x) => x.libraryId).sort(), [...ids].sort());
  assert.ok(kept.every((x) => x.genre === "jazz" && x.title === first.title));

  // The scene tells the controller a track ended: the next one comes at once.
  const before = library().length;
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "track_ended", id: library().at(-1).id }));
  await new Promise((r) => setTimeout(r, 80));
  ws.terminate();
  assert.equal(library().length, before + 1);
  // A scene that (re)connects gets the library track on air, never a stale sheet.
  const again = await listen(controller.wsPort());
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(again.messages.filter((m) => m.type === "library_track").at(-1), library().at(-1));
  assert.equal(again.messages.filter((m) => m.type === "track_sheet").length, 0);
  again.close();
  assert.ok(controller.music());
});

// #569: the floor is minApproved only while some bucket reaches it; here none does, so the short buckets play.
test("C3: a bucket below minApproved plays the library when no bucket reaches minApproved (#569's floor)", async (t) => {
  const { scene, calls } = await voteJazz(t, 5);
  assert.match(scene.messages.filter((m) => m.type === "library_track").at(-1)?.id ?? "", /^jazz-/);
  assert.equal(calls.filter((c) => c.genre === "jazz").length, 0, "the composer never wrote the jazz block");
});

// #569: with "Temas ya creados" a vote for a genre the library lacks plays the library's; the music leaves the library
// when an admin turns to "Compuesta en tiempo real".
test("C3: a block that leaves the library composes, and no library track follows the old bucket", async (t) => {
  const { scene, clock, calls, chat, controller } = await voteJazz(t, 6);
  assert.ok(scene.messages.some((m) => m.type === "library_track"));
  controller.store.update({ library: { source: "live" } });
  await clock.advance(30 * MIN); // block 3 opens today's vote: the library's one genre is not enough for options
  for (const a of ["@d", "@e", "@f", "@g"]) chat.post(a, "pongan cumbia");
  await clock.advance(30 * MIN); // the vote closes and the boundary: block 4 is cumbia, composed
  const boundary = scene.messages.length;
  assert.ok(calls.some((c) => c.genre === "cumbia"), "the composer wrote the cumbia block");
  assert.equal(scene.messages.filter((m) => m.type === "track_sheet").at(-1).sheet.genre, "cumbia");
  await clock.advance(10 * MIN);
  assert.equal(scene.messages.slice(boundary).filter((m) => m.type === "library_track").length, 0, "no library track after the boundary");
});

test("C3: minApproved is a live setting: lowered to 5, the same bucket plays the library", async (t) => {
  const library = await jazzLibrary(t, 5);
  const chat = new SimulatedChat();
  const clock = fakeClock(START);
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } });
  const calls: { genre: string; vibe: string }[] = [];
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, composer: composer(calls), settings, library, musicSettings: () => ({ ...MUSIC_DEFAULTS, composer: "claude" }) });
  const scene = await listen(controller.wsPort());
  t.after(() => (scene.close(), controller.close()));
  settings.update({ library: { minApproved: 5 } });
  for (const a of ["@a", "@b"]) chat.post(a, "pongan jazz");
  await clock.advance(30 * MIN);
  assert.match(scene.messages.filter((m) => m.type === "library_track").at(-1)?.id ?? "", /^jazz-/);
  assert.equal(calls.filter((c) => c.genre === "jazz").length, 0);
});

// ---- the scene: the library voice crossfades ----------------------------------------------------------------------

test("C3: the scene's library voice fades in over crossfadeSeconds, fades the sheet out, and crossfades into the next and back", async (t) => {
  // The engine's loudness steering runs on an interval: mocked, so nothing keeps the test running.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { FM, withTone } = require("./helpers/music-sandbox.js");
  const stub = withTone();
  const audios: any[] = [];
  const self = globalThis as any;
  const savedAudio = self.self.Audio;
  self.self.Audio = class {
    src = "";
    crossOrigin: string | null = null;
    paused = true;
    listeners: Record<string, (() => void)[]> = {};
    constructor(src: string) {
      this.src = src;
      audios.push(this);
    }
    addEventListener(kind: string, fn: () => void) {
      (this.listeners[kind] ||= []).push(fn);
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute(name: string) {
      if (name === "src") this.src = "";
    }
  };
  const sources: any[] = [];
  stub.Tone.getContext().createMediaElementSource = (el: unknown) => {
    const s = { el, connected: [] as unknown[], disconnected: false, connect(n: unknown) { this.connected.push(n); }, disconnect() { this.disconnected = true; } };
    sources.push(s);
    return s;
  };
  try {
    const music = FM.music.create();
    await music.start();
    music.set({ genre: "jazz", vibe: "chill", bpm: 80 });
    music.playSheet(sheets.generate({ genre: "jazz", vibe: "chill", bpm: 80, minutes: 2, seed: 3 }));
    stub.fireOnce();
    let started = 0;
    music.playLibrary({ id: "jazz-tranqui-01", title: "Jazz tranqui", gainDb: 2, crossfadeSeconds: 4, url: "http://127.0.0.1:8081/library/jazz-tranqui-01" }, () => started++);
    await new Promise((r) => setImmediate(r));
    assert.equal(audios.length, 1);
    assert.equal(audios[0].src, "http://127.0.0.1:8081/library/jazz-tranqui-01");
    assert.equal(audios[0].crossOrigin, "anonymous");
    assert.equal(audios[0].paused, false);
    assert.equal(started, 1);
    assert.deepEqual(music.current(), { kind: "library", id: "jazz-tranqui-01", title: "Jazz tranqui" });
    // The voice: a gain from 0 to the track's gain over crossfadeSeconds, into the master (no tone shaping) and the meter.
    // The library voices: gains made at 0 that feed the meter (the room's own level gain starts at 0.68).
    const voices = () => stub.nodes.filter((n: any) => n.type === "Gain" && n.args[0] === 0 && n.connected.some((c: any) => c.type === "Meter"));
    const gainNode = voices()[0];
    assert.ok(gainNode, "a gain for the library voice");
    const ramp = gainNode.params.gain.events.find((e: any[]) => e[0] === "linearRampTo");
    assert.equal(ramp[2], 4, "fades in over crossfadeSeconds");
    assert.ok(Math.abs(ramp[1] - 10 ** ((2 + FM.music.LIBRARY_TRIM_DB) / 20)) < 1e-9, "to the track's gain, trimmed for the master");
    const targets = gainNode.connected.map((n: any) => n.type);
    assert.ok(targets.includes("Meter"), "the meter hears it (the watchdogs)");
    assert.ok(!gainNode.connected.some((n: any) => n.type === "Filter"), "never through the tone shaping");

    // The next library track crossfades: the first fades to 0 over crossfadeSeconds and its element stops.
    music.playLibrary({ id: "jazz-tranqui-02", title: "Jazz tranqui", gainDb: 0, crossfadeSeconds: 4, url: "http://127.0.0.1:8081/library/jazz-tranqui-02" });
    await new Promise((r) => setImmediate(r));
    const out = gainNode.params.gain.events.filter((e: any[]) => e[0] === "linearRampTo").at(-1);
    assert.deepEqual([out[1], out[2]], [0, 4]);
    assert.equal(audios.length, 2);
    assert.deepEqual(music.current(), { kind: "library", id: "jazz-tranqui-02", title: "Jazz tranqui" });

    // Back to a sheet: the library voice fades out over its crossfade, and the sheet plays.
    const second = voices()[1];
    assert.equal(voices().length, 2);
    music.playSheet(sheets.generate({ genre: "jazz", vibe: "chill", bpm: 80, minutes: 2, seed: 4 }));
    const back = second.params.gain.events.filter((e: any[]) => e[0] === "linearRampTo").at(-1);
    assert.deepEqual([back[1], back[2]], [0, 4]);
    assert.notEqual(music.current().kind, "library");
  } finally {
    self.self.Audio = savedAudio;
  }
});

test("C3: an approved track whose file is gone never counts toward minApproved", async (t) => {
  const library = await jazzLibrary(t, 6);
  assert.equal(libraryBucket(library, "jazz-tranqui", 6)?.length, 6);
  fs.rmSync(path.join(library.dir, `${library.get("jazz-tranqui-01")!.sha256}.mp3`));
  assert.equal(libraryBucket(library, "jazz-tranqui", 6), null, "five playable tracks: the block composes");
  assert.equal(libraryBucket(library, "jazz-tranqui", 5)?.some((x) => x.id === "jazz-tranqui-01"), false);
});

test("C3: a bucket the scene cannot play stops after a bounded number of picks and composes, until the next block", async (t) => {
  const { scene, clock, calls, controller } = await voteJazz(t, 6);
  const library = () => scene.messages.filter((m) => m.type === "library_track");
  assert.equal(library().length, 1);
  // The scene answers every library track with track_ended at once, the way a missing or blocked file does.
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  await new Promise((r) => ws.on("open", r));
  t.after(() => ws.terminate());
  for (let i = 0; i < 10; i++) {
    const last = library().at(-1);
    ws.send(JSON.stringify({ type: "track_ended", id: last.id, number: last.number }));
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(library().length, 3, "three picks, then no more");
  assert.ok(calls.some((c) => c.genre === "jazz"), "the composer writes the block instead");
  assert.equal(scene.messages.filter((m) => m.type === "track_sheet").at(-1).sheet.genre, "jazz");
  // The rest of the block stays composed, even past a composed track's end.
  await clock.advance(10 * MIN);
  assert.equal(library().length, 3);
  // The next block tries the library again at its start, the same music going on.
  await clock.advance(20 * MIN);
  assert.equal(library().length, 4);
});

test("C3: a late track_ended for an id picked again since never skips it", async (t) => {
  const { scene, controller } = await voteJazz(t, 6);
  const library = () => scene.messages.filter((m) => m.type === "library_track");
  const first = library().at(-1);
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  await new Promise((r) => ws.on("open", r));
  t.after(() => ws.terminate());
  // A report naming the id on air but an older track number is late: nothing changes.
  ws.send(JSON.stringify({ type: "track_ended", id: first.id, number: first.number - 1 }));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(library().length, 1);
  ws.send(JSON.stringify({ type: "track_ended", id: first.id, number: first.number }));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(library().length, 2);
});

// ---- the track's own name on air (#501) --------------------------------------------------------------------

test("C4: a named library track goes on air as \"<template> · <name>\", and the scene takes the longer title", async (t) => {
  const { scene, storage } = await voteJazz(t, 6, true);
  const first = scene.messages.filter((m) => m.type === "library_track").at(-1);
  assert.ok(first, "a library track went to the scene");
  const vibe = first.id.includes("arriba") ? "arriba" : first.id.includes("noche") ? "de noche" : "tranqui";
  const name = `Faro ${first.id.replace(/^jazz-(.+)-\d+$/, "$1")} número ${"ABCDEFGH"[Number(first.id.slice(-2)) - 1]}`.padEnd(40, "o");
  assert.equal(first.name, name);
  assert.equal(first.title, `Jazz ${vibe} · ${name}`);
  const track = scene.messages.filter((m) => m.type === "track").at(-1);
  assert.equal(track.title, first.title);
  // The scene's checks take both messages as they are.
  const messages = require("../scene/messages.js");
  assert.deepEqual(messages.validate(first), first);
  assert.deepEqual(messages.validate(track), track);
  // The records keep the whole title.
  await new Promise((r) => setTimeout(r, 20)); // the records are written in the background
  const kept = (await storage.tracks({ pageSize: 5 })).items.find((x) => x.libraryId === first.id);
  assert.equal(kept?.title, first.title);
});

test("C4: the scene's titles hold the longest template and a 40-character name, and no more", () => {
  const messages = require("../scene/messages.js");
  const catalog = require("../scene/catalog.js");
  const title = `Cumbia santafesina de noche · ${"x".repeat(40)}`;
  assert.ok(title.length <= catalog.TRACK_TITLE_MAX);
  assert.equal(catalog.TRACK_TITLE_MAX, 90);
  assert.equal(catalog.TITLE_MAX, 48, "the brain's and the sheets' limit stays");
  const lib = { type: "library_track", number: 3, id: "cumbia-santafesina-de-noche-01", title, name: "x".repeat(40), gainDb: 0, crossfadeSeconds: 4 };
  assert.deepEqual(messages.validate(lib), lib);
  assert.deepEqual(messages.validate({ type: "track", number: 3, title }), { type: "track", number: 3, title });
  assert.equal(messages.validate({ ...lib, title: "x".repeat(91) }), null);
  assert.equal(messages.validate({ ...lib, name: "x".repeat(41) }), null);
  assert.equal(messages.validate({ ...lib, name: 7 }), null);
  assert.equal(messages.validate({ type: "track", number: 3, title: "x".repeat(91) }), null);
  // Without a name the message is as before.
  const { name: _n, ...plain } = lib;
  assert.deepEqual(messages.validate({ ...plain, title: "Cumbia santafesina de noche" }), { ...plain, title: "Cumbia santafesina de noche" });
});
