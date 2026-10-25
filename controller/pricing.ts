// What a call costs on the API, per million tokens, by model and effective date, so history can be recomputed
// when prices change. Rates from Anthropic's published model table (cached 2026-10-06 in the claude-api skill);
// cache writes are 1.25× input (5-minute TTL) and cache reads 0.1× input. Haiku 5.5's rates apply to prompts up
// to 100K tokens; ours are a few thousand.
import type { Usage } from "./usage.ts";

export type Price = {
  model: string;
  effectiveFrom: string; // YYYY-MM-DD, UTC
  input: number; // USD per million tokens
  output: number;
  cacheWrite: number;
  cacheRead: number;
  source: string;
};

const SOURCE = "Anthropic model table (claude-api skill, cached 2026-10-06)";

export const PRICES: Price[] = [
  { model: "claude-haiku-5-5", effectiveFrom: "2026-10-06", input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01, source: SOURCE },
  { model: "claude-sonnet-5-5", effectiveFrom: "2026-10-06", input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2, source: SOURCE },
];

// The settings speak in aliases ("haiku", "sonnet", as Claude Code does); the API needs model ids.
const MODEL_IDS: Record<string, string> = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5" };

export function modelId(model: string): string {
  return MODEL_IDS[model] || model;
}

export function priceFor(model: string, at: number, table: Price[] = PRICES): Price | null {
  const id = modelId(model);
  let best: Price | null = null;
  for (const p of table) {
    if (p.model !== id || Date.parse(`${p.effectiveFrom}T00:00:00Z`) > at) continue;
    if (!best || p.effectiveFrom > best.effectiveFrom) best = p;
  }
  return best;
}

export function costUsd(usage: Pick<Usage, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheCreationTokens">, price: Price): number {
  return (
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheCreationTokens * price.cacheWrite
  ) / 1e6;
}
