// The Listening room's records: every track that played, newest first, with its metadata and its sheet.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { Storage } from "../controller/storage.ts";
import { handleRecords } from "../controller/records-api.ts";

const sheets = createRequire(import.meta.url)("../scene/sheet.js");
const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const NOW = ar("2026-10-25T10:00:00");

export function sheetFor(genre = "cumbia", vibe = "upbeat", seed = 1) {
  return sheets.generate({ genre, vibe, bpm: 90, minutes: 3, seed });
}

export function trackInput(o: Record<string, any> = {}) {
  const genre = o.genre || "cumbia";
  const vibe = o.vibe || "upbeat";
  return {
    at: ar("2026-10-24T21:00:00"), number: 7, title: "Cumbia del muelle", genre, vibe, bpm: 92, profile: "gilda", source: "claude" as const,
    engine: "api", model: "claude-sonnet-5-5",
    brief: { genre, vibe, bpm: 92, target_bars: 69, controls: { creativity: 0.5, repetition: 0.5, complexity: 0.5, surprises: 0.4 }, title_hint: "Cumbia del muelle" },
    round: 12, votes: { genre: { cumbia: 4, bossa: 1 }, vibe: { upbeat: 2 } }, costUsd: 0.0123, sheet: o.sheet ?? sheetFor(genre, vibe),
    ...o,
  };
}

async function serve(storage: Storage) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!(await handleRecords(`${req.method} ${url.pathname}`, url, res, storage, () => NOW))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const get = async (p: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    return { status: res.status, body: await res.json() };
  };
  return { get, close: () => server.close() };
}

test("C1: the tracks repo keeps every field and lists newest first, paged", () => {
  const s = Storage.open(":memory:");
  const ids = [0, 1, 2, 3, 4].map((i) => s.recordTrack(trackInput({ at: ar("2026-10-24T21:00:00") + i * 60_000, number: i + 1, title: `Tema ${i + 1}` })));
  const first = s.tracks({ page: 1, pageSize: 2 });
  assert.equal(first.total, 5);
  assert.equal(first.pageSize, 2);
  assert.deepEqual(first.items.map((t) => t.number), [5, 4]);
  assert.deepEqual(s.tracks({ page: 3, pageSize: 2 }).items.map((t) => t.number), [1]);
  const t = first.items[0];
  assert.equal(t.id, ids[4]);
  assert.deepEqual(Object.keys(t).sort(), ["at", "bpm", "brief", "costUsd", "day", "engine", "genre", "id", "model", "number", "profile", "ratedAt", "rating", "round", "source", "style", "time", "title", "vibe", "votes"]);
  assert.equal(t.time, "2026-10-24 21:04:00");
  assert.equal(t.title, "Tema 5");
  assert.equal(t.genre, "cumbia");
  assert.equal(t.vibe, "upbeat");
  assert.equal(t.bpm, 92);
  assert.equal(t.profile, "gilda");
  assert.equal(t.source, "claude");
  assert.equal(t.engine, "api");
  assert.equal(t.model, "claude-sonnet-5-5");
  assert.deepEqual(t.brief, trackInput().brief);
  assert.equal(t.round, 12);
  assert.deepEqual(t.votes, { genre: { cumbia: 4, bossa: 1 }, vibe: { upbeat: 2 } });
  assert.equal(t.costUsd, 0.0123);
  const { title: _t, motif: _m, ...style } = sheets.summary(trackInput().sheet);
  assert.deepEqual(t.style, style);
  assert.equal(t.rating, null);
  assert.deepEqual(s.trackSheet(ids[4]), trackInput().sheet);
  assert.equal(s.trackSheet(999), null);
  assert.throws(() => s.recordTrack(trackInput({ genre: "polka", sheet: sheetFor() })), RangeError);
});

test("C1: a procedural track from the timer has no engine, model or round", () => {
  const s = Storage.open(":memory:");
  s.recordTrack(trackInput({ source: "procedural", engine: null, model: null, round: null, votes: {}, profile: null, costUsd: 0 }));
  const [t] = s.tracks({}).items;
  assert.equal(t.source, "procedural");
  assert.equal(t.engine, null);
  assert.equal(t.model, null);
  assert.equal(t.round, null);
  assert.equal(t.profile, null);
  assert.deepEqual(t.votes, {});
});

test("C1: GET /api/tracks pages newest first and GET /api/tracks/<id>/sheet gives the sheet", async () => {
  const s = Storage.open(":memory:");
  for (let i = 0; i < 3; i++) s.recordTrack(trackInput({ at: NOW - (3 - i) * 60_000, number: i + 1 }));
  const api = await serve(s);
  try {
    const r = await api.get("/api/tracks?page=1&pageSize=2");
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 3);
    assert.deepEqual(r.body.items.map((t: any) => t.number), [3, 2]);
    assert.equal(r.body.items[0].sheet, undefined, "the sheet comes apart");
    for (const k of ["title", "style", "genre", "vibe", "bpm", "profile", "engine", "model", "brief", "at", "round", "votes", "costUsd"]) assert.ok(k in r.body.items[0], k);
    const sheet = await api.get(`/api/tracks/${r.body.items[0].id}/sheet`);
    assert.equal(sheet.status, 200);
    assert.deepEqual(sheet.body, trackInput().sheet);
    assert.equal((await api.get("/api/tracks/999/sheet")).status, 404);
    assert.equal((await api.get("/api/tracks/x/sheet")).status, 404);
  } finally {
    api.close();
  }
});

test("C1: the controller records the track a round asked for, with its round, profile and vote counts", async () => {
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startController } = await import("../controller/controller.ts");
  const { createComposer } = await import("../controller/composer.ts");
  const { MUSIC_DEFAULTS } = await import("../controller/music-settings.ts");
  const storage = Storage.open(":memory:");
  const chat = new SimulatedChat();
  const composer = createComposer({ brain: async () => ({ ok: false as const, error: "off", usageLimit: false, durationMs: 1 }), settings: () => MUSIC_DEFAULTS });
  const decide = async (input: any) => ({
    ok: true as const,
    durationMs: 1,
    decision: { round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music, screen: "ok", chat_reply: null },
  });
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: 0, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, composer, musicSettings: () => MUSIC_DEFAULTS, storage });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 25));
  };
  try {
    await until(() => storage.tracks({}).total === 1);
    assert.equal(storage.tracks({}).total, 1, "the first track, from the timer");
    assert.equal(storage.tracks({}).items[0].round, null);
    // Neither what plays now (the autopilot's) nor what the rounds start from (bossa): a real change.
    const other = ["cumbia", "reggae"].find((g) => g !== controller.music().genre && g !== controller.runner.music.genre)!;
    chat.post("@ana", `pongan ${other}`);
    chat.post("@beto", `${other} por favor`);
    chat.post("@caro", `un ${other} che`);
    chat.post("@dani", "algo de jazz");
    controller.runNow();
    await until(() => storage.tracks({}).total === 2);
    const [t] = storage.tracks({}).items;
    assert.equal(storage.tracks({}).total, 2);
    assert.equal(t.genre, other);
    assert.equal(t.round, 1);
    assert.equal(t.source, "procedural");
    assert.equal(t.votes.genre![other], 3);
    assert.equal(t.votes.genre!.jazz, 1);
    assert.equal(t.brief.genre, other);
  } finally {
    controller.close();
  }
});
