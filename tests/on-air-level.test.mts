// The on-air level (#359): one short, fixed ffmpeg read of the `fm` sink's monitor (what fm-stream records), turned
// into a peak level in dBFS. A read that fails is "no measurement", never a silence, so it never restarts anything.
import test from "node:test";
import assert from "node:assert/strict";
import { createMusicHealth } from "../controller/music-health.ts";

type OnAirLevel = typeof import("../controller/on-air-level.ts");
const load = async (): Promise<OnAirLevel> => {
  const mod = (await import("../controller/on-air-level.ts").catch(() => null)) as OnAirLevel | null;
  assert.ok(mod, "controller/on-air-level.ts exists");
  return mod;
};

const pcm = (samples: number[]) => {
  const buf = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s))), i * 2));
  return buf;
};
const sine = (amplitude: number, n = 8000) => pcm(Array.from({ length: n }, (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / 8000)));

test("peakDb: zeros are -Infinity, a full-scale sine about 0 dBFS, a -20 dB sine about -20 (C1)", async () => {
  const { peakDb } = await load();
  assert.equal(peakDb(pcm(new Array(8000).fill(0))), -Infinity);
  assert.equal(peakDb(Buffer.alloc(0)), -Infinity);
  assert.ok(Math.abs(peakDb(sine(32767))) < 0.1, String(peakDb(sine(32767))));
  assert.ok(Math.abs(peakDb(sine(32767 * 0.1)) + 20) < 0.1, String(peakDb(sine(32767 * 0.1))));
  assert.ok(Math.abs(peakDb(pcm([0, -32768, 0])) - 0) < 0.01, "the most negative sample is full scale");
});

test("the read: a fixed ffmpeg command with an argument array, a 5 s timeout, the level clamped to -120 (C1)", async () => {
  const { createOnAirReader, ON_AIR_FLOOR_DB } = await load();
  const calls: { file: string; args: string[]; opts: any }[] = [];
  let answer: { err: Error | null; out: Buffer } = { err: null, out: pcm(new Array(8000).fill(0)) };
  const logs: string[] = [];
  const read = createOnAirReader({
    device: "fm.monitor",
    execFile: (file, args, opts, cb) => {
      calls.push({ file, args, opts });
      cb(answer.err, answer.out);
    },
    log: (l) => logs.push(l),
  });
  assert.equal(await read(), ON_AIR_FLOOR_DB, "all zeros, shown as the floor");
  assert.equal(ON_AIR_FLOOR_DB, -120);
  assert.equal(calls[0].file, "ffmpeg");
  assert.deepEqual(calls[0].args, ["-nostdin", "-loglevel", "error", "-f", "pulse", "-i", "fm.monitor", "-t", "1", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"]);
  assert.equal(calls[0].opts.timeout, 5000);
  assert.notEqual(calls[0].opts.shell, true, "no shell");
  answer = { err: null, out: sine(32767 * 0.1) };
  assert.ok(Math.abs((await read())! + 20) < 0.1);
  assert.equal(logs.length, 0, "a good read logs nothing");
  // Failures: a spawn error, a timeout, an empty output. Each gives null, logged as a count and a reason only.
  answer = { err: Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }), out: Buffer.alloc(0) };
  assert.equal(await read(), null);
  answer = { err: Object.assign(new Error("killed"), { killed: true, signal: "SIGKILL" }), out: Buffer.alloc(0) };
  assert.equal(await read(), null);
  answer = { err: null, out: Buffer.alloc(0) };
  assert.equal(await read(), null);
  assert.deepEqual(logs.map((l) => JSON.parse(l)), [
    { onAir: "no_reading", reason: "ENOENT", failures: 1 },
    { onAir: "no_reading", reason: "timeout", failures: 2 },
    { onAir: "no_reading", reason: "empty", failures: 3 },
  ]);
});

test("a failing reader never triggers a restart, however long it fails (C1)", async () => {
  const { createOnAirReader } = await load();
  const read = createOnAirReader({ device: "fm.monitor", execFile: (_f, _a, _o, cb) => cb(new Error("Connection refused"), Buffer.alloc(0)), log: () => {} });
  let now = 0;
  let restarts = 0;
  const health = createMusicHealth({ now: () => now, record: () => {}, requestBrowserRestart: () => restarts++, connected: () => true });
  for (let i = 0; i < 60; i++) {
    health.report({ type: "music_state", scene: { id: "k1", embed: "standalone" }, running: true, transport: "started", db: -20, playing: true });
    (health as any).onAir?.(await read());
    health.check();
    now += 30_000;
    health.report({ type: "music_state", scene: { id: "k1", embed: "standalone" }, running: true, transport: "started", db: -20, playing: true });
  }
  assert.equal(restarts, 0);
  assert.equal((health.status() as any).onAir?.db, null, "sin medición");
});
