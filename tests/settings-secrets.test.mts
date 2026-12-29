// C5 (#597): no stream key, API key or token in any settings answer, write, audit entry, record or log line. Known fake
// values are set for every secret, then everything a settings read, write and restart produces is scanned for them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { streamKeyCheck, watchTransmission } from "../controller/stream-config.ts";
import { streamConfigFile } from "../controller/paths.ts";
import { SettingsRepo } from "../controller/store/settings-repo.ts";
import { adminServer, ADMIN_NOW } from "./helpers/admin-server.mts";

const SECRETS: Record<string, string> = {
  YT_STREAM_KEY: "fake-live-stream-key-7f3a",
  YT_TEST_STREAM_KEY: "fake-test-stream-key-91bc",
  ANTHROPIC_API_KEY: "sk-ant-fake-api-key-0000",
  CLAUDE_CODE_OAUTH_TOKEN: "fake-oauth-token-claude-1111",
  YT_CLIENT_ID: "fake-yt-client-id-2222",
  YT_CLIENT_SECRET: "fake-yt-client-secret-3333",
  YT_REFRESH_TOKEN: "fake-yt-refresh-token-4444",
  FM_STORAGE_CONNECTION_STRING: "DefaultEndpointsProtocol=https;AccountKey=fakestoragekey5555",
  FM_PUBLIC_FEED_TOKEN: "fake-public-feed-token-6666",
};

test("C5: settings answers, writes, audit rows, records and log lines never hold a secret", { timeout: 60_000 }, async (t) => {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-secrets-"));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true }));
  // The station's own run folder (#599), mar-de-ajo's: its stream.json and its trigger files.
  const stationRun = path.join(runDir, "mar-de-ajo");
  fs.mkdirSync(stationRun);
  const saved = { ...process.env };
  Object.assign(process.env, SECRETS);
  t.after(() => {
    for (const k of Object.keys(SECRETS)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  // Every line the radio writes: its logs, console and stdout.
  const out: string[] = [];
  const capture = (...a: unknown[]) => void out.push(a.map(String).join(" "));
  const writes = { log: console.log, error: console.error, warn: console.warn, stdout: process.stdout.write.bind(process.stdout) };
  console.log = capture;
  console.error = capture;
  console.warn = capture;
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => (out.push(String(chunk)), writes.stdout(chunk as string, ...(rest as []))) ) as typeof process.stdout.write;
  t.after(() => {
    console.log = writes.log;
    console.error = writes.error;
    console.warn = writes.warn;
    process.stdout.write = writes.stdout;
  });

  const env = { ...process.env, FM_RUN_DIR: runDir };
  const a = await adminServer({ log: capture, check: streamKeyCheck(env), extraState: () => ({ streamKeys: { live: Boolean(env.YT_STREAM_KEY), test: Boolean(env.YT_TEST_STREAM_KEY) } }) });
  const stop = watchTransmission(a.settings, env, { log: capture });
  const answers: string[] = [];
  try {
    const config = await a.request("GET", "/api/config");
    answers.push(config.body);
    assert.deepEqual(config.json.streamKeys, { live: true, test: true }, "the keys show as present, as booleans");
    let rev = config.json.rev;
    for (const patch of [
      { youtube: { channelId: "UCabcdefghijklmnopqrstuv", privacy: "unlisted", quotaPerDay: 20_000, recoverAfterMin: 8 } },
      { transmission: { videoKbps: 4000, streamKey: "test" } },
      { transmission: { resolution: "1080p30", confirm1080: true } },
      { watchdog: { rebuildGraceSec: 60 } },
      { transmission: { videoKbps: 99_999 } }, // refused: its reason is an answer too
    ]) {
      const r = await a.post({ ...patch, rev });
      answers.push(r.body);
      if (r.status === 200) rev = r.json.rev;
    }
    answers.push((await a.post({ rounds: { repliesPerDay: 1 }, rev: 0 })).body); // stale
    answers.push((await a.request("GET", "/api/config")).body);
    await a.settings.flush();
    const audit = await a.storage.auditPage({}, ADMIN_NOW + 60_000);
    assert.ok(audit.items.length >= 4, "the saves were audited");
    const security = await a.storage.security.page({}, ADMIN_NOW + 60_000);
    assert.ok(security.items.length >= 1, "the saves left their security entries");
    const row = await new SettingsRepo(a.storage.db, a.storage.station).read();
    // The restart: the file stream.sh reads, and the command line it builds (with the real keys in its environment).
    const file = fs.readFileSync(streamConfigFile(env), "utf8");
    const printed = spawnSync("bash", [fileURLToPath(new URL("../infra/stream.sh", import.meta.url)), "--print-command"], { env: { PATH: process.env.PATH!, FM_RUN_DIR: runDir, ...SECRETS }, encoding: "utf8" });
    assert.match(printed.stdout, /<stream key>/);
    const triggers = fs.readdirSync(stationRun).filter((f) => f.endsWith("-restart")).map((f) => fs.readFileSync(path.join(stationRun, f), "utf8"));
    assert.ok(triggers.length >= 1, "a restart was asked");

    const haystacks: [string, string][] = [
      ...answers.map((x, i) => [`answer ${i}`, x] as [string, string]),
      ["audit", JSON.stringify(audit)],
      ["security", JSON.stringify(security)],
      ["station_settings", JSON.stringify(row)],
      ["stream.json", file],
      ["--print-command", printed.stdout + printed.stderr],
      ["triggers", triggers.join("\n")],
      ["logs", out.join("\n")],
    ];
    for (const [where, text] of haystacks) {
      for (const [name, value] of Object.entries(SECRETS)) assert.ok(!text.includes(value), `${name} is not in ${where}`);
    }
  } finally {
    stop();
    await a.close();
  }
});
