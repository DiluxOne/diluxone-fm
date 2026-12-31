// The site's live panels (#331): the site server runs in-process, a browser-like WebSocket client listens on /live,
// and the controller's own feed (its real signer, the site's URL) pushes a chat vote: the client gets the updated
// vote panel data within 5 s. A bad signature, an old timestamp and a replayed seq are refused; the state survives a
// restart; the site's schema check agrees with the controller's Ajv.
import test from "node:test";
import assert from "node:assert/strict";
import { connect, type AddressInfo } from "node:net";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";

async function site(t: test.TestContext, opts: Record<string, unknown> = {}) {
  assert.ok(existsSync(fileURLToPath(new URL("../site/live.mjs", import.meta.url))), "site/live.mjs exists");
  const { createSite } = await import("../site/server.mjs");
  const server = createSite({ token: TOKEN, log: () => {}, ...opts });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  let closed = false;
  const close = () => (closed ? Promise.resolve() : ((closed = true), new Promise<void>((resolve) => server.close(() => resolve()))));
  t.after(close);
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, port, server: server as any, close };
}

function browser(port: number, origin = `http://127.0.0.1:${port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: { Origin: origin } });
  const messages: any[] = [];
  const waiters: { test: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    messages.push(m);
    for (const w of [...waiters]) if (w.test(m)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(m));
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("unexpected-response", (_req, res) => reject(new Error(`refused ${res.statusCode}`)));
    ws.on("error", reject);
  });
  const next = (t: (m: any) => boolean, ms = 5000) =>
    new Promise<any>((resolve, reject) => {
      const found = messages.find(t);
      if (found) return resolve(found);
      const timer = setTimeout(() => reject(new Error("no message in time")), ms);
      waiters.push({ test: t, resolve: (m) => (clearTimeout(timer), resolve(m)) });
    });
  return { ws, messages, opened, next };
}

const VOTE = {
  type: "vote", endsAt: 1, closesAt: 1,
  fields: [
    { field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia", label: "cumbia", votes: 3, share: 1 }] },
    { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] },
  ],
};

function message(seq: number, at = Date.now()) {
  return { v: 1, type: "brain", at, seq, data: { status: "on", reason: null } };
}

async function post(base: string, body: string, opts: { ts?: number; sig?: string } = {}) {
  const { sign } = await import("../controller/public-feed.ts");
  const ts = String(opts.ts ?? Date.now());
  const r = await fetch(`${base}/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, "X-FM-Timestamp": ts, "X-FM-Signature": opts.sig ?? sign(TOKEN, ts, body) },
    body,
  });
  return { status: r.status, body: await r.text() };
}

test("a chat vote reaches a browser's vote panel within 5 s, through the controller's feed and the site (C3)", async (t) => {
  const { base, port } = await site(t);
  const b = browser(port);
  t.after(() => b.ws.terminate());
  await b.opened;
  const first = await b.next((m) => m.type === "snapshot");
  assert.equal(first.data.vote, null, "a browser gets the last state first");

  const { createPublicFeed } = await import("../controller/public-feed.ts");
  const feed = createPublicFeed({ url: `${base}/ingest`, token: TOKEN, log: () => {} });
  t.after(() => feed.close());
  const started = Date.now();
  feed.vote(VOTE);
  const got = await b.next((m) => m.type === "vote", 5000);
  assert.ok(Date.now() - started < 5000, "within 5 s");
  assert.deepEqual(got.data.fields[0].values, [{ value: "cumbia", label: "cumbia", count: 3 }]);
  assert.equal(got.seq, undefined, "browsers get the data, not the transport");
  for (let i = 0; i < 50 && !feed.counters().sent; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(feed.counters().sent, 1);

  // A reload shows the last state: GET /api/state and a new browser's snapshot.
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.vote.fields[0].values[0].count, 3);
  const again = browser(port);
  t.after(() => again.ws.terminate());
  await again.opened;
  const snap = await again.next((m) => m.type === "snapshot");
  assert.equal(snap.data.vote.fields[0].onAir.label, "bossa");
});

test("a bad signature, an old timestamp and a replayed seq are refused (C3)", async (t) => {
  const { base, server } = await site(t);
  const body = JSON.stringify({ v: 1, messages: [message(100)] });
  assert.equal((await post(base, body, { sig: "sha256=" + "0".repeat(64) })).status, 401, "a bad signature");
  assert.equal((await post(base, body, { sig: "nope" })).status, 401, "a malformed signature");
  assert.equal((await post(base, body, { ts: Date.now() - 6 * 60_000 })).status, 401, "a timestamp 6 minutes old");
  assert.equal((await post(base, body, { ts: Date.now() + 6 * 60_000 })).status, 401, "a timestamp 6 minutes ahead");
  assert.equal(server.shown().brain, null, "nothing refused was taken");
  assert.equal((await post(base, body)).status, 202);
  assert.deepEqual(server.shown().brain, { status: "on", reason: null });
  assert.equal((await post(base, body)).status, 409, "the same seq again");
  assert.equal((await post(base, JSON.stringify({ v: 1, messages: [message(99)] }))).status, 409, "an older seq");
  assert.equal((await post(base, JSON.stringify({ v: 1, messages: [message(101)] }))).status, 202);
});

test("messages that fail the schema are dropped one by one; a body with none valid is 400 (C3)", async (t) => {
  const { base, server } = await site(t);
  const bad = { ...message(5), data: { status: "on", reason: null, author: "SECRET" } };
  assert.equal((await post(base, JSON.stringify({ v: 1, messages: [bad] }))).status, 400);
  assert.equal((await post(base, JSON.stringify({ v: 2, messages: [message(6)] }))).status, 400);
  assert.equal((await post(base, JSON.stringify({ v: 1, messages: [] }))).status, 400);
  assert.equal((await post(base, JSON.stringify({ v: 1, messages: [message(7)], extra: 1 }))).status, 400);
  assert.equal((await post(base, JSON.stringify([message(8)]))).status, 400);
  const mixed = await post(base, JSON.stringify({ v: 1, messages: [bad, { ...message(9), data: { status: "off", reason: "budget" } }] }));
  assert.equal(mixed.status, 202);
  assert.deepEqual(server.shown().brain, { status: "off", reason: "budget" });
  assert.ok(!JSON.stringify(server.shown()).includes("SECRET"));
});

test("/live refuses another origin, no origin and a plain request, and ignores what browsers send (C3)", async (t) => {
  const { base, port } = await site(t, { maxClients: 2 });
  await assert.rejects(browser(port, "https://evil.example").opened, /403/);
  const none = new WebSocket(`ws://127.0.0.1:${port}/live`);
  await assert.rejects(new Promise((resolve, reject) => (none.on("open", resolve), none.on("unexpected-response", (_q, r) => reject(new Error(String(r.statusCode)))))), /403/);
  const elsewhere = new WebSocket(`ws://127.0.0.1:${port}/other`, { headers: { Origin: base } });
  await assert.rejects(new Promise((resolve, reject) => (elsewhere.on("open", resolve), elsewhere.on("unexpected-response", (_q, r) => reject(new Error(String(r.statusCode)))), elsewhere.on("error", reject))), /404|socket hang up|closed/);
  assert.equal((await fetch(`${base}/live`)).status, 404, "/live is a WebSocket only");

  const a = browser(port);
  const b = browser(port, "https://radio.example");
  t.after(() => (a.ws.terminate(), b.ws.terminate()));
  await a.opened;
  await assert.rejects(b.opened, /403/, "an origin not listed");
  const c = browser(port);
  t.after(() => c.ws.terminate());
  await c.opened;
  await assert.rejects(browser(port).opened, /503/, "past the connection cap");
  // A browser's text, a ping and a close: nothing taken, a pong, and the close answered.
  a.ws.send(JSON.stringify({ v: 1, messages: [message(1)] }));
  const pong = new Promise((resolve) => a.ws.once("pong", resolve));
  a.ws.ping("x");
  await pong;
  assert.equal((await (await fetch(`${base}/api/state`)).json()).brain, null);
  const big = new Promise((resolve) => c.ws.once("close", resolve));
  c.ws.send("y".repeat(4096));
  await big;
  const closed = new Promise((resolve) => a.ws.once("close", resolve));
  a.ws.close(1000);
  await closed;
});

test("the last state survives a restart of the site, its last seq too (C3)", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "site-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const one = await site(t, { dataDir: dir });
  assert.equal((await post(one.base, JSON.stringify({ v: 1, messages: [message(50)] }))).status, 202);
  await one.close();
  const two = await site(t, { dataDir: dir });
  assert.deepEqual(two.server.shown().brain, { status: "on", reason: null });
  assert.equal((await post(two.base, JSON.stringify({ v: 1, messages: [message(50)] }))).status, 409, "a replay across the restart");
});

test("closing the site ends a connection that never sent a request, as a browser's preconnect leaves one open", async (t) => {
  const { port, server, close } = await site(t);
  const accepted = new Promise((resolve) => server.once("connection", resolve));
  const socket = connect(port, "127.0.0.1");
  t.after(() => socket.destroy());
  socket.on("error", () => {});
  await accepted;
  const late = new Promise<string>((resolve) => setTimeout(() => resolve("still open"), 3000).unref());
  assert.equal(await Promise.race([close().then(() => "closed"), late]), "closed");
});

test("the site's dependency-free schema check agrees with the controller's Ajv (C3)", async () => {
  const { compile } = await import("../site/schema-check.mjs");
  const { checkFeedMessage, voteData, passData, blockData, spendData, brainData, weatherData, dailyData } = await import("../controller/public-feed.ts");
  const schema = (await import("../site/public-feed.schema.json", { with: { type: "json" } })).default;
  const check = compile(schema);
  const m = (type: string, data: unknown, seq = 1) => ({ v: 1, type, at: 1_790_000_000_000, seq, data });
  const pass = passData({ round: 3, accepted: [{}], dropped: [], greetings: [], brainMs: 10, usage: { inputTokens: 1, outputTokens: 2, costUsd: 0.1 }, input: { messages: [{ authors: 1 }] }, decision: { scene: { waves: 0.5, estelita: "sitting" }, music: { genre: "jazz", vibe: "night", bpm: 90 } } });
  const good = [
    m("vote", voteData(VOTE)),
    m("pass", pass),
    m("block", blockData({ number: 1, music: { genre: "cumbia", style: "villera", vibe: "upbeat", bpm: 98 }, composedBy: "generator", track: 4 })),
    m("blocked", { kinds: { link: 1, injection: 0, impersonation: 0, abuse: 2 } }),
    m("spend", spendData({ todayUsd: 1, monthUsd: 2, dailyCapUsd: 2, monthlyCapUsd: 30 })),
    m("brain", brainData({ on: false, reason: "schedule" }, "off")),
    m("weather", weatherData({ temperature: 20, description: "lluvia", precipitation: { rain: 1 } }, 1_790_000_000_000)),
    m("daily", dailyData({ date: "2026-12-06", rounds: 1, requests: { jazz: 2 }, genreMinutes: { jazz: 5 }, filteredBy: {} as any, inputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, outputTokens: 1, costUsd: 0 })),
    m("state", { vote: null, passes: [{ at: 1, pass }], block: null, blocked24h: { link: 0, injection: 0, impersonation: 0, abuse: 0 }, spend: null, brain: null, weather: null, daily: null }),
  ];
  const bad = [
    { ...good[0], extra: 1 },
    m("vote", { fields: [{ field: "music.genre", onAir: { value: "x", label: "Hola Mundo" }, values: [] }] }),
    m("pass", { ...pass, text: "hola" }),
    m("pass", { ...pass, called: "yes" }),
    m("pass", { ...pass, messages: -1 }),
    m("pass", { ...pass, messages: 1.5 }),
    m("brain", { status: "on" }),
    m("brain", { status: "maybe", reason: null }),
    m("block", { ...good[2].data, title: "Un tema" }),
    m("daily", { ...good[7].data, genres: { "Some Artist": 1 } }),
    m("state", { ...good[8].data, passes: Array(11).fill({ at: 1, pass }) }),
    m("spend", good[1].data),
    { ...good[5], v: 2 },
    { ...good[5], seq: 0 },
    m("weather", { ...good[6].data, description: "soleado y lindo" }),
  ];
  for (const g of good) {
    assert.equal(checkFeedMessage(g).ok, true, `${g.type}: ${JSON.stringify(checkFeedMessage(g))}`);
    assert.equal(check(g, "#/$defs/message"), true, `site accepts ${g.type}`);
  }
  for (const [i, b] of bad.entries()) {
    assert.equal(checkFeedMessage(b).ok, false, `Ajv refuses bad #${i}`);
    assert.equal(check(b, "#/$defs/message"), false, `site refuses bad #${i}`);
  }
  assert.throws(() => compile({ type: "object", if: {} }), /unsupported/);
  assert.throws(() => compile({ $ref: "#/$defs/none" })({}), /unknown/);
});
