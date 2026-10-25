// The api engine: the same prompts, schemas and safety as `claude -p`, through the Messages API with the official
// SDK. No tools at all, the system prompt cached, strict JSON output (structured outputs) and the chat sent as data
// in the user turn. Without Claude Code's own instructions around it, each call reads far fewer tokens.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainResult } from "./brain.ts";
import type { Effort, Thinking } from "./engine-settings.ts";
import { normalizeToSchema } from "./normalize.ts";
import { costUsd, modelId, priceFor } from "./pricing.ts";
import type { Usage } from "./usage.ts";

export type ApiBrainOptions = {
  promptFile: string;
  schemaFile: string;
  model: string; // alias ("haiku") or model id
  effort: Effort;
  thinking: Thinking;
  timeoutMs?: number;
  maxTokens?: number;
  apiKey?: string;
  client?: Pick<Anthropic, "messages">; // tests pass a fake
};

const TIMEOUT_MS = 60_000;
const MAX_TOKENS = 16_000;
// Structured outputs don't support these (lengths, counts, ranges, patterns): they are stripped from the schema
// sent to the API and stated in the property's description instead, so the model still sees them. normalize.ts
// trims the answer to the length and count limits, and our own validation (ajv + validation.ts, sheet.js) still
// enforces all of them.
const UNSUPPORTED = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "pattern", "minItems", "maxItems", "uniqueItems"]);

function limitsText(schema: Record<string, any>): string {
  const parts: string[] = [];
  if (typeof schema.maxItems === "number") parts.push(`At most ${schema.maxItems} items.`);
  if (typeof schema.minItems === "number" && schema.minItems > 0) parts.push(`At least ${schema.minItems} items.`);
  if (typeof schema.maxLength === "number") parts.push(`At most ${schema.maxLength} characters.`);
  if (typeof schema.minLength === "number" && schema.minLength > 0) parts.push(`At least ${schema.minLength} characters.`);
  if (typeof schema.minimum === "number" && typeof schema.maximum === "number") parts.push(`From ${schema.minimum} to ${schema.maximum}.`);
  else if (typeof schema.minimum === "number") parts.push(`At least ${schema.minimum}.`);
  else if (typeof schema.maximum === "number") parts.push(`At most ${schema.maximum}.`);
  if (typeof schema.pattern === "string") parts.push(`Matches ${schema.pattern}.`);
  return parts.join(" ");
}

// The schema as structured outputs accepts it: unsupported constraints moved into descriptions, every object closed.
export function apiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(apiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED.has(key)) continue;
    out[key] = key === "enum" || key === "const" || key === "required" ? value : apiSchema(value);
  }
  const limits = limitsText(schema as Record<string, any>);
  if (limits) out.description = [out.description, limits].filter(Boolean).join(" ");
  if (out.type === "object" || out.properties) out.additionalProperties = false;
  return out;
}

function usageOf(message: { usage?: any }, model: string): Usage | undefined {
  const u = message.usage;
  if (!u) return undefined;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const usage = {
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
    cacheCreationTokens: n(u.cache_creation_input_tokens),
  };
  const price = priceFor(model, Date.now());
  return { ...usage, costUsd: price ? costUsd(usage, price) : 0, model, engine: "api" };
}

export function createApiBrain(options: ApiBrainOptions): Brain {
  const system = fs.readFileSync(options.promptFile, "utf8");
  const contract = JSON.parse(fs.readFileSync(options.schemaFile, "utf8"));
  const schema = apiSchema(contract) as Record<string, unknown>;
  const model = modelId(options.model);
  const timeoutMs = options.timeoutMs || TIMEOUT_MS;
  let client = options.client;

  return async (input): Promise<BrainResult> => {
    const started = Date.now();
    const done = (r: Omit<BrainResult, "durationMs">) => ({ ...r, durationMs: Date.now() - started }) as BrainResult;
    client ??= new Anthropic({ apiKey: options.apiKey });
    let response: Anthropic.Message;
    try {
      response = await client.messages.create(
        {
          model,
          max_tokens: options.maxTokens || MAX_TOKENS,
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          ...(options.thinking === "disabled" ? { thinking: { type: "disabled" } } : {}),
          output_config: { effort: options.effort, format: { type: "json_schema", schema } },
          messages: [{ role: "user", content: JSON.stringify(input) }],
        },
        { timeout: timeoutMs, maxRetries: 1 },
      );
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) return done({ ok: false, error: `rate limited: ${err.message}`.slice(0, 300), usageLimit: true });
      if (err instanceof Anthropic.APIError) return done({ ok: false, error: `API error ${err.status ?? ""}: ${err.message}`.slice(0, 300), usageLimit: false });
      return done({ ok: false, error: String((err as Error)?.message || err).slice(0, 300), usageLimit: false });
    }

    let usage = usageOf(response, model);
    const withUsage = () => (usage ? { usage } : {});
    if (response.stop_reason === "refusal") return done({ ok: false, error: "the model refused", usageLimit: false, ...withUsage() });
    if (response.stop_reason === "max_tokens") return done({ ok: false, error: "cut at max_tokens", usageLimit: false, ...withUsage() });
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return done({ ok: false, error: `not JSON: ${text.slice(0, 120)}`, usageLimit: false, ...withUsage() });
    }
    // Bring the answer within the contract's length and count limits (trimming only), and count what changed.
    const { value, changes } = normalizeToSchema(parsed, contract);
    if (changes.length && usage) usage = { ...usage, normalizations: changes.length };
    return done({ ok: true, decision: value, ...withUsage(), ...(changes.length ? { normalized: changes.map((c) => `${c.path} ${c.kind} ${c.from}→${c.to}`) } : {}) });
  };
}
