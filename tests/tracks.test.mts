// The Listening room's records (docs/SPEC.md 4.6): every track that played, how it was made and its rating.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { SimulatedChat } from "../controller/chat.ts";
import { createComposer } from "../controller/composer.ts";
import { startController } from "../controller/controller.ts";
import { MUSIC_DEFAULTS } from "../controller/music-settings.ts";
import { handleRecords } from "../controller/records-api.ts";
import { Storage, MIGRATIONS } from "../controller/storage.ts";
import { MIGRATIONS as DB_MIGRATIONS, openDatabase } from "../controller/store/db.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const PORTS = await freePorts(1);

const sheetFor = (genre: string, vibe: string, seed = 1) => sheets.generate({ genre, vibe, bpm: 90, minutes: 4, seed });
const track = (over: Record<string, any> = {}) => ({
  at: ar("2026-10-24T21:00:00"),
  number: 2,
  sheet: sheetFor("cumbia", "upbeat"),
  bpm: 94,
  profile: "andres_calamaro",
  source: "claude" as const,
  engine: "api",
  model: "claude-haiku-4-5",
  brief: { genre: "cumbia", vibe: "upbeat", bpm: 94, target_bars: 117, controls: { creativity: 0.55, repetition: 0.5, complexity: 0.5, surprises: 0.35 }, title_hint: "Cumbia del muelle" },
  round: 7,
  votes: { genre: { cumbia: 4, bossa: 1 }, vibe: { upbeat: 3 } },
  costUsd: 0.0042,
  ...over,
});

async function serve(storage: Storage) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!(await handleRecords(`${req.method} ${url.pathname}`, url, res, storage))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const get = async (p: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    return { status: res.status, body: await res.json() };
  };
  return { get, close: () => server.close() };
}

test("migration 5 adds the tracks table to a database at version 4, keeping its data", () => {
  const db = openDatabase(":memory:");
  assert.equal(MIGRATIONS.length, 5);
  assert.equal(DB_MIGRATIONS, MIGRATIONS);
  const columns = (db.prepare("PRAGMA table_info(tracks)").all() as { name: string }[]).map((c) => c.name);
  for (const c of ["played_at", "number", "title", "genre", "vibe", "bpm", "profile", "source", "engine", "model", "brief", "round", "votes", "cost_usd", "sheet", "rating", "rated_at"]) assert.ok(columns.includes(c), c);
  db.close();
  // From version 4: the earlier migrations only, a round in it, then the radio opens it.
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-tracks-")), "diluxone.db");
  const Database = require("better-sqlite3");
  const old = new Database(file);
  for (const m of MIGRATIONS.slice(0, 4)) old.exec(m);
  old.pragma("user_version = 4");
  old.prepare("INSERT INTO daily_stats (day, data) VALUES ('2026-10-01', '{}')").run();
  old.close();
  const s = Storage.open(file);
  assert.equal(s.version(), 5);
  assert.ok(s.dailyStore().load("2026-10-01"));
  assert.equal(s.tracks({}).total, 0);
  s.close();
});

test("tracks are listed newest first, paged, with every field the Listening room shows (C1)", () => {
  const s = Storage.open(":memory:");
  for (let i = 0; i < 5; i++) s.recordTrack(track({ at: ar("2026-10-24T21:00:00") + i * 300_000, number: i + 1, sheet: sheetFor("cumbia", "upbeat", i + 1) }));
  const first = s.tracks({ page: 1, pageSize: 2 });
  assert.equal(first.total, 5);
  assert.equal(first.items.length, 2);
  assert.deepEqual(first.items.map((t) => t.number), [5, 4]);
  assert.deepEqual(s.tracks({ page: 3, pageSize: 2 }).items.map((t) => t.number), [1]);
  const t = first.items[0];
  const summary = sheets.summary(sheetFor("cumbia", "upbeat", 5));
  assert.deepEqual(t.style, { key: summary.key, mode: summary.mode, progression: summary.progression, grooves: summary.grooves, instruments: summary.instruments });
  assert.equal(t.title, summary.title);
  assert.equal(t.genre, "cumbia");
  assert.equal(t.vibe, "upbeat");
  assert.equal(t.bpm, 94);
  assert.equal(t.profile, "andres_calamaro");
  assert.equal(t.source, "claude");
  assert.equal(t.engine, "api");
  assert.equal(t.model, "claude-haiku-4-5");
  assert.deepEqual(t.brief, track().brief);
  assert.equal(t.at, ar("2026-10-24T21:20:00"));
  assert.equal(t.time, "2026-10-24 21:20:00");
  assert.equal(t.round, 7);
  assert.deepEqual(t.votes, { genre: { cumbia: 4, bossa: 1 }, vibe: { upbeat: 3 } });
  assert.equal(t.costUsd, 0.0042);
  assert.equal(t.rating, null);
  // The sheet as it played, for the player.
  assert.deepEqual(s.trackSheet(t.id), sheetFor("cumbia", "upbeat", 5));
  assert.equal(s.trackSheet(999), null);
  // A procedural track of the timer: no round, no vote, no engine.
  const id = s.recordTrack(track({ source: "procedural", engine: null, model: null, round: null, votes: null, profile: null, costUsd: 0 }));
  assert.deepEqual({ ...s.track(id), id: 0 }, { ...s.track(id), id: 0, source: "procedural", engine: null, model: null, round: null, votes: { genre: {}, vibe: {} }, profile: null, costUsd: 0 });
  assert.throws(() => s.recordTrack(track({ sheet: { ...sheetFor("cumbia", "upbeat"), genre: "polka" } })), RangeError);
});

test("GET /api/tracks pages newest first and GET /api/tracks/<id>/sheet gives the sheet (C1)", async () => {
  const s = Storage.open(":memory:");
  const ids = [1, 2, 3].map((n) => s.recordTrack(track({ at: ar("2026-10-24T21:00:00") + n * 60_000, number: n, sheet: sheetFor("lofi", "night", n) })));
  const api = await serve(s);
  try {
    const page = await api.get("/api/tracks?page=1&pageSize=2");
    assert.equal(page.status, 200);
    assert.equal(page.body.total, 3);
    assert.equal(page.body.pageSize, 2);
    assert.deepEqual(page.body.items.map((t: any) => t.number), [3, 2]);
    for (const key of ["title", "style", "genre", "vibe", "bpm", "profile", "engine", "model", "brief", "at", "round", "votes", "costUsd", "rating"]) assert.ok(key in page.body.items[0], key);
    assert.equal((await api.get("/api/tracks?pageSize=100000")).body.pageSize, 500, "capped like the other records");
    const sheet = await api.get(`/api/tracks/${ids[0]}/sheet`);
    assert.equal(sheet.status, 200);
    assert.deepEqual(sheet.body, sheetFor("lofi", "night", 1));
    assert.equal((await api.get("/api/tracks/999/sheet")).status, 404);
    assert.equal((await api.get("/api/tracks/1/sheet.json")).status, 404);
  } finally {
    api.close();
  }
});

test("each track the controller plays is recorded with its round, vote counts, profile, engine and brief (C1)", async () => {
  const chat = new SimulatedChat();
  const storage = Storage.open(":memory:");
  const usage = { inputTokens: 1, outputTokens: 900, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.003, model: "claude-haiku-4-5", engine: "api" as const };
  const composer = createComposer({
    brain: async (input: any) => ({ ok: true as const, durationMs: 5, usage, decision: sheets.generate({ genre: input.genre, vibe: input.vibe, bpm: input.bpm, minutes: 4, seed: 3 }) }),
    settings: () => MUSIC_DEFAULTS,
  });
  const decide = async (input: any) => ({ ok: true as const, durationMs: 1, decision: { round: input.round, screen: "suena cumbia", chat_reply: null } });
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: PORTS[0], roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, composer, storage, musicSettings: () => MUSIC_DEFAULTS });
  const settle = () => new Promise((r) => setTimeout(r, 80));
  try {
    await settle();
    const start = storage.tracks({}).items;
    assert.equal(start.length, 1, "the first track, by the generator (nobody in the chat yet)");
    assert.deepEqual([start[0].source, start[0].round, start[0].engine, start[0].model], ["procedural", null, null, null]);
    chat.post("@ana", "pongan cumbia");
    chat.post("@beto", "cumbia porfa");
    chat.post("@caro", "cumbia arriba");
    chat.post("@dani", "pongan lofi");
    controller.runNow();
    await settle();
    await settle();
    const [last] = storage.tracks({}).items;
    assert.equal(last.genre, "cumbia");
    assert.equal(last.source, "claude");
    assert.equal(last.round, 1);
    assert.equal(last.vibe, "upbeat");
    assert.deepEqual(last.votes, { genre: { cumbia: 3, lofi: 1 }, vibe: { upbeat: 1 } });
    assert.equal(last.engine, "api");
    assert.equal(last.model, "claude-haiku-4-5");
    assert.equal(last.costUsd, 0.003);
    assert.equal(last.brief.genre, "cumbia");
    assert.equal(last.brief.target_bars, sheets.targetBars(last.brief.bpm, MUSIC_DEFAULTS.trackMinutes));
    assert.deepEqual(Object.keys(last.brief).sort(), ["bpm", "controls", "genre", "target_bars", "vibe"]);
    assert.equal(last.number, start[0].number + 1);
    // The timer's next track of the same music: no round behind it.
    controller.composeNow();
    await settle();
    assert.equal(storage.tracks({}).items[0].round, null);
  } finally {
    controller.close();
  }
});

test("a track record that fails never stops the track", async () => {
  const chat = new SimulatedChat();
  const lines: string[] = [];
  const storage = Storage.open(":memory:");
  storage.recordTrack = () => {
    throw new Error("disk full");
  };
  const composer = createComposer({ brain: async () => ({ ok: false as const, error: "off", usageLimit: false, durationMs: 1 }), settings: () => MUSIC_DEFAULTS });
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "x", usageLimit: false, durationMs: 0 }), wsPort: PORTS[0], roundSeconds: 30, maxPerHour: 20, weather: false, log: (l) => lines.push(l), composer, musicSettings: () => MUSIC_DEFAULTS, storage });
  const composed: any[] = [];
  controller.on("composition", (c: any) => composed.push(c));
  try {
    await new Promise((r) => setTimeout(r, 80));
    controller.composeNow();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(composed.length, 1, "the track still played");
    assert.ok(lines.some((l) => l.includes('"trackRecordError":"Error"')));
    assert.ok(!lines.some((l) => l.includes("disk full")));
  } finally {
    controller.close();
  }
});

test("the player's scene files are served read-only by an explicit list, and nothing else of the scene (C1)", async () => {
  const { SCENE_FILES, startControlServer } = await import("../controller/control-server.ts");
  const { UsageLog } = await import("../controller/usage.ts");
  const fs = await import("node:fs");
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "x", usageLimit: false, durationMs: 0 }), wsPort: 0, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {} });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}) });
  await new Promise((r) => control.server.once("listening", r));
  const base = `http://127.0.0.1:${(control.server.address() as { port: number }).port}`;
  try {
    const inventory = JSON.parse(fs.readFileSync(new URL("../scene/samples/INVENTORY.json", import.meta.url), "utf8")).files;
    assert.equal(SCENE_FILES.size, 9 + inventory.length);
    for (const [url, file] of SCENE_FILES) assert.match(file, /^scene\/(vendor\/Tone\.js|[a-z-]+\.js|samples\/samples\.js|samples\/[a-z]+(\/[A-Za-z0-9_-]+)+\.ogg)$/, url);
    const tone = await fetch(`${base}/scene/Tone.js`);
    assert.equal(tone.status, 200);
    assert.match(tone.headers.get("content-type") || "", /javascript/);
    assert.equal(Buffer.from(await tone.arrayBuffer()).length, fs.statSync(new URL("../scene/vendor/Tone.js", import.meta.url)).size);
    const sample = await fetch(`${base}/samples/${inventory[0].file}`);
    assert.equal(sample.status, 200);
    assert.equal(sample.headers.get("content-type"), "audio/ogg");
    for (const p of ["/scene/main.js", "/scene/index.html", "/scene/vendor/Tone.js", "/samples/INVENTORY.json", "/samples/LICENSES.md", "/scene/", "/samples/", "/scene/%2e%2e/package.json", "/samples/../controller/storage.ts"]) {
      assert.equal((await fetch(`${base}${p}`)).status, 404, p);
    }
    assert.equal((await fetch(`${base}/scene/music.js`, { method: "POST" })).status, 404, "read-only");
  } finally {
    control.close();
    controller.close();
  }
});

test("a rating is kept across a reopened database, and only 1 to 5 or null is taken (C2)", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-tracks-")), "diluxone.db");
  const a = Storage.open(file);
  const id = a.recordTrack(track());
  assert.deepEqual(a.rateTrack(id, 4, ar("2026-10-24T22:00:00")), { id, old: null, rating: 4 });
  assert.deepEqual(a.rateTrack(id, 2, ar("2026-10-24T22:05:00")), { id, old: 4, rating: 2 });
  for (const bad of [0, 6, 2.5, "3", undefined, true, {}]) assert.throws(() => a.rateTrack(id, bad), RangeError, String(bad));
  assert.throws(() => a.rateTrack(0, 3), RangeError);
  assert.equal(a.rateTrack(999, 3), null);
  a.close();
  // The stream restarts: the rating is still there.
  const b = Storage.open(file);
  assert.equal(b.track(id)!.rating, 2);
  assert.equal(b.track(id)!.ratedAt, ar("2026-10-24T22:05:00"));
  assert.deepEqual(b.rateTrack(id, null, ar("2026-10-24T22:10:00")), { id, old: 2, rating: null });
  assert.equal(b.track(id)!.ratedAt, null);
  b.close();
});

test("POST /api/tracks/rate saves the rating and audits who made it with the old and new rating (C2)", async () => {
  const { startControlServer } = await import("../controller/control-server.ts");
  const { createAdminGuard } = await import("../controller/admin-guard.ts");
  const { UsageLog } = await import("../controller/usage.ts");
  const storage = Storage.open(":memory:");
  const id = storage.recordTrack(track());
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain: async () => ({ ok: false as const, error: "x", usageLimit: false, durationMs: 0 }), wsPort: 0, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, mode: "development", storage });
  const guard = createAdminGuard({ mode: "development", storage, now: () => ar("2026-10-24T22:00:00") });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const base = `http://127.0.0.1:${(control.server.address() as { port: number }).port}`;
  const rate = (body: unknown) => fetch(`${base}/api/tracks/rate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const audits = () => storage.auditPage({ from: "2026-10-24", to: "2026-10-24" }).items.filter((a) => a.action === "track.rate");
  try {
    const first = await rate({ id, rating: 5 });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).rating, 5);
    await rate({ id, rating: 3 });
    const [last, before] = audits();
    assert.equal(last.actor, "dev-local");
    assert.equal(last.target, String(id));
    assert.deepEqual(last.details, { id, old: 5, rating: 3 });
    assert.deepEqual(before.details, { id, old: null, rating: 5 });
    // The page reloads: the list says 3.
    assert.equal((await (await fetch(`${base}/api/tracks`)).json()).items[0].rating, 3);
    for (const bad of [{ id, rating: 0 }, { id, rating: 6 }, { id, rating: 4.5 }, { id, rating: "4" }, { id }, { id: "1", rating: 4 }, { rating: 4 }]) {
      assert.equal((await rate(bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await rate({ id: 999, rating: 4 })).status, 404);
    assert.equal(audits().length, 2, "a refused rating is not audited");
    assert.equal(storage.track(id)!.rating, 3);
    assert.equal((await rate({ id, rating: null })).status, 200);
    assert.deepEqual(audits()[0].details, { id, old: 3, rating: null });
  } finally {
    control.close();
    controller.close();
  }
});
