import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { brainEnv, createConfiguredBrain } from "../controller/brain.ts";
import { apiSchema, createApiBrain } from "../controller/api-brain.ts";
import { costUsd, modelId, priceFor, PRICES } from "../controller/pricing.ts";
import { engineDefaults, validateEngineSettings, ENGINE_DEFAULTS } from "../controller/engine-settings.ts";
import { loadEnvLocal } from "../controller/env-local.ts";

const root = path.join(import.meta.dirname, "..");
const promptFile = path.join(root, "prompts/round.md");
const schemaFile = path.join(root, "schema/round.schema.json");

// A stand-in for the SDK client: records the request and answers with a canned message.
function fakeClient(answer: (params: any) => any) {
  const calls: any[] = [];
  return {
    calls,
    messages: {
      create: async (params: any, options?: any) => {
        calls.push({ params, options });
        return answer(params);
      },
    },
  };
}

const message = (text: string, over: Record<string, unknown> = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  stop_reason: "end_turn",
  stop_details: null,
  content: [{ type: "text", text }],
  usage: { input_tokens: 1200, output_tokens: 800, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000 },
  ...over,
});

test("pricing: Haiku 5.5 by its model id and alias, priced per million tokens with cache rates", () => {
  assert.equal(modelId("haiku"), "claude-haiku-5-5");
  assert.equal(modelId("sonnet"), "claude-sonnet-5-5");
  assert.equal(modelId("claude-haiku-5-5"), "claude-haiku-5-5");
  const price = priceFor("claude-haiku-5-5", Date.parse("2026-10-25T00:00:00Z"));
  assert.ok(price);
  assert.equal(price.input, 0.1);
  assert.equal(price.output, 0.5);
  assert.equal(price.cacheRead, 0.01); // 0.1× input
  assert.equal(price.cacheWrite, 0.125); // 1.25× input, 5-minute TTL
  // 1M of each kind costs exactly the table's rates.
  const usd = costUsd({ inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6, cacheCreationTokens: 1e6 }, price);
  assert.equal(Math.round(usd * 1e6) / 1e6, 0.1 + 0.5 + 0.01 + 0.125);
  for (const p of PRICES) assert.match(p.effectiveFrom, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(priceFor("claude-unknown", Date.now()), null);
});

test("pricing: the newest price in effect at a date wins", () => {
  const table = [
    { model: "m", effectiveFrom: "2026-01-01", input: 1, output: 1, cacheWrite: 1, cacheRead: 1, source: "a" },
    { model: "m", effectiveFrom: "2026-06-01", input: 2, output: 2, cacheWrite: 2, cacheRead: 2, source: "b" },
  ];
  assert.equal(priceFor("m", Date.parse("2026-03-01"), table)?.input, 1);
  assert.equal(priceFor("m", Date.parse("2026-07-01"), table)?.input, 2);
  assert.equal(priceFor("m", Date.parse("2025-12-01"), table), null);
});

test("apiSchema keeps what structured outputs support and leaves the rest to our own validation", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root, "schema/track.schema.json"), "utf8"));
  const out = apiSchema(schema);
  const text = JSON.stringify(out);
  for (const key of ["$schema", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "pattern"]) {
    assert.ok(!text.includes(`"${key}"`), key);
  }
  // every object closes its properties
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "object" || node.properties) assert.equal(node.additionalProperties, false);
    for (const v of Object.values(node)) walk(v);
  };
  walk(out);
  assert.ok(text.includes('"enum"'));
  // the source schema is untouched
  assert.ok(JSON.stringify(schema).includes('"maxItems"'));
});

test("api engine: cached system prompt, strict JSON output, effort, and the decision parsed from the text", async () => {
  const client = fakeClient(() => message(JSON.stringify({ round: 3, ok: true })));
  const brain = createApiBrain({ promptFile, schemaFile, model: "haiku", effort: "low", thinking: "adaptive", client: client as any });
  const r = await brain({ round: 3, messages: [] });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.decision, { round: 3, ok: true });
  const { params, options } = client.calls[0];
  assert.equal(params.model, "claude-haiku-5-5");
  assert.equal(params.system[0].type, "text");
  assert.equal(params.system[0].text, fs.readFileSync(promptFile, "utf8"));
  assert.deepEqual(params.system[0].cache_control, { type: "ephemeral" });
  assert.equal(params.output_config.format.type, "json_schema");
  assert.equal(params.output_config.effort, "low");
  assert.equal(params.thinking, undefined); // adaptive is the model's default: not sent
  assert.equal(params.tools, undefined); // never any tools
  assert.equal(params.messages.length, 1);
  assert.equal(params.messages[0].role, "user");
  assert.deepEqual(JSON.parse(params.messages[0].content), { round: 3, messages: [] }); // the chat goes in as data
  assert.ok(options.timeout > 0);
  // usage with the engine, model and the cost from the price table
  assert.ok(r.usage);
  assert.equal(r.usage!.engine, "api");
  assert.equal(r.usage!.model, "claude-haiku-5-5");
  assert.equal(r.usage!.inputTokens, 1200);
  assert.equal(r.usage!.cacheReadTokens, 3000);
  assert.equal(r.usage!.outputTokens, 800);
  const expected = (1200 * 0.1 + 800 * 0.5 + 3000 * 0.01) / 1e6;
  assert.ok(Math.abs(r.usage!.costUsd - expected) < 1e-12);
});

test("api engine: thinking can be turned off", async () => {
  const client = fakeClient(() => message("{}"));
  await createApiBrain({ promptFile, schemaFile, model: "haiku", effort: "low", thinking: "disabled", client: client as any })({});
  assert.deepEqual(client.calls[0].params.thinking, { type: "disabled" });
});

test("api engine: refusals, truncation and broken JSON are errors, still with their usage", async () => {
  for (const [over, text, re] of [
    [{ stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: "x" } }, "", /refus/],
    [{ stop_reason: "max_tokens" }, '{"round": 1', /max_tokens/],
    [{}, "not json", /JSON/],
  ] as const) {
    const brain = createApiBrain({ promptFile, schemaFile, model: "haiku", effort: "low", thinking: "adaptive", client: fakeClient(() => message(text, over as any)) as any });
    const r = await brain({});
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.match(r.error, re);
      assert.equal(r.usageLimit, false);
      assert.ok(r.usage);
    }
  }
});

test("api engine: a 429 counts as a usage limit, other API errors do not", async () => {
  const headers = new Headers();
  const rate = new Anthropic.RateLimitError(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, "slow down", headers);
  const auth = new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "bad key" } }, "bad key", headers);
  for (const [err, limit] of [[rate, true], [auth, false], [new Error("socket hang up"), false]] as const) {
    const client = { messages: { create: async () => { throw err; } } };
    const r = await createApiBrain({ promptFile, schemaFile, model: "haiku", effort: "low", thinking: "adaptive", client: client as any })({});
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.usageLimit, limit, String(err));
  }
});

test("claude-code engine with API billing passes the API key and never the subscription token", () => {
  const source = { PATH: "/usr/bin", HOME: "/h", ANTHROPIC_API_KEY: "sk-ant-x", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "tok", CLAUDE_CONFIG_DIR: "/c" };
  assert.deepEqual(brainEnv(source, "api"), { PATH: "/usr/bin", HOME: "/h", ANTHROPIC_API_KEY: "sk-ant-x", CLAUDE_CONFIG_DIR: "/c" });
  assert.deepEqual(brainEnv(source, "subscription"), { PATH: "/usr/bin", HOME: "/h", CLAUDE_CODE_OAUTH_TOKEN: "tok", CLAUDE_CONFIG_DIR: "/c" });
  assert.deepEqual(brainEnv(source), brainEnv(source, "subscription"));
});

test("engine settings: defaults by mode, validation, and no subscription in production", () => {
  assert.deepEqual(engineDefaults({}, "development"), { ...ENGINE_DEFAULTS, billing: "subscription" });
  assert.equal(engineDefaults({}, "production").billing, "api");
  assert.equal(engineDefaults({ FM_BRAIN_ENGINE: "api" }, "production").engine, "api");
  assert.equal(engineDefaults({ FM_BRAIN_ENGINE: "claude-code" }, "production").engine, "claude-code");
  assert.equal(engineDefaults({ FM_BRAIN_ENGINE: "nope" }, "production").engine, ENGINE_DEFAULTS.engine);
  // production refuses the subscription, even from the environment
  assert.equal(engineDefaults({ FM_BRAIN_BILLING: "subscription" }, "production").billing, "api");
  const bad = validateEngineSettings({ billing: "subscription" }, engineDefaults({}, "production"), "production");
  assert.equal(bad.ok, false);
  const ok = validateEngineSettings({ engine: "api", roundEffort: "medium", thinking: "disabled" }, engineDefaults({}, "development"), "development");
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual([ok.settings.engine, ok.settings.roundEffort, ok.settings.thinking], ["api", "medium", "disabled"]);
  assert.equal(validateEngineSettings({ engine: "openai" }, ENGINE_DEFAULTS, "development").ok, false);
  assert.equal(validateEngineSettings({ roundModel: "opus" }, ENGINE_DEFAULTS, "development").ok, false);
  assert.equal(validateEngineSettings(null, ENGINE_DEFAULTS, "development").ok, false);
});

test("configured brain: switches engines live and caches one brain per configuration", async () => {
  let current = { engine: "api" as const, billing: "api" as const, model: "haiku", effort: "low" as const, thinking: "adaptive" as const };
  const made: string[] = [];
  const brain = createConfiguredBrain({
    promptFile, schemaFile, mode: "development", config: () => current, env: { ANTHROPIC_API_KEY: "k" },
    make: (c) => { made.push(`${c.engine}:${c.billing}:${c.model}`); return async () => ({ ok: true, decision: c.engine, durationMs: 1 }); },
  });
  assert.deepEqual(await brain({}), { ok: true, decision: "api", durationMs: 1 });
  await brain({});
  current = { ...current, engine: "claude-code" as any };
  const r = await brain({});
  assert.equal(r.ok && r.decision, "claude-code");
  assert.deepEqual(made, ["api:api:haiku", "claude-code:api:haiku"]);
});

test("configured brain: refuses the subscription in production and an API engine without a key", async () => {
  const sub = createConfiguredBrain({
    promptFile, schemaFile, mode: "production", env: { CLAUDE_CODE_OAUTH_TOKEN: "t" },
    config: () => ({ engine: "claude-code", billing: "subscription", model: "haiku", effort: "low", thinking: "adaptive" }),
  });
  const a = await sub({});
  assert.equal(a.ok, false);
  if (!a.ok) assert.match(a.error, /subscription/);
  const nokey = createConfiguredBrain({
    promptFile, schemaFile, mode: "development", env: {},
    config: () => ({ engine: "api", billing: "api", model: "haiku", effort: "low", thinking: "adaptive" }),
  });
  const b = await nokey({});
  assert.equal(b.ok, false);
  if (!b.ok) assert.match(b.error, /ANTHROPIC_API_KEY/);
});

test(".env.local: loads KEY=VALUE lines without overriding the environment, ignores comments", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "envlocal-"));
  fs.writeFileSync(path.join(dir, ".env.local"), '# comment\nANTHROPIC_API_KEY="sk-ant-test"\nFM_BRAIN_ENGINE=api\nEXISTING=new\n\nBROKEN LINE\n');
  const env: Record<string, string | undefined> = { EXISTING: "old" };
  const loaded = loadEnvLocal(dir, env, "development");
  assert.deepEqual(loaded.sort(), ["ANTHROPIC_API_KEY", "FM_BRAIN_ENGINE"]);
  assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-test");
  assert.equal(env.FM_BRAIN_ENGINE, "api");
  assert.equal(env.EXISTING, "old");
  assert.deepEqual(loadEnvLocal(path.join(dir, "missing"), env, "development"), []);
});
