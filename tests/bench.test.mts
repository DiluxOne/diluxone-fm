import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adaptiveInterval, project, requestersPerMinute, runBench, BENCH_PRESETS } from "../controller/bench.ts";

const root = path.join(import.meta.dirname, "..");

test("adaptive round interval from distinct requesters per minute", () => {
  assert.equal(adaptiveInterval(0), 180);
  assert.equal(adaptiveInterval(4.9), 180);
  assert.equal(adaptiveInterval(5), 120);
  assert.equal(adaptiveInterval(14.9), 120);
  assert.equal(adaptiveInterval(15), 90);
  assert.equal(adaptiveInterval(29), 90);
  assert.equal(adaptiveInterval(30), 60);
  assert.equal(adaptiveInterval(2000), 60);
});

test("requesters per minute for the presets: quiet afternoon slow, rush hour and viral at the minimum interval", () => {
  const by = Object.fromEntries(BENCH_PRESETS.map((p) => [p.id, adaptiveInterval(requestersPerMinute(p.config))]));
  assert.equal(by.quiet, 180);
  assert.equal(by.peak, 60);
  assert.equal(by.viral, 60);
});

test("projection: per hour from the interval, per month for 4 and 24 hours a day, composer on top", () => {
  const p = project({ usdPerRound: 0.001, intervalSeconds: 60, usdPerTrack: 0.002, trackMinutes: 5 });
  assert.equal(p.roundsPerHour, 60);
  assert.ok(Math.abs(p.roundsUsdPerHour - 0.06) < 1e-12);
  assert.ok(Math.abs(p.composerUsdPerHour - 0.024) < 1e-12); // 12 tracks an hour
  assert.ok(Math.abs(p.usdPerHour - 0.084) < 1e-12);
  assert.ok(Math.abs(p.month4h - 0.084 * 4 * 30) < 1e-9);
  assert.ok(Math.abs(p.month24h - 0.084 * 24 * 30) < 1e-9);
});

test("a benchmark run with fake engines: compositions, rounds per preset, a spend cap and files written", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const usage = (cost: number) => ({ inputTokens: 1000, outputTokens: 500, cacheReadTokens: 2000, cacheCreationTokens: 0, costUsd: cost });
  const result = await runBench({
    root,
    mode: "development",
    engines: ["claude-code", "api"],
    tracks: 2,
    roundsPerPreset: 1,
    maxUsd: 1,
    outDir: out,
    env: { ANTHROPIC_API_KEY: "k" },
    make: (kind, engine) => async () =>
      kind === "track"
        ? { ok: false, error: "fake composer", usageLimit: false, durationMs: 5, usage: usage(engine === "api" ? 0.001 : 0.003) }
        : { ok: false, error: "fake round", usageLimit: false, durationMs: 7, usage: usage(engine === "api" ? 0.0005 : 0.0015) },
    log: () => {},
  });
  const s = result.summary as any;
  assert.deepEqual(Object.keys(s.engines).sort(), ["api", "claude-code"]);
  assert.equal(s.engines.api.tracks.calls, 2);
  assert.ok(Math.abs(s.engines.api.tracks.usdPerTrack - 0.001) < 1e-12);
  assert.equal(s.engines["claude-code"].presets.peak.rounds, 1);
  assert.ok(s.engines.api.presets.peak.projection.month24h > 0);
  assert.ok(fs.existsSync(result.file));
  assert.ok(fs.readFileSync(result.markdown, "utf8").includes("api"));
  assert.ok(s.spentUsd < 1);

  // the cap stops the run
  const capped = await runBench({
    root, mode: "development", engines: ["api"], tracks: 50, roundsPerPreset: 50, maxUsd: 0.005, outDir: out,
    env: { ANTHROPIC_API_KEY: "k" },
    make: () => async () => ({ ok: true, decision: {}, durationMs: 1, usage: usage(0.002) }),
    log: () => {},
  });
  assert.equal((capped.summary as any).stoppedByCap, true);
  assert.ok((capped.summary as any).spentUsd <= 0.005 + 0.002);
});

test("without an API key the api engine is skipped and said so", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const r = await runBench({
    root, mode: "development", engines: ["api"], tracks: 1, roundsPerPreset: 1, maxUsd: 1, outDir: out, env: {},
    make: () => async () => ({ ok: true, decision: {}, durationMs: 1 }),
    log: () => {},
  });
  assert.match((r.summary as any).skipped.api, /ANTHROPIC_API_KEY/);
});
