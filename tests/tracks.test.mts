// The Listening room's records (docs/SPEC.md 4.6): every track that played, newest first and paginated, with how it
// was made; the sheet for the player; and the controller writing each track it puts on air.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { createComposer } from "../controller/composer.ts";
import { startController } from "../controller/controller.ts";
import { MUSIC_DEFAULTS } from "../controller/music-settings.ts";
import { handleRecords } from "../controller/records-api.ts";
import { Storage } from "../controller/storage.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { UsageLog } from "../controller/usage.ts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");

const MIN = 60_000;
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const T0 = ar("2026-10-25T10:00:00");

export const sheetOf = (genre: string, vibe: string, seed: number) => sheets.generate({ genre, vibe, bpm: 84, minutes: 3, seed });

function track(i: number, over: Record<string, unknown> = {}) {
  return {
    at: T0 + i * 3 * MIN,
    number: i + 1,
    sheet: sheetOf("bossa", "chill", i + 1),
    bpm: 84,
    source: "claude" as const,
    profile: "joao-gilberto",
    engine: "api",
    model: "haiku",
    brief: { genre: "bossa", vibe: "chill", bpm: 84, target_bars: 48, controls: { creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.4 }, title_hint: "Mate en la orilla" },
    round: null,
    block: 3,
    votes: { genre: { bossa: 4, cumbia: 1 }, vibe: { chill: 2 } },
    costUsd: 0.0021,
    ...over,
  };
}

async function serve(storage: Storage) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!(await handleRecords(`${req.method} ${url.pathname}`, url, res, storage, () => T0))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const get = async (p: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { get, close: () => server.close() };
}

test("C1: the tracks come back newest first, paginated, each with every field the Listening room shows", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  for (let i = 0; i < 30; i++) await s.recordTrack(track(i));
  const first = await s.tracks({ page: 1, pageSize: 25 });
  assert.equal(first.total, 30);
  assert.equal(first.items.length, 25);
  assert.deepEqual(first.items.slice(0, 3).map((t) => t.number), [30, 29, 28]);
  const second = await s.tracks({ page: 2, pageSize: 25 });
  assert.deepEqual(second.items.map((t) => t.number), [5, 4, 3, 2, 1]);
  const row = first.items[0];
  assert.deepEqual(Object.keys(row).sort(), ["at", "block", "brief", "costUsd", "engine", "genre", "id", "lastPlayedAt", "model", "number", "plays", "profile", "rating", "ratedAt", "round", "source", "style", "time", "title", "vibe", "votes", "bpm"].sort());
  const sheet = sheetOf("bossa", "chill", 30);
  assert.equal(row.title, sheet.title);
  assert.deepEqual(row.style, { key: sheet.key, mode: sheet.mode, ...(({ progression, grooves, instruments }) => ({ progression, grooves, instruments }))(sheets.summary(sheet)) });
  assert.equal(row.genre, "bossa");
  assert.equal(row.vibe, "chill");
  assert.equal(row.bpm, 84);
  assert.equal(row.profile, "joao-gilberto");
  assert.equal(row.source, "claude");
  assert.equal(row.engine, "api");
  assert.equal(row.model, "haiku");
  assert.deepEqual(row.brief, track(0).brief);
  assert.equal(row.block, 3);
  assert.equal(row.round, null);
  assert.deepEqual(row.votes, { genre: { bossa: 4, cumbia: 1 }, vibe: { chill: 2 } });
  assert.equal(row.costUsd, 0.0021);
  assert.equal(row.rating, null);
  assert.equal(row.time, "2026-10-25 11:27:00");
  // The page size is capped like the other records.
  assert.equal((await s.tracks({ pageSize: 100000 })).pageSize, 500);
  // An unknown genre or vibe is not a track.
  await assert.rejects(s.recordTrack(track(0, { sheet: { ...sheetOf("bossa", "chill", 1), genre: "polka" } })), RangeError);
});

test("C1: GET /api/tracks pages newest first, and GET /api/tracks/<id>/sheet gives the player its sheet", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  for (let i = 0; i < 3; i++) await s.recordTrack(track(i));
  const api = await serve(s);
  try {
    const page = await api.get("/api/tracks?page=1&pageSize=2");
    assert.equal(page.status, 200);
    assert.equal(page.body.total, 3);
    assert.equal(page.body.pageSize, 2);
    assert.deepEqual(page.body.items.map((t: any) => t.number), [3, 2]);
    assert.equal(page.body.items[0].sheet, undefined, "the list carries no sheet: the player asks for it");
    const id = page.body.items[0].id;
    const sheet = await api.get(`/api/tracks/${id}/sheet`);
    assert.equal(sheet.status, 200);
    assert.deepEqual(sheet.body, sheetOf("bossa", "chill", 3));
    assert.ok(sheets.validate(sheet.body, { genre: "bossa", vibe: "chill" }), "the stored sheet plays");
    assert.equal((await api.get("/api/tracks/999/sheet")).status, 404);
    assert.equal((await api.get("/api/tracks/abc/sheet")).status, 404);
  } finally {
    api.close();
  }
});

// A clock the test moves by hand: the pass and block timers run on it.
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

// The real composer over a brain that writes a valid sheet, with the usage the engine reports.
function composer(seen: unknown[] = []) {
  let seed = 100;
  return createComposer({
    settings: () => ({ ...MUSIC_DEFAULTS, composer: "claude" }),
    brain: async (input: any) => {
      seen.push(input);
      return { ok: true as const, decision: { ...sheetOf(input.genre, input.vibe, ++seed), title: "Gaviotas sobre el muelle" }, durationMs: 1200, usage: { inputTokens: 900, outputTokens: 700, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.0042, model: "claude-haiku-4-5", engine: "api" as const } };
    },
  });
}

test("C1: each track the controller puts on air is kept, with the block, the vote as counts, the brief, engine, model and cost", async (t) => {
  const storage = await openTestStorage();
  t.after(() => storage.close());
  const chat = new SimulatedChat();
  const clock = fakeClock(Date.now());
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({
    chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, clock, storage, composer: composer(),
    blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, musicSettings: () => ({ ...MUSIC_DEFAULTS, composer: "claude" }),
    engine: () => ({ engine: "api", billing: "api", composerEffort: "low", roundEffort: "low", thinking: false }) as any,
  });
  try {
    await new Promise((r) => setTimeout(r, 50));
    await controller.flushRecords();
    assert.ok((await storage.tracks({})).total >= 1, "the first track is kept");
    for (const a of ["@a", "@b", "@c"]) chat.post(a, "pongan jazz");
    chat.post("@d", "cumbia");
    await clock.advance(30 * MIN); // the vote closes, and the boundary
    await controller.flushRecords();
    const jazz = (await storage.tracks({})).items.find((t) => t.genre === "jazz")!;
    assert.ok(jazz, "the voted block's first track is kept");
    assert.equal(jazz.block, 2);
    assert.equal(jazz.round, null);
    assert.deepEqual(jazz.votes.genre, { jazz: 3, cumbia: 1 });
    assert.equal(jazz.source, "claude");
    assert.equal(jazz.engine, "api");
    assert.equal(jazz.model, "claude-haiku-4-5");
    assert.equal(jazz.costUsd, 0.0042);
    assert.equal(jazz.title, "Gaviotas sobre el muelle");
    assert.deepEqual(Object.keys(jazz.brief).sort(), ["bpm", "controls", "genre", "target_bars", "vibe"]);
    assert.equal(jazz.brief.genre, "jazz");
    assert.ok(await storage.trackSheet(jazz.id));
  } finally {
    controller.close();
  }
});

test("C1: a track that cannot be kept still plays (the failure is logged by kind only)", async (t) => {
  const storage = await openTestStorage();
  t.after(() => storage.close());
  const lines: string[] = [];
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  storage.recordTrack = async () => {
    throw new Error("disk full @someone");
  };
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: (l) => lines.push(l), storage, composer: composer(), musicSettings: () => MUSIC_DEFAULTS });
  try {
    await new Promise((r) => setTimeout(r, 50));
    await controller.flushRecords();
    assert.ok(controller.runner.track.number >= 1, "the track went on air");
    const line = lines.find((l) => l.includes("track_not_kept"))!;
    assert.ok(line);
    assert.ok(!line.includes("someone") && !line.includes("disk full"));
  } finally {
    controller.close();
  }
});

// The control server as the page reaches it: the admin guard in front, the records in the database.
async function control(storage: Storage) {
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development", storage });
  const guard = createAdminGuard({ mode: "development", storage });
  const server = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => server.server.once("listening", r));
  const base = `http://127.0.0.1:${(server.server.address() as any).port}`;
  const rate = async (body: unknown) => {
    const res = await fetch(`${base}/api/tracks/rate`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { rate, close: () => (server.close(), controller.close()) };
}

test("C2: a rating is kept across a reload and a restart, the change is audited with who made it, and bad ratings are refused", async () => {
  let storage = await openTestStorage();
  const id = await storage.recordTrack(track(0));
  const other = await storage.recordTrack(track(1));
  const app = await control(storage);
  try {
    assert.deepEqual((await app.rate({ id, rating: 4 })).body, { id, old: null, rating: 4 });
    assert.deepEqual((await app.rate({ id, rating: 2 })).body, { id, old: 4, rating: 2 });
    // Refused: out of range, not an integer, a string, missing, an unknown or a malformed id.
    for (const body of [{ id, rating: 0 }, { id, rating: 6 }, { id, rating: 3.5 }, { id, rating: "5" }, { id }]) assert.equal((await app.rate(body)).status, 400, JSON.stringify(body));
    assert.equal((await app.rate({ id: 999, rating: 3 })).status, 404);
    assert.equal((await app.rate({ id: "1", rating: 3 })).status, 404);
    assert.equal((await app.rate({ id: other, rating: 5 })).status, 200);
    assert.deepEqual((await app.rate({ id: other, rating: null })).body, { id: other, old: 5, rating: null });
  } finally {
    app.close();
  }
  // The page reloads: the list says so.
  assert.equal((await storage.tracks({})).items.find((t) => t.id === id)!.rating, 2);
  // Every accepted change is in the audit, with the actor, the track and the old and new rating; refusals are not.
  const audit = (await storage.auditPage({ action: "track.rate" })).items.reverse();
  assert.deepEqual(audit.map((a) => [a.actor, a.target, a.details]), [
    ["dev-local", `track ${id}`, { id, old: null, rating: 4 }],
    ["dev-local", `track ${id}`, { id, old: 4, rating: 2 }],
    ["dev-local", `track ${other}`, { id: other, old: null, rating: 5 }],
    ["dev-local", `track ${other}`, { id: other, old: 5, rating: null }],
  ]);
  // The stream restarts: a new Storage over the same database.
  storage = await Storage.fromDb(storage.db, storage.station);
  try {
    const after = (await storage.tracks({})).items;
    assert.equal(after.find((t) => t.id === id)!.rating, 2);
    assert.ok(after.find((t) => t.id === id)!.ratedAt);
    assert.equal(after.find((t) => t.id === other)!.rating, null);
    assert.equal(after.find((t) => t.id === other)!.ratedAt, null);
  } finally {
    await storage.close();
  }
});
