// A library track on air (#485, C5): its title is the catalog's own template ("Cumbia tranqui"), and no file name,
// prompt or artist reaches the overlay, the strip, the public feed or `tracks`; genres.namesArtist and the public
// feed's schema still pass. In Sala de escucha its history row shows that title and its library id, and rating it
// writes the manifest's rating.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { artistNamedIn } from "../controller/artists.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { Library, libraryTitle, VIBES } from "../controller/library.ts";
import { checkFeedBody, checkFeedMessage } from "../controller/public-feed.ts";
import { SettingsStore } from "../controller/settings.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { UsageLog } from "../controller/usage.ts";
import { screenTextProblem } from "../controller/validation.ts";
import { libraryTrack, writeLibrary } from "./helpers/library-fixtures.mjs";

const require = createRequire(import.meta.url);
const genres = require("../scene/genres.js");
const catalog = require("../scene/catalog.js");
const messages = require("../scene/messages.js");
const MIN = 60_000;
const PROMPT = "instrumental jazz trio, brushed snare, warm upright bass, SECRETPROMPTWORD";
test("C5: every bucket's title is the catalog's template, and it names no artist", () => {
  const values = genres.ORDER.flatMap((g: string) => [g, ...(genres.STYLES[g] || []).slice(1).map((s: string) => `${g}/${s}`)]);
  for (const value of values) {
    for (const vibe of VIBES) {
      const title = libraryTitle(value, vibe);
      const [g, style] = value.split("/");
      assert.equal(title.toLowerCase(), `${genres.get(g, style).name} ${vibe}`.toLowerCase(), value);
      assert.equal(title[0], title[0].toUpperCase());
      assert.ok(title.length <= catalog.TITLE_MAX, title);
      assert.equal(artistNamedIn(title), null, title);
      assert.ok(!genres.namesArtist(title), title);
      assert.equal(screenTextProblem(title), null, title);
    }
  }
  assert.equal(libraryTitle("cumbia", "tranqui"), "Cumbia tranqui");
  assert.equal(libraryTitle("electronic", "de noche"), "Electrónica de noche");
});

test("C5: the scene takes a library track's title and id, nothing else, and its strip names the genre and vibe", () => {
  const m = messages.validate({ type: "library_track", number: 7, id: "jazz-tranqui-01", title: "Jazz tranqui", gainDb: 1.5, crossfadeSeconds: 4, file: "jazz-tranqui/jazz-tranqui-01.mp3", prompt: PROMPT, url: "http://evil.example/x.mp3" });
  assert.deepEqual(m, { type: "library_track", number: 7, id: "jazz-tranqui-01", title: "Jazz tranqui", gainDb: 1.5, crossfadeSeconds: 4 });
  assert.equal(messages.validate({ type: "library_track", number: 7, id: "../library.json", title: "x", gainDb: 0, crossfadeSeconds: 4 }), null);
  assert.equal(messages.validate({ type: "library_track", number: 7, id: "jazz-tranqui-01", title: "", gainDb: 0, crossfadeSeconds: 4 }), null);

  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const s = mainSandbox();
  s.link.onConnection(true);
  s.link.onMessage({ type: "hello", mode: "production" });
  s.link.onMessage({ type: "round", round: 1, scene: { waves: 0.4, estelita: "watching_sea", time_of_day: "auto" }, music: { genre: "jazz", vibe: "chill", bpm: 80 }, screen: "" });
  s.link.onMessage({ type: "track", number: 7, title: "Jazz tranqui" });
  s.link.onMessage(m);
  assert.deepEqual(JSON.parse(JSON.stringify(s.named("overlay.track").at(-1))), [7, "Jazz tranqui"]);
  // The strip's "Suena:" line is built from the music (genre, style, vibe), never from the track.
  const playing = s.named("overlay.playing").at(-1)[0];
  assert.deepEqual({ genre: playing.genre, vibe: playing.vibe }, { genre: "jazz", vibe: "chill" });
  const [asked] = s.named("music.playLibrary").at(-1);
  assert.deepEqual(JSON.parse(JSON.stringify(asked)), { id: "jazz-tranqui-01", title: "Jazz tranqui", gainDb: 1.5, crossfadeSeconds: 4, url: "http://127.0.0.1:8081/library/jazz-tranqui-01" });
});

test("C5: on air, the scene, the records and the public feed carry the catalog title and never the file, the prompt or the id's provenance", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-titles-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tracks = ["tranqui", "arriba", "de-noche"].flatMap((vibe) =>
    Array.from({ length: 6 }, (_, i) => ({ ...libraryTrack(`jazz-${vibe}-0${i + 1}`, { durationSeconds: 120 }), provenance: { tool: "ACE-Step", version: "1.5", modelLicense: "Apache-2.0", generatedAt: "2026-12-14", prompt: PROMPT } })),
  );
  writeLibrary(dir, tracks);
  const library = new Library({ dir });
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  let now = Date.now();
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((x) => x.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  async function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      now = next.at;
      next.fn();
      await new Promise((r) => setImmediate(r));
    }
    now = end;
    await new Promise((r) => setTimeout(r, 30));
  }
  const bodies: string[] = [];
  const fetch = async (_url: string, init: { body: string }) => (bodies.push(init.body), { status: 202, ok: true });
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, storage, settings, library, publicFeed: { url: "http://127.0.0.1:1/ingest", token: "t".repeat(32), fetch } });
  const seen: any[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  ws.on("message", (d) => seen.push(JSON.parse(String(d))));
  await new Promise((r) => ws.on("open", r));
  t.after(async () => (ws.terminate(), controller.close(), await storage.close()));
  for (const a of ["@a", "@b", "@c"]) chat.post(a, "pongan jazz");
  await advance(30 * MIN);
  await advance(3 * MIN);

  const lib = seen.filter((m) => m.type === "library_track");
  assert.ok(lib.length >= 2, "library tracks went on air");
  for (const m of lib) assert.match(m.title, /^Jazz (tranqui|arriba|de noche)$/);
  const titles = seen.filter((m) => m.type === "track").slice(-lib.length).map((m) => m.title);
  assert.deepEqual(titles, lib.map((m) => m.title));
  const forbidden = [/\.mp3/, /SECRETPROMPTWORD/, /ACE-Step/, /provenance/, /sha256/];
  const sceneText = JSON.stringify(seen);
  for (const f of forbidden) assert.doesNotMatch(sceneText, f);

  await controller.flushRecords();
  const rows = (await storage.tracks({ pageSize: 50 })).items.filter((r) => r.source === "library");
  assert.equal(rows.length, lib.length);
  for (const r of rows) {
    assert.match(r.title, /^Jazz (tranqui|arriba|de noche)$/);
    assert.ok(lib.some((m) => m.id === r.libraryId));
  }
  for (const f of forbidden) assert.doesNotMatch(JSON.stringify(rows), f);

  await advance(2 * MIN); // the feed flushes
  assert.ok(bodies.length > 0, "the feed sent");
  const sent = bodies.map((b) => JSON.parse(b));
  for (const body of sent) {
    assert.ok(checkFeedBody(body), "every body passes the closed schema");
    for (const message of body.messages) assert.deepEqual(checkFeedMessage(message), { ok: true });
  }
  const blocks = sent.flatMap((b) => b.messages).filter((m: any) => m.type === "block" && m.data.composedBy === "library");
  assert.ok(blocks.length >= 1, "a block composed by the library");
  const feedText = bodies.join("\n");
  for (const f of forbidden) assert.doesNotMatch(feedText, f);
  assert.doesNotMatch(feedText, /jazz-(tranqui|arriba|de-noche)-0\d/, "no library id on the public site");
});

test("C5: Sala de escucha's history shows a library row with its title and id, and rating it writes the manifest", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(dir, [libraryTrack("cumbia-tranqui-01", { rating: 2 })]);
  const library = new Library({ dir });
  const storage = await openTestStorage();
  const rowId = await storage.recordLibraryTrack({ at: Date.now(), number: 3, libraryId: "cumbia-tranqui-01", genre: "cumbia", vibe: "chill", bpm: 90, title: "Cumbia tranqui", block: 2, votes: { genre: { cumbia: 3 } } });
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development", storage });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, library });
  await new Promise((r) => control.server.once("listening", r));
  t.after(async () => (control.close(), controller.close(), await storage.close()));
  const base = `http://127.0.0.1:${(control.server.address() as { port: number }).port}`;
  const list = await (await fetch(`${base}/api/tracks`)).json();
  const row = list.items.find((x: any) => x.id === rowId);
  assert.equal(row.title, "Cumbia tranqui");
  assert.equal(row.source, "library");
  assert.equal(row.libraryId, "cumbia-tranqui-01");
  assert.equal(row.rating, 2, "the manifest's rating");
  const rated = await fetch(`${base}/api/tracks/rate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: rowId, rating: 5 }) });
  assert.equal(rated.status, 200);
  assert.equal(library.get("cumbia-tranqui-01")?.rating, 5);
  assert.equal((await (await fetch(`${base}/api/tracks`)).json()).items.find((x: any) => x.id === rowId).rating, 5);
  // Its player is the library's audio, never a sheet.
  assert.equal((await fetch(`${base}/api/tracks/${rowId}/sheet`)).status, 404);
});

test("the scene asks for a library track at its socket's host: https for a wss:// socket, nothing for a bad one", () => {
  const { mainSandbox } = require("./helpers/main-sandbox.js");
  const lib = { type: "library_track", number: 2, id: "jazz-tranqui-01", title: "Jazz tranqui", gainDb: 0, crossfadeSeconds: 4 };
  const home = mainSandbox({ search: "?ws=wss://home.tail1234.ts.net:8445" });
  home.link.onMessage(lib);
  assert.equal(home.named("music.playLibrary").at(-1)[0].url, "https://home.tail1234.ts.net:8445/library/jazz-tranqui-01");
  const bad = mainSandbox({ search: "?ws=javascript:alert(1)" });
  bad.link.onMessage(lib);
  assert.equal(bad.named("music.playLibrary").length, 0);
});
