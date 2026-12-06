// The public feed never touches the radio (#331): with the site unreachable for 10 minutes (refused, then hanging),
// the controller's passes, the block change and the scene's socket go on on time, the feed's queue stays within its
// bound and its retry delay within 60 s; once the site answers again, a state snapshot and new messages arrive
// without a restart.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const [PORT] = await freePorts(1);
const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";
const MIN = 60_000;
const NOON = Date.UTC(2026, 9, 20, 15, 0, 0);
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

const sockets = new Set<WebSocket>();
afterEach(() => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
});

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
      await new Promise((r) => setImmediate(r));
    },
  };
}

function listen(port: number): Promise<{ messages: any[] }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.add(ws);
    const messages: any[] = [];
    ws.on("message", (data) => messages.push(JSON.parse(String(data))));
    ws.on("open", () => resolve({ messages }));
  });
}

test("the site down for 10 minutes: passes, the block change and the scene go on, and the feed resumes alone (C2)", async () => {
  const clock = fakeClock(NOON);
  let site: "refused" | "hanging" | "up" = "refused";
  const attempts: { at: number; site: string; body?: string }[] = [];
  const fetch = (_url: string, init: any) => {
    attempts.push({ at: clock.now(), site, body: init.body });
    if (site === "refused") return Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    if (site === "hanging") return new Promise<never>(() => {}); // never answers, ignores the abort signal
    return Promise.resolve(new Response('{"ok":true}', { status: 202 }));
  };
  const chat = new SimulatedChat();
  const reports: { at: number; report: any }[] = [];
  const blocks: { at: number; number: number }[] = [];
  const controller = await startController({
    chat, sink: chat, brain, wsPort: PORT, blocks: { blockMinutes: 10, passMinutes: 2, closeMinutes: 2 }, weather: false, log: () => {}, clock,
    publicFeed: { url: "https://radio.example/ingest", token: TOKEN, fetch },
  });
  controller.on("report", (report) => reports.push({ at: clock.now(), report }));
  controller.on("block", (b) => !b.next && blocks.push({ at: clock.now(), number: b.number }));
  try {
    const scene = await listen(PORT);
    await new Promise((r) => setTimeout(r, 50));
    let maxQueued = 0;
    let maxRetry = 0;
    // Ten minutes of chat, one vote a second, the first half refused and the second hanging.
    for (let s = 1; s <= 600; s++) {
      if (s === 300) site = "hanging";
      chat.post(`@viewer${s % 40}`, Math.floor(s / 40) % 2 ? "pongan jazz" : "pongan reggae", `UC${s % 40}`);
      await clock.advance(1000);
      const c = controller.publicFeed()!;
      maxQueued = Math.max(maxQueued, c.queued);
      maxRetry = Math.max(maxRetry, c.retryMs);
    }
    const passes = reports.filter((r) => r.report.kind === "pass");
    assert.deepEqual(passes.map((p) => p.at - NOON), [2, 4, 6, 8, 10].map((m) => m * MIN), "every pass on time");
    assert.ok(passes.every((p) => p.report.accepted.length > 0), "the passes counted the chat");
    assert.deepEqual(blocks.map((b) => [b.at - NOON, b.number]), [[10 * MIN, 2]], "the block changed on time");
    assert.equal(controller.block().number, 2);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(scene.messages.filter((m) => m.type === "vote").length >= 500, "the scene got its live vote");
    assert.ok(scene.messages.some((m) => m.type === "block" && m.endsAt === NOON + 20 * MIN));
    assert.ok(scene.messages.filter((m) => m.type === "next_pass").length >= 5);

    const c = controller.publicFeed()!;
    assert.ok(c.failed >= 5, `failed sends counted (${c.failed})`);
    assert.equal(c.sent, 0);
    assert.equal(c.dropped.invalid, 0, "every message passed the allow-list");
    assert.equal(c.errors, 0);
    assert.ok(maxQueued <= 200, `the queue stays within its bound (${maxQueued})`);
    assert.ok(c.dropped.overflow + c.dropped.stale > 0, "the oldest were dropped");
    assert.ok(maxRetry <= 60_000 && maxRetry >= 32_000, `the retry delay reaches its cap and never passes it (${maxRetry})`);
    const gaps = attempts.slice(1).map((a, i) => a.at - attempts[i].at);
    assert.ok(Math.max(...gaps) <= 60_000 + 2_000 + 5_000, `never more than 60 s between tries (+ the flush and the timeout), got ${Math.max(...gaps)}`);
    assert.ok(attempts.some((a) => a.site === "hanging"));

    // The site is back: within the next retry, a fresh state snapshot and new messages, with no restart.
    site = "up";
    chat.post("@late", "pongan cumbia", "UClate");
    await clock.advance(70_000);
    const delivered = attempts.filter((a) => a.site === "up");
    assert.ok(delivered.length >= 1, "it tried again");
    const first = JSON.parse(delivered[0].body!).messages;
    assert.equal(first[0].type, "state", "the first send after the outage starts with a snapshot");
    assert.equal(first[0].data.block.number, 2);
    const later = delivered.flatMap((d) => JSON.parse(d.body!).messages);
    assert.ok(later.some((m: any) => m.type === "vote" && m.at > NOON + 10 * MIN), "new votes delivered");
    assert.ok(controller.publicFeed()!.sent > 0);
    assert.equal(controller.publicFeed()!.retryMs, 0);
    // And the radio still runs its next pass on time.
    await clock.advance(MIN);
    assert.equal(reports.filter((r) => r.report.kind === "pass").at(-1)!.at - NOON, 12 * MIN);
  } finally {
    controller.close();
  }
});

test("without the feed's settings the controller has no feed (C2)", async () => {
  const chat = new SimulatedChat();
  const [port] = await freePorts(1);
  const controller = await startController({ chat, sink: chat, brain, wsPort: port, weather: false, log: () => {} });
  try {
    assert.equal(controller.publicFeed(), null);
  } finally {
    controller.close();
  }
});

test("publicFeedConfig: both variables, https in production, a 32-character token (C2)", async () => {
  const { publicFeedConfig } = await import("../controller/public-feed.ts");
  assert.equal(publicFeedConfig({}, "production"), null);
  assert.equal(publicFeedConfig({ FM_SITE_INGEST_URL: "https://radio.example/ingest" }, "production"), null);
  assert.deepEqual(publicFeedConfig({ FM_SITE_INGEST_URL: "https://radio.example/ingest", FM_PUBLIC_FEED_TOKEN: TOKEN }, "production"), { url: "https://radio.example/ingest", token: TOKEN });
  assert.throws(() => publicFeedConfig({ FM_SITE_INGEST_URL: "http://radio.example/ingest", FM_PUBLIC_FEED_TOKEN: TOKEN }, "production"), /https/);
  assert.ok(publicFeedConfig({ FM_SITE_INGEST_URL: "http://127.0.0.1:9/ingest", FM_PUBLIC_FEED_TOKEN: TOKEN }, "development"));
  assert.throws(() => publicFeedConfig({ FM_SITE_INGEST_URL: "not a url", FM_PUBLIC_FEED_TOKEN: TOKEN }, "production"), /URL/);
  assert.throws(() => publicFeedConfig({ FM_SITE_INGEST_URL: "https://radio.example/ingest", FM_PUBLIC_FEED_TOKEN: "short" }, "production"), /32/);
});
