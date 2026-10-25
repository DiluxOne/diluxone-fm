// The brain (docs/SPEC.md 5): headless Claude Code with no tools, no MCP, no session, a clean environment, an
// empty working directory, and only the schema's object back. createConfiguredBrain picks, at every call, between
// this claude-code engine and the api engine (api-brain.ts), with the model, effort and billing the settings say.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApiBrain } from "./api-brain.ts";
import type { Billing, Effort, Engine, Thinking } from "./engine-settings.ts";
import type { Mode } from "./mode.ts";
import { usageFrom, type Usage } from "./usage.ts";

export type BrainResult =
  | { ok: true; decision: unknown; durationMs: number; usage?: Usage; normalized?: string[] } // normalized: what the api engine trimmed
  | { ok: false; error: string; usageLimit: boolean; durationMs: number; usage?: Usage };

export type Brain = (input: unknown) => Promise<BrainResult>;

export type BrainOptions = {
  promptFile: string;
  schemaFile: string;
  model?: string;
  billing?: Billing; // which credential Claude Code gets (default: the subscription)
  effort?: Effort; // claude --effort: rounds run at low
  timeoutMs?: number;
  sandboxDir?: string;
  command?: string;
  commandArgs?: string[]; // only for tests: arguments placed before claude's own
};

const TIMEOUT_MS = 60_000;
const USAGE_LIMIT = /usage limit|rate limit|hit your limit|limit reached|too many requests/i;

// The CLI's schema validator does not resolve the draft 2020-12 meta-schema URI, so "$schema" is left out.
export function brainArgs(options: { promptFile: string; schema: Record<string, unknown>; model: string; effort?: Effort }): string[] {
  const { $schema, ...schema } = options.schema;
  return [
    "-p",
    "--model", options.model,
    ...(options.effort ? ["--effort", options.effort] : []),
    "--tools", "",
    "--strict-mcp-config",
    "--system-prompt-file", options.promptFile,
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
    "--max-turns", "3",
    "--no-session-persistence",
  ];
}

// Built from scratch with exactly one credential: on the subscription, ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN
// would take precedence and switch to paid API usage; with API billing, only the key goes in. Nothing else from
// the service leaks in.
export function brainEnv(source: Record<string, string | undefined>, billing: Billing = "subscription"): Record<string, string> {
  const env: Record<string, string> = {};
  const credential = billing === "api" ? "ANTHROPIC_API_KEY" : "CLAUDE_CODE_OAUTH_TOKEN";
  for (const key of ["PATH", "HOME", credential, "CLAUDE_CONFIG_DIR"]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  return env;
}

export function parseOutput(
  stdout: string,
  stderr: string,
): { ok: true; decision: unknown; usage?: Usage } | { ok: false; error: string; usageLimit: boolean; usage?: Usage } {
  let out: Record<string, unknown>;
  try {
    out = JSON.parse(stdout);
  } catch {
    const text = (stderr || stdout).trim().slice(0, 300) || "no output";
    return { ok: false, error: text, usageLimit: USAGE_LIMIT.test(text) };
  }
  // Tokens and API-equivalent cost come with every answer, ok or not.
  const usage = usageFrom(out);
  const withUsage = usage ? { usage } : {};
  if (out.is_error || out.structured_output === undefined) {
    const text = String(out.result ?? out.subtype ?? "no structured_output").slice(0, 300);
    const usageLimit = out.api_error_status === 429 || USAGE_LIMIT.test(text) || USAGE_LIMIT.test(stderr);
    return { ok: false, error: out.is_error ? text : `no structured_output: ${text}`, usageLimit, ...withUsage };
  }
  return { ok: true, decision: out.structured_output, ...withUsage };
}

export function createBrain(options: BrainOptions): Brain {
  const schema = JSON.parse(fs.readFileSync(options.schemaFile, "utf8"));
  const model = options.model || "haiku";
  const args = [...(options.commandArgs || []), ...brainArgs({ promptFile: options.promptFile, schema, model, effort: options.effort })];
  const sandbox = options.sandboxDir || path.join(os.tmpdir(), "diluxone-fm-sandbox");
  const timeoutMs = options.timeoutMs || TIMEOUT_MS;

  return (input) =>
    new Promise((resolve) => {
      fs.mkdirSync(sandbox, { recursive: true });
      const started = Date.now();
      const child = spawn(options.command || "claude", args, { cwd: sandbox, env: brainEnv(process.env, options.billing), stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let done = false;
      const finish = (result: Omit<BrainResult, "durationMs"> & Record<string, unknown>) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ ...result, durationMs: Date.now() - started } as BrainResult);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ ok: false, error: `timeout after ${timeoutMs} ms`, usageLimit: false });
      }, timeoutMs);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (err) => finish({ ok: false, error: err.message, usageLimit: false }));
      child.on("close", () => {
        const result = parseOutput(stdout, stderr);
        if (result.usage) result.usage = { ...result.usage, model, engine: "claude-code" };
        finish(result);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(input));
    });
}

// What createConfiguredBrain reads at every call.
export type BrainConfig = { engine: Engine; billing: Billing; model: string; effort: Effort; thinking: Thinking };

export type ConfiguredBrainOptions = {
  promptFile: string;
  schemaFile: string;
  mode: Mode;
  config: () => BrainConfig;
  timeoutMs?: number;
  env?: Record<string, string | undefined>; // where the credentials are checked (default process.env)
  make?: (config: BrainConfig) => Brain; // tests replace the engines
};

// One brain that follows the settings live: an engine, model, billing, effort or thinking change takes effect on
// the next call. Each configuration's brain is built once and kept.
export function createConfiguredBrain(options: ConfiguredBrainOptions): Brain {
  const env = options.env || process.env;
  const brains = new Map<string, Brain>();
  const make =
    options.make ||
    ((c: BrainConfig) =>
      c.engine === "api"
        ? createApiBrain({ promptFile: options.promptFile, schemaFile: options.schemaFile, model: c.model, effort: c.effort, thinking: c.thinking, timeoutMs: options.timeoutMs, apiKey: env.ANTHROPIC_API_KEY })
        : createBrain({ promptFile: options.promptFile, schemaFile: options.schemaFile, model: c.model, billing: c.billing, effort: c.effort, timeoutMs: options.timeoutMs }));

  return async (input) => {
    const c = options.config();
    const refuse = (error: string): BrainResult => ({ ok: false, error, usageLimit: false, durationMs: 0 });
    const usesKey = c.engine === "api" || c.billing === "api";
    if (!usesKey && options.mode === "production") return refuse("the subscription is for development only; production uses an API key (billing: api)");
    if (usesKey && !env.ANTHROPIC_API_KEY) return refuse("ANTHROPIC_API_KEY is not set");
    const key = `${c.engine}|${c.billing}|${c.model}|${c.effort}|${c.engine === "api" ? c.thinking : ""}`;
    if (!brains.has(key)) brains.set(key, make(c));
    return brains.get(key)!(input);
  };
}
