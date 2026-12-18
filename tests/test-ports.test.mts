// #503: test files run in parallel, so a test never binds a port it picked earlier and released (another file can
// take it in between, and its fake scene then hears another controller). Servers bind port 0 and the test reads the
// port they got; only a child process that needs its ports before it starts picks them first, and retries when one
// was taken (retryOnTakenPort).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";

const TESTS = path.dirname(fileURLToPath(import.meta.url));
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

// A port held by a listening server of this test, the way a parallel file would hold one.
function hold(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({ port: (server.address() as net.AddressInfo).port, close: () => new Promise((r) => server.close(() => r())) }),
    );
  });
}

test("C1: a controller on wsPort 0 binds a port of its own, and its fake scene hears only it", async () => {
  const held = await hold();
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development" });
  try {
    assert.equal(typeof (controller as any).wsPort, "function", "the controller reports the port its scene socket got");
    const port = (controller as any).wsPort();
    assert.ok(Number.isInteger(port) && port > 0, `a bound port, got ${port}`);
    assert.notEqual(port, held.port, "never the port another server holds");
    const hello = await new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.on("error", reject);
      ws.on("message", (data) => {
        const message = JSON.parse(String(data));
        if (message.type === "hello") {
          ws.terminate();
          resolve(message);
        }
      });
    });
    assert.deepEqual(hello, { type: "hello", mode: "development" });
  } finally {
    controller.close();
    await held.close();
  }
});

function files(dir: string, match: (name: string) => boolean): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full, match);
    return match(entry.name) ? [full] : [];
  });
}

// C2: the merge queue's unit job runs these files in parallel; it holds once no file binds a port it chose earlier
// and released, which this scan keeps true for every file added later.
test("C1, C2: no test file or helper picks ports with freePorts before binding them", () => {
  const own = fileURLToPath(import.meta.url);
  const scanned = [
    ...files(TESTS, (name) => /\.test\.[cm]?[jt]s$/.test(name)),
    ...files(path.join(TESTS, "helpers"), () => true),
  ].filter((file) => file !== own);
  assert.ok(scanned.length > 50, `the scan finds the test files (${scanned.length})`);
  const offenders = scanned.filter((file) => /\bfreePorts\b/.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(TESTS, file));
  assert.deepEqual(offenders, [], `pick-then-bind ports in: ${offenders.join(", ")}`);
});

test("C1: retryOnTakenPort starts again on fresh ports only when a port was taken", async () => {
  const helper: any = await import("./helpers/free-ports.mjs");
  assert.equal(typeof helper.retryOnTakenPort, "function", "the helper for a child process that needs its ports first");
  const { retryOnTakenPort } = helper;

  // Taken twice, then it starts: three calls, each with its own fresh, distinct ports.
  const seen: number[][] = [];
  const result = await retryOnTakenPort(async (ports: number[]) => {
    seen.push(ports);
    if (seen.length < 3) throw Object.assign(new Error("listen EADDRINUSE: address already in use"), { code: "EADDRINUSE" });
    return "started";
  }, 3, 2);
  assert.equal(result, "started");
  assert.equal(seen.length, 3);
  for (const ports of seen) {
    assert.equal(ports.length, 2);
    assert.equal(new Set(ports).size, 2);
    assert.ok(ports.every((p) => Number.isInteger(p) && p > 0));
  }

  // Any other failure goes through at once.
  let calls = 0;
  await assert.rejects(
    retryOnTakenPort(async () => {
      calls++;
      throw new Error("the server crashed");
    }),
    /the server crashed/,
  );
  assert.equal(calls, 1);

  // Taken every time: it gives up after the attempts, with the last failure.
  let tries = 0;
  await assert.rejects(
    retryOnTakenPort(async () => {
      tries++;
      throw Object.assign(new Error("EADDRINUSE"), { code: "EADDRINUSE" });
    }, 3),
    /EADDRINUSE/,
  );
  assert.equal(tries, 3);
});
