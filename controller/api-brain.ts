// The api engine: the same prompts, schemas and safety as `claude -p`, through the Messages API with the official
// SDK. No tools at all, the system prompt cached, strict JSON output (structured outputs) and the chat sent as data
// in the user turn. Without Claude Code's own instructions around it, each call reads far fewer tokens.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainResult } from "./brain.ts";
import type { Effort, Thinking } from "./engine-settings.ts";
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
// Structured outputs reject these; our own validation (ajv + validation.ts, sheet.js) still enforces them.
const UNSUPPORTED = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "pattern", "minItems", "maxItems", "uniqueItems"]);

// The schema as structured outputs accepts it: unsupported constraints out, every object closed.
export function apiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(apiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED.has(key)) continue;
    out[key] = key === "enum" || key === "const" || key === "required" ? value : apiSchema(value);
  }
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
  const schema = apiSchema(JSON.parse(fs.readFileSync(options.schemaFile, "utf8"))) as Record<string, unknown>;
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

    const usage = usageOf(response, model);
    const withUsage = usage ? { usage } : {};
    if (response.stop_reason === "refusal") return done({ ok: false, error: "the model refused", usageLimit: false, ...withUsage });
    if (response.stop_reason === "max_tokens") return done({ ok: false, error: "cut at max_tokens", usageLimit: false, ...withUsage });
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    try {
      return done({ ok: true, decision: JSON.parse(text), ...withUsage });
    } catch {
      return done({ ok: false, error: `not JSON: ${text.slice(0, 120)}`, usageLimit: false, ...withUsage });
    }
  };
}
