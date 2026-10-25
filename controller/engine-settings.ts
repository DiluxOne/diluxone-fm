// How the brain (rounds) and the composer reach Claude, set live from the control center and defaulted from the
// environment. Two engines:
// - "claude-code": headless Claude Code (`claude -p`), as the radio started.
// - "api": the Messages API through the official SDK, with no Claude Code overhead in the prompt.
// And two ways to pay, for the claude-code engine ("billing"): Dilo's subscription (development only: Anthropic's
// terms ask for an API key for a service that answers the public) or an API key. The api engine always uses the key.
import type { Mode } from "./mode.ts";

export type Engine = "claude-code" | "api";
export type Billing = "subscription" | "api";
export type Effort = "low" | "medium" | "high";
export type Thinking = "adaptive" | "disabled";
export type ModelAlias = "haiku" | "sonnet";

export type EngineSettings = {
  engine: Engine;
  billing: Billing;
  roundModel: ModelAlias; // the composer's model lives with the music settings
  roundEffort: Effort; // api engine only: Claude Code picks its own
  composerEffort: Effort;
  thinking: Thinking; // api engine only
};

export const ENGINE_DEFAULTS: EngineSettings = {
  engine: "claude-code",
  billing: "api",
  roundModel: "haiku",
  roundEffort: "low",
  composerEffort: "medium",
  thinking: "adaptive",
};

const CHOICES = {
  engine: ["claude-code", "api"],
  billing: ["subscription", "api"],
  roundModel: ["haiku", "sonnet"],
  roundEffort: ["low", "medium", "high"],
  composerEffort: ["low", "medium", "high"],
  thinking: ["adaptive", "disabled"],
} as const;

// FM_BRAIN_ENGINE and FM_BRAIN_BILLING pick the start values; production never starts on the subscription.
export function engineDefaults(env: Record<string, string | undefined>, mode: Mode): EngineSettings {
  const engine = (CHOICES.engine as readonly string[]).includes(env.FM_BRAIN_ENGINE || "") ? (env.FM_BRAIN_ENGINE as Engine) : ENGINE_DEFAULTS.engine;
  const asked = (CHOICES.billing as readonly string[]).includes(env.FM_BRAIN_BILLING || "") ? (env.FM_BRAIN_BILLING as Billing) : null;
  const billing: Billing = mode === "production" ? "api" : asked || "subscription";
  return { ...ENGINE_DEFAULTS, engine, billing };
}

export type EngineValidation = { ok: true; settings: EngineSettings } | { ok: false; errors: string[] };

// Merges a partial change over `base`; every value is checked, nothing is coerced.
export function validateEngineSettings(raw: unknown, base: EngineSettings, mode: Mode): EngineValidation {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["settings must be an object"] };
  const input = raw as Record<string, unknown>;
  const settings: Record<string, unknown> = { ...base };
  const errors: string[] = [];
  for (const [key, options] of Object.entries(CHOICES)) {
    if (input[key] === undefined) continue;
    if (!(options as readonly unknown[]).includes(input[key])) errors.push(`${key}: one of ${options.join(", ")}`);
    else settings[key] = input[key];
  }
  if (mode === "production" && settings.billing === "subscription") {
    errors.push("billing: production uses an API key; the subscription is for development only");
  }
  return errors.length ? { ok: false, errors } : { ok: true, settings: settings as EngineSettings };
}
