import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adaptiveInterval, project, projectBlocks, requestersPerMinute, runBench, BENCH_PRESETS } from "../controller/bench.ts";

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

test("blocks projection: a call per pass only when something was unread, a track every trackMinutes plus one per block (C7)", () => {
  const p = projectBlocks({ usdPerCall: 0.002, callShare: 0.5, passMinutes: 5, blockMinutes: 30, usdPerTrack: 0.01, trackMinutes: 5 });
  assert.equal(p.passesPerHour, 12);
  assert.equal(p.callsPerHour, 6);
  assert.ok(Math.abs(p.passesUsdPerHour - 0.012) < 1e-12);
  assert.ok(Math.abs(p.composerUsdPerHour - 0.01 * 14) < 1e-12); // 12 in-block tracks and 2 block openers
  assert.ok(Math.abs(p.usdPerHour - (0.012 + 0.14)) < 1e-12);
  assert.ok(Math.abs(p.month24h - p.usdPerHour * 24 * 30) < 1e-9);
  // Nothing unread: no pass calls at all.
  assert.equal(projectBlocks({ usdPerCall: 0.002, callShare: 0, passMinutes: 5, blockMinutes: 30, usdPerTrack: 0, trackMinutes: 5 }).usdPerHour, 0);
});

test("a benchmark run reports blocks and passes against rounds per preset, at the pass interval asked for (C7)", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const usage = (cost: number) => ({ inputTokens: 1000, outputTokens: 500, cacheReadTokens: 2000, cacheCreationTokens: 0, costUsd: cost });
  const inputs: any[] = [];
  const result = await runBench({
    root, mode: "development", engines: ["api"], tracks: 1, roundsPerPreset: 2, passMinutes: 10, blockMinutes: 60, maxUsd: 1, outDir: out,
    env: { ANTHROPIC_API_KEY: "k" },
    make: (kind) => async (input: any) => {
      if (kind === "round") inputs.push(input);
      return kind === "track"
        ? { ok: false, error: "fake composer", usageLimit: false, durationMs: 5, usage: usage(0.003) }
        : { ok: true, decision: { resolved: [], screen: "El chat pide cumbia", chat_reply: null }, durationMs: 7, usage: usage(0.001) };
    },
    log: () => {},
  });
  const s = result.summary as any;
  assert.equal(s.settings.passMinutes, 10);
  assert.equal(s.settings.blockMinutes, 60);
  for (const id of ["quiet", "peak", "viral"]) {
    const p = s.engines.api.presets[id];
    assert.ok(p.blocks, `${id} has the blocks projection`);
    assert.equal(p.blocks.passMinutes, 10);
    assert.equal(p.blocks.passesPerHour, 6);
    assert.ok(p.passes.passes > 0);
    assert.ok(p.passes.calls <= p.passes.passes);
    assert.ok(Math.abs(p.savedUsdPerHour - (p.projection.usdPerHour - p.blocks.usdPerHour)) < 1e-12);
  }
  // A pass's input names the pass, never a round.
  assert.ok(inputs.some((i) => i.pass !== undefined && i.round === undefined));
  // Today's rounds still at their adaptive interval, for the comparison.
  assert.equal(s.engines.api.presets.peak.projection.intervalSeconds, 60);
  const md = fs.readFileSync(result.markdown, "utf8");
  assert.match(md, /## Bloques y pasadas contra rondas: motor api/);
  assert.match(md, /Un bloque de 60 min, una pasada cada 10 min/);
  assert.match(md, /\| Audiencia \| Mensajes por pasada \| Pasadas con llamada \|/);
});

test("docs/SPEC.md records the blocks-against-rounds bench result (C7)", () => {
  const spec = fs.readFileSync(path.join(root, "docs/SPEC.md"), "utf8");
  const at = spec.indexOf("Bench result: blocks against rounds");
  assert.ok(at > 0, "the recorded result's heading");
  const table = spec.slice(at, at + 3000);
  assert.match(table, /\| Audiencia \| Mensajes por pasada \| Pasadas con llamada \| US\$ por llamada \| US\$ por hora \(bloques\) \| US\$ por hora \(rondas\) \|/);
  for (const label of BENCH_PRESETS.map((p) => p.label)) assert.ok(table.includes(`| ${label} |`), label);
});

test("--estimate: no call goes out, each one is priced from its size, and the report says it is an estimate (C7)", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const r = await runBench({ root, mode: "development", engines: ["api"], tracks: 1, roundsPerPreset: 1, maxUsd: 1, outDir: out, env: {}, estimate: true, log: () => {} });
  const s = r.summary as any;
  assert.equal(s.estimate, true);
  assert.deepEqual(s.skipped, {}); // no key needed
  assert.equal(s.engines.api.tracks.valid, 1);
  assert.ok(s.engines.api.tracks.usdPerTrack > 0);
  assert.ok(s.engines.api.presets.peak.passes.usdPerCall > 0);
  assert.match(fs.readFileSync(r.markdown, "utf8"), /Estimación sin llamadas reales/);
});
