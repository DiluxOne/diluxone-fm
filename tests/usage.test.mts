import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseOutput } from "../controller/brain.ts";
import { UsageLog, usageFrom } from "../controller/usage.ts";

const CLI = {
  is_error: false,
  duration_ms: 7423,
  total_cost_usd: 0.0012,
  usage: { input_tokens: 2, cache_creation_input_tokens: 2412, cache_read_input_tokens: 2506, output_tokens: 1406 },
  structured_output: { round: 1 },
};

test("reads tokens and cost from a claude -p result, ok or not", () => {
  assert.deepEqual(usageFrom(CLI), { inputTokens: 2, cacheCreationTokens: 2412, cacheReadTokens: 2506, outputTokens: 1406, costUsd: 0.0012 });
  assert.equal(usageFrom({}), null);
  const ok = parseOutput(JSON.stringify(CLI), "");
  assert.equal(ok.ok, true);
  assert.equal(ok.usage?.outputTokens, 1406);
  const failed = parseOutput(JSON.stringify({ ...CLI, is_error: true, result: "overloaded", structured_output: undefined }), "");
  assert.equal(failed.ok, false);
  assert.equal(failed.usage?.costUsd, 0.0012);
});

const report = (over: Record<string, unknown> = {}) => ({
  at: Date.parse("2026-10-24T21:00:00-03:00"),
  round: 3,
  accepted: [{ author: "@a", text: "más olas" }, { author: "@b", text: "cumbia" }],
  dropped: [{ message: { author: "@c", text: "www.spam.com" }, reason: "link" }],
  greetings: [{ author: "@d", text: "saludos desde Córdoba" }],
  brainMs: 7000,
  usage: { inputTokens: 2, cacheCreationTokens: 2400, cacheReadTokens: 2500, outputTokens: 1400, costUsd: 0.0012 },
  mode: "normal",
  ...over,
});

test("adds up a day per Argentina date and keeps it in a small file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-usage-"));
  const log = new UsageLog({ dir });
  log.record(report() as any);
  log.record(report({ errors: ["timeout"], usage: undefined, brainMs: 60000 }) as any);
  log.record(report({ round: undefined, skipped: "brain-off", brainMs: undefined, usage: undefined }) as any);
  log.record(report({ round: undefined, skipped: "no-requests", brainMs: undefined, usage: undefined, accepted: [], dropped: [] }) as any);
  // 23:30 in Argentina is already the next day in UTC, but still the same Argentina day.
  log.record(report({ at: Date.parse("2026-10-24T23:30:00-03:00") }) as any);

  const day = log.day("2026-10-24");
  assert.equal(day.brainCalls, 3);
  assert.equal(day.brainErrors, 1);
  assert.equal(day.skippedOff, 1);
  assert.equal(day.messages, 4 + 4 + 4 + 1 + 4);
  assert.equal(day.outputTokens, 2800);
  assert.equal(day.cacheReadTokens, 5000);
  assert.ok(Math.abs(day.costUsd - 0.0024) < 1e-9);
  assert.equal(day.brainMs, 74000);

  const file = path.join(dir, "2026-10-24.json");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).brainCalls, 3);
  // Nothing from the chat itself is stored.
  assert.ok(!fs.readFileSync(file, "utf8").includes("text"));
  // Another process reads it back.
  assert.equal(new UsageLog({ dir }).day("2026-10-24").brainCalls, 3);
});

test("the last days, newest first, with empty days filled in", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-usage-"));
  const now = Date.parse("2026-10-24T21:00:00-03:00");
  const log = new UsageLog({ dir, now: () => now });
  log.record(report() as any);
  const days = log.lastDays(7);
  assert.equal(days.length, 7);
  assert.equal(days[0].date, "2026-10-24");
  assert.equal(days[0].brainCalls, 1);
  assert.equal(days[6].date, "2026-10-18");
  assert.equal(days[6].brainCalls, 0);
});

test("a store in memory works without a folder", () => {
  const log = new UsageLog({});
  log.record(report() as any);
  assert.equal(log.day("2026-10-24").brainCalls, 1);
});
