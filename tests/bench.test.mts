import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adaptiveInterval, blocksTable, offlineEngines, project, projectBlocks, requestersPerMinute, runBench, BENCH_PRESETS } from "../controller/bench.ts";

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

test("C7: blocks and passes per hour: a call only for passes with something unread, one composition per block plus its tracks", () => {
  const b = projectBlocks({ usdPerCall: 0.002, passMinutes: 5, unreadShare: 0.5, usdPerTrack: 0.003, trackMinutes: 5, blockMinutes: 30 });
  assert.equal(b.callsPerHour, 6);
  assert.ok(Math.abs(b.passesUsdPerHour - 0.012) < 1e-12);
  assert.equal(b.tracksPerHour, 12); // 2 blocks an hour, each its first track and 5 more
  assert.ok(Math.abs(b.usdPerHour - (0.012 + 0.036)) < 1e-12);
  assert.ok(Math.abs(b.month24h - b.usdPerHour * 24 * 30) < 1e-9);
  // a track longer than the block: one composition per block
  assert.equal(projectBlocks({ usdPerCall: 0, passMinutes: 5, unreadShare: 1, usdPerTrack: 0, trackMinutes: 12, blockMinutes: 10 }).tracksPerHour, 6);
});

test("C7: the bench reports blocks and passes against rounds per preset, at the pass interval asked", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const priced = offlineEngines(0.002, 0.003);
  const result = await runBench({
    root, mode: "development", engines: ["api"], tracks: 1, roundsPerPreset: 2, maxUsd: 1, outDir: out, env: { ANTHROPIC_API_KEY: "k" },
    passMinutes: 10, blockMinutes: 30, offline: true, make: (kind) => priced(kind), log: () => {},
  });
  const s = result.summary as any;
  assert.equal(s.offline, true);
  assert.equal(s.settings.passMinutes, 10);
  for (const id of ["quiet", "peak", "viral"]) {
    const p = s.engines.api.presets[id];
    assert.equal(p.blocks.passes, 2, id);
    assert.ok(p.blocks.calls <= p.blocks.passes, id);
    assert.equal(p.blocks.projection.passMinutes, 10);
    assert.ok(p.blocks.projection.callsPerHour <= 6, `${id}: at most one call per pass`);
    assert.ok(Math.abs(p.savedUsdPerHour - (p.projection.usdPerHour - p.blocks.projection.usdPerHour)) < 1e-12);
    assert.ok(p.blocks.projection.usdPerHour < p.projection.usdPerHour, `${id}: blocks cost less than rounds`);
  }
  const md = fs.readFileSync(result.markdown, "utf8");
  assert.match(md, /Bloques de 30 min y pasadas cada 10 min contra rondas/);
  assert.match(md, /Medición sin llamadas/);
  assert.equal(blocksTable(s.engines.api.presets).split("\n").length, 2 + 3);
});

test("C7: a pass where everything was read makes no call, and the bench counts it so", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  let calls = 0;
  const traffic = (await import("../simulator/traffic.js")).default as any;
  const quiet = traffic.PRESETS.find((p: any) => p.id === "quiet");
  // only music requests the classifier reads: every pass is fully read
  const original = quiet.config.mix;
  quiet.config.mix = { music: 1, scene: 0, visits: 0, questions: 0, chatter: 0, spam: 0, injection: 0 };
  try {
    const result = await runBench({
      root, mode: "development", engines: ["api"], tracks: 0, roundsPerPreset: 2, maxUsd: 1, outDir: out, env: { ANTHROPIC_API_KEY: "k" },
      make: (kind) => async () => (kind === "round" && calls++, { ok: true, decision: { resolved: [], screen: "x", chat_reply: null }, durationMs: 1 }),
      log: () => {},
    });
    const p = (result.summary as any).engines.api.presets.quiet;
    assert.equal(p.blocks.calls, 0);
    assert.equal(p.blocks.projection.unreadShare, 0);
    assert.equal(p.blocks.projection.callsPerHour, 0);
  } finally {
    quiet.config.mix = original;
  }
});

test("C7: docs/SPEC.md records the blocks against rounds table", () => {
  const spec = fs.readFileSync(path.join(root, "docs/SPEC.md"), "utf8");
  const at = spec.indexOf("| Audiencia | Pasadas con algo sin leer |");
  assert.ok(at > 0, "the bench table is in the spec");
  const table = spec.slice(at).split("\n\n")[0].split("\n");
  for (const label of ["Tarde tranquila", "Hora pico", "Viral"]) assert.ok(table.some((l) => l.startsWith(`| ${label} |`)), label);
});
