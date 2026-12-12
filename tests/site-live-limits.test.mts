// The public site's /live caps per client address (#418): one address can hold only a few open sockets and open only
// so many a minute, the address taken as /ingest takes it (behind App Service, the last X-Forwarded-For entry), so one
// machine cannot fill the total cap and lock every real visitor out. Refusals are 429 and logged as counts only.
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";

async function site(t: test.TestContext, opts: Record<string, unknown> = {}) {
  const { createSite } = await import("../site/server.mjs");
  let clock = Date.now();
  const lines: string[] = [];
  const server = createSite({ token: TOKEN, now: () => clock, trustProxy: true, log: (line: string) => lines.push(line), ...opts });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, port, lines, now: () => clock, advance: (ms: number) => (clock += ms) };
}

const opened: WebSocket[] = [];
test.afterEach(() => {
  for (const ws of opened.splice(0)) ws.terminate();
});

// A browser behind App Service: its own X-Forwarded-For value, then the address App Service appended.
function connect(port: number, forwarded: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: { Origin: `http://127.0.0.1:${port}`, "X-Forwarded-For": forwarded } });
  opened.push(ws);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  const open = new Promise<WebSocket>((resolve, reject) => {
    ws.on("open", () => resolve(ws));
    ws.on("unexpected-response", (_req, res) => reject(new Error(`refused ${res.statusCode}`)));
    ws.on("error", reject);
  });
  return { ws, messages, open };
}

async function push(base: string, ts: number, seq: number) {
  const { sign } = await import("../controller/public-feed.ts");
  const body = JSON.stringify({ v: 1, messages: [{ v: 1, type: "brain", at: ts, seq, data: { status: "on", reason: null } }] });
  const r = await fetch(`${base}/ingest`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, "X-FM-Timestamp": String(ts), "X-FM-Signature": sign(TOKEN, String(ts), body) }, body });
  assert.equal(r.status, 202);
}

const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("not in time");
    await new Promise((r) => setTimeout(r, 10));
  }
};

const ADDRESS_LEAK = /\d+\.\d+\.\d+\.\d+|::|unknown/;

test("an address at its cap of open sockets is refused with 429 and its open sockets keep getting the feed (C1)", async (t) => {
  const { base, port, now, lines } = await site(t, { livePerAddress: 3, livePerMinute: 100 });
  const held = [connect(port, "203.0.113.7"), connect(port, "203.0.113.7"), connect(port, "203.0.113.7")];
  await Promise.all(held.map((c) => c.open));
  await assert.rejects(connect(port, "203.0.113.7").open, /refused 429/);
  await push(base, now(), 1);
  await until(() => held.every((c) => c.messages.some((m) => m.type === "brain")));
  for (const c of held) assert.equal(c.ws.readyState, WebSocket.OPEN);
  // Once one closes, the address may open another.
  held[0].ws.close();
  await until(() => held[0].ws.readyState === WebSocket.CLOSED);
  // The server counts the close on its own side a moment later: retry until it has, rather than sleep a fixed time.
  const end = Date.now() + 5000;
  for (;;) {
    try {
      await connect(port, "203.0.113.7").open;
      break;
    } catch (err) {
      if (!/refused 429/.test(String(err)) || Date.now() > end) throw err;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  assert.ok(lines.some((l) => /^live: 429 per-address cap \(\d+ refused\)$/.test(l)), "the refusal is counted in the log");
  for (const l of lines.filter((l) => l.startsWith("live:"))) assert.doesNotMatch(l, ADDRESS_LEAK, "no address in the log");
});

test("while one address holds its cap, a different address is accepted (C2)", async (t) => {
  const { port } = await site(t, { livePerAddress: 2, livePerMinute: 100 });
  await Promise.all([connect(port, "203.0.113.7").open, connect(port, "203.0.113.7").open]);
  await assert.rejects(connect(port, "203.0.113.7").open, /refused 429/, "the first address is at its cap");
  const other = connect(port, "198.51.100.20");
  await other.open;
  await until(() => other.messages.some((m) => m.type === "snapshot"));
  await connect(port, "198.51.100.20").open;
});

test("an address over its new connections a minute is refused until the window rolls over (C3)", async (t) => {
  const { port, advance, lines } = await site(t, { livePerAddress: 100, livePerMinute: 3 });
  for (let i = 0; i < 3; i++) {
    const c = connect(port, "203.0.113.7");
    await c.open;
    c.ws.terminate();
  }
  // Closed sockets still count in the minute: the fourth is refused, with how long to wait.
  let retryAfter = "";
  await assert.rejects(
    new Promise((resolve, reject) => {
      const c = connect(port, "203.0.113.7");
      c.ws.on("unexpected-response", (_req, res) => (retryAfter = String(res.headers["retry-after"] || "")));
      c.open.then(resolve, reject);
    }),
    /refused 429/,
  );
  assert.match(retryAfter, /^\d+$/);
  assert.ok(Number(retryAfter) >= 1 && Number(retryAfter) <= 60);
  // A refusal does not count, and another address is not affected.
  await assert.rejects(connect(port, "203.0.113.7").open, /refused 429/);
  await connect(port, "198.51.100.20").open;
  advance(60_001);
  await connect(port, "203.0.113.7").open;
  assert.ok(lines.some((l) => /^live: 429 per-minute limit \(2 refused\)$/.test(l)), "the refusals are counted in the log");
  for (const l of lines.filter((l) => l.startsWith("live:"))) assert.doesNotMatch(l, ADDRESS_LEAK, "no address in the log");
});

test("a client's own X-Forwarded-For entries do not dodge the cap: the one App Service appended is counted (C4)", async (t) => {
  const { port } = await site(t, { livePerAddress: 2, livePerMinute: 100 });
  // Each socket forges a different first entry; App Service appends the same real address (with its port) last.
  await connect(port, "10.0.0.1, 203.0.113.7:50001").open;
  await connect(port, "10.0.0.2, 203.0.113.7:50002").open;
  await assert.rejects(connect(port, "10.0.0.3, 203.0.113.7:50003").open, /refused 429/);
  await assert.rejects(connect(port, "203.0.113.7").open, /refused 429/);
});

test("outside App Service the socket's address is counted, whatever X-Forwarded-For says (C4)", async (t) => {
  const { port } = await site(t, { trustProxy: false, livePerAddress: 2, livePerMinute: 100 });
  await connect(port, "203.0.113.1").open;
  await connect(port, "203.0.113.2").open;
  await assert.rejects(connect(port, "203.0.113.3").open, /refused 429/);
});
