// Monitor's on-air picture (#392): fm-stream writes a JPEG of what it encodes (infra/stream.sh, FM_ONAIR_FRAME), and the
// control server serves that one file behind the admin guard, with its state from the file's age.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { UsageLog } from "../controller/usage.ts";

// A JPEG's first and last bytes around some payload: what the route serves is checked byte for byte.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("on-air frame"), Buffer.from([0xff, 0xd9])]);

async function server(t: { after: (fn: () => void) => void }, onAirFrame?: string) {
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development" });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), onAirFrame } as Parameters<typeof startControlServer>[0]);
  await new Promise((r) => control.server.once("listening", r));
  t.after(() => {
    control.close();
    controller.close();
  });
  const port = (control.server.address() as { port: number }).port;
  const get = (p: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve) => {
      http.get({ host: "127.0.0.1", port, path: p }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
    });
  return { get };
}

function frameFile(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-onair-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "frame.jpg");
}

// Writes the frame stamped with the process's clock, as fm-stream's file is on the machine whose clock the controller
// reads: a test run with its clock moved (tests/helpers/shift-clock.mjs, #566) still sees a frame written now.
function writeFrame(file: string, bytes: Buffer) {
  fs.writeFileSync(file, bytes);
  const now = new Date();
  fs.utimesSync(file, now, now);
}

test("C1: a frame written now is served by GET /api/monitor/frame as the configured file's bytes, live and at most 10 s old", async (t) => {
  const file = frameFile(t);
  writeFrame(file, JPEG);
  const s = await server(t, file);

  const status = await s.get("/api/monitor/frame-status");
  assert.equal(status.status, 200);
  assert.match(String(status.headers["content-type"]), /application\/json/);
  assert.equal(status.headers["cache-control"], "no-store");
  const body = JSON.parse(status.body.toString("utf8"));
  assert.equal(body.state, "live");
  assert.ok(typeof body.ageMs === "number" && body.ageMs >= 0 && body.ageMs <= 10_000, `ageMs ${body.ageMs}`);
  assert.equal(body.at, Math.round(fs.statSync(file).mtimeMs));
  assert.deepEqual(Object.keys(body).sort(), ["ageMs", "at", "state"], "only the state, the age and the time: never a path or a command line");

  const frame = await s.get("/api/monitor/frame");
  assert.equal(frame.status, 200);
  assert.equal(frame.headers["content-type"], "image/jpeg");
  assert.equal(frame.headers["cache-control"], "no-store");
  assert.ok(frame.body.equals(JPEG), "the configured file's bytes");
  // The page's cache-buster is ignored: the route takes no path, only the one configured file.
  const busted = await s.get(`/api/monitor/frame?t=123&file=${encodeURIComponent("/etc/passwd")}`);
  assert.equal(busted.status, 200);
  assert.ok(busted.body.equals(JPEG));
});

test("C1: a frame rewritten later is the one served, with its new time", async (t) => {
  const file = frameFile(t);
  fs.writeFileSync(file, JPEG);
  const old = (Date.now() - 8_000) / 1000;
  fs.utimesSync(file, old, old);
  const s = await server(t, file);
  const first = await s.get("/api/monitor/frame-status");
  assert.equal(first.status, 200);
  const before = JSON.parse(first.body.toString("utf8"));
  assert.equal(before.state, "live");
  assert.ok(before.ageMs >= 7_000, `ageMs ${before.ageMs}`);
  const next = Buffer.concat([JPEG, Buffer.from("next")]);
  writeFrame(file, next);
  const after = JSON.parse((await s.get("/api/monitor/frame-status")).body.toString("utf8"));
  assert.ok(after.at > before.at, "a newer frame");
  assert.ok(after.ageMs < before.ageMs);
  assert.ok((await s.get("/api/monitor/frame")).body.equals(next));
});

test("C1: without FM_ONAIR_FRAME (development) the status says unconfigured and there is no frame", async (t) => {
  const s = await server(t);
  const status = await s.get("/api/monitor/frame-status");
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.body.toString("utf8")), { state: "unconfigured", ageMs: null, at: null });
  assert.equal((await s.get("/api/monitor/frame")).status, 404);
});

test("C2: a frame whose mtime is 30 s old, or a missing one, is no-signal and the frame route refuses it", async (t) => {
  const file = frameFile(t);
  fs.writeFileSync(file, JPEG);
  const old = (Date.now() - 31_000) / 1000;
  fs.utimesSync(file, old, old);
  const s = await server(t, file);
  const status = await s.get("/api/monitor/frame-status");
  assert.equal(status.status, 200);
  const body = JSON.parse(status.body.toString("utf8"));
  assert.equal(body.state, "no-signal");
  assert.ok(body.ageMs >= 30_000, `ageMs ${body.ageMs}`);
  const frame = await s.get("/api/monitor/frame");
  assert.equal(frame.status, 404);
  assert.equal(frame.body.length, 0, "the old frame is never served as live");

  fs.rmSync(file);
  const gone = await s.get("/api/monitor/frame-status");
  assert.deepEqual(JSON.parse(gone.body.toString("utf8")), { state: "no-signal", ageMs: null, at: null });
  assert.equal((await s.get("/api/monitor/frame")).status, 404);
});

test("C2: between 10 and 30 s the frame is stale, still served; past 30 s it is no-signal", async () => {
  const { frameStatus, readFrame, FRAME_LIVE_MS, FRAME_NO_SIGNAL_MS, FRAME_MAX_BYTES } = await import("../controller/onair-frame.ts");
  assert.equal(FRAME_LIVE_MS, 10_000);
  assert.equal(FRAME_NO_SIGNAL_MS, 30_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-onair-"));
  try {
    const file = path.join(dir, "frame.jpg");
    fs.writeFileSync(file, JPEG);
    const at = Math.round(fs.statSync(file).mtimeMs);
    assert.equal(frameStatus(file, at + 10_000).state, "live");
    assert.equal(frameStatus(file, at + 10_001).state, "stale");
    assert.equal(frameStatus(file, at + 30_000).state, "stale");
    assert.equal(frameStatus(file, at + 30_001).state, "no-signal");
    assert.equal(frameStatus(file, at - 5_000).ageMs, 0, "a clock behind the file is age 0");
    assert.ok(readFrame(file, at + 20_000)?.equals(JPEG), "a stale frame is still served");
    assert.equal(readFrame(file, at + 31_000), null);
    // Not a file, an empty one or one over the cap: nothing served.
    assert.equal(frameStatus(dir, at).state, "no-signal");
    fs.writeFileSync(file, "");
    assert.equal(readFrame(file), null);
    fs.writeFileSync(file, Buffer.alloc(FRAME_MAX_BYTES + 1));
    assert.equal(readFrame(file), null);
    assert.deepEqual(frameStatus(undefined), { state: "unconfigured", ageMs: null, at: null });
    assert.equal(readFrame(""), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
