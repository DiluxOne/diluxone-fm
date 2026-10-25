// The brain: headless Claude Code with Dilo's subscription (docs/SPEC.md 5). No tools, no MCP, no session,
// a clean environment without API keys, an empty working directory, and only the schema's object back.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Usage = { input_tokens: number; output_tokens: number; cost_usd: number };

export type BrainResult =
  | { ok: true; decision: unknown; durationMs: number; usage?: Usage }
  | { ok: false; error: string; usageLimit: boolean; durationMs: number };

export type Brain = (input: unknown) => Promise<BrainResult>;

export type BrainOptions = {
  promptFile: string;
  schemaFile: string;
  model?: string;
  timeoutMs?: number;
  sandboxDir?: string;
  command?: string;
  commandArgs?: string[]; // only for tests: arguments placed before claude's own
};

const TIMEOUT_MS = 60_000;
const USAGE_LIMIT = /usage limit|rate limit|hit your limit|limit reached|too many requests/i;

// The CLI's schema validator does not resolve the draft 2020-12 meta-schema URI, so "$schema" is left out.
export function brainArgs(options: { promptFile: string; schema: Record<string, unknown>; model: string }): string[] {
  const { $schema, ...schema } = options.schema;
  return [
    "-p",
    "--model", options.model,
    "--tools", "",
    "--strict-mcp-config",
    "--system-prompt-file", options.promptFile,
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
    "--max-turns", "3",
    "--no-session-persistence",
  ];
}

// Built from scratch: ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN would take precedence over the
// subscription and switch to paid API usage, and nothing else from the service should leak in.
export function brainEnv(source: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ["PATH", "HOME", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  return env;
}

// Tokens (input counts the cached ones too) and the cost the CLI reports for the call.
function usageOf(out: Record<string, unknown>): Usage | undefined {
  const u = out.usage as Record<string, number> | undefined;
  if (!u || typeof u !== "object") return undefined;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    input_tokens: n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens),
    output_tokens: n(u.output_tokens),
    cost_usd: n(out.total_cost_usd),
  };
}

export function parseOutput(stdout: string, stderr: string): { ok: true; decision: unknown; usage?: Usage } | { ok: false; error: string; usageLimit: boolean } {
  let out: Record<string, unknown>;
  try {
    out = JSON.parse(stdout);
  } catch {
    const text = (stderr || stdout).trim().slice(0, 300) || "no output";
    return { ok: false, error: text, usageLimit: USAGE_LIMIT.test(text) };
  }
  if (out.is_error || out.structured_output === undefined) {
    const text = String(out.result ?? out.subtype ?? "no structured_output").slice(0, 300);
    const usageLimit = out.api_error_status === 429 || USAGE_LIMIT.test(text) || USAGE_LIMIT.test(stderr);
    return { ok: false, error: out.is_error ? text : `no structured_output: ${text}`, usageLimit };
  }
  const usage = usageOf(out);
  return usage ? { ok: true, decision: out.structured_output, usage } : { ok: true, decision: out.structured_output };
}

export function createBrain(options: BrainOptions): Brain {
  const schema = JSON.parse(fs.readFileSync(options.schemaFile, "utf8"));
  const args = [...(options.commandArgs || []), ...brainArgs({ promptFile: options.promptFile, schema, model: options.model || "haiku" })];
  const sandbox = options.sandboxDir || path.join(os.tmpdir(), "diluxone-fm-sandbox");
  const timeoutMs = options.timeoutMs || TIMEOUT_MS;

  return (input) =>
    new Promise((resolve) => {
      fs.mkdirSync(sandbox, { recursive: true });
      const started = Date.now();
      const child = spawn(options.command || "claude", args, { cwd: sandbox, env: brainEnv(process.env), stdio: ["pipe", "pipe", "pipe"] });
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
      child.on("close", () => finish(parseOutput(stdout, stderr)));
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(input));
    });
}
