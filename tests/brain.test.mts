import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { brainArgs, brainEnv, parseOutput, createBrain } from "../controller/brain.ts";

const root = path.join(import.meta.dirname, "..");
const fake = path.join(import.meta.dirname, "fixtures", "fake-claude.js");

test("runs claude -p without tools, MCP or session, with the round prompt and schema", () => {
  const args = brainArgs({ promptFile: "/opt/p.md", schema: { $schema: "x", type: "object" }, model: "haiku" });
  assert.deepEqual(args, [
    "-p",
    "--model", "haiku",
    "--tools", "",
    "--strict-mcp-config",
    "--system-prompt-file", "/opt/p.md",
    "--output-format", "json",
    "--json-schema", '{"type":"object"}',
    "--max-turns", "3",
    "--no-session-persistence",
  ]);
});

test("the environment is built from scratch and never carries an API key", () => {
  const env = brainEnv({
    PATH: "/usr/bin",
    HOME: "/home/x",
    ANTHROPIC_API_KEY: "sk-ant-nope",
    ANTHROPIC_AUTH_TOKEN: "nope",
    CLAUDE_CODE_OAUTH_TOKEN: "tok",
    CLAUDE_CONFIG_DIR: "/var/lib/diluxone/claude-config",
    YT_STREAM_KEY: "secret",
  });
  assert.deepEqual(env, {
    PATH: "/usr/bin",
    HOME: "/home/x",
    CLAUDE_CODE_OAUTH_TOKEN: "tok",
    CLAUDE_CONFIG_DIR: "/var/lib/diluxone/claude-config",
  });
  assert.deepEqual(brainEnv({ PATH: "/usr/bin", HOME: "/home/x" }), { PATH: "/usr/bin", HOME: "/home/x" });
});

test("reads the decision from structured_output", () => {
  const r = parseOutput(JSON.stringify({ is_error: false, structured_output: { round: 1 } }), "");
  assert.deepEqual(r, { ok: true, decision: { round: 1 } });
  const missing = parseOutput(JSON.stringify({ is_error: false, result: "hola" }), "");
  assert.equal(missing.ok, false);
  assert.equal(parseOutput("not json", "boom").ok, false);
});

test("recognizes a usage limit", () => {
  for (const out of [
    { is_error: true, api_error_status: 429, result: "rate limited" },
    { is_error: true, result: "Claude AI usage limit reached|1761350400" },
    { is_error: true, result: "You've hit your limit · resets 5pm" },
  ]) {
    const r = parseOutput(JSON.stringify(out), "");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.usageLimit, true, JSON.stringify(out));
  }
  const other = parseOutput(JSON.stringify({ is_error: true, result: "overloaded" }), "");
  assert.ok(!other.ok && !other.usageLimit);
});

test("spawns the command, feeds the input on stdin and times out", async () => {
  const opts = { promptFile: path.join(root, "prompts/round.md"), schemaFile: path.join(root, "schema/round.schema.json"), command: process.execPath };
  const echo = createBrain({ ...opts, commandArgs: [fake, "echo"] });
  const r = await echo({ round: 7 });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.decision, { echoed: { round: 7 }, apiKey: null, tools: "" });

  const slow = createBrain({ ...opts, commandArgs: [fake, "slow"], timeoutMs: 300 });
  const t = await slow({ round: 8 });
  assert.equal(t.ok, false);
  if (!t.ok) assert.match(t.error, /timeout/);
});

test("#562 C3: the round prompt invites, never lists the options to someone who only greeted, and has no order", async () => {
  const fs = await import("node:fs");
  const prompt = fs.readFileSync(path.join(root, "prompts/round.md"), "utf8");
  assert.doesNotMatch(prompt, /Para la próxima: escribí/);
  assert.match(prompt, /never list the options to someone who only greeted/i);
  assert.match(prompt, /answer the person first, then invite/i);
  assert.match(prompt, /never (as )?an order/i);
  assert.match(prompt, /their vote counts/i);
});
