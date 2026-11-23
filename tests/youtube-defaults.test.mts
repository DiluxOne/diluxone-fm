import test from "node:test";
import assert from "node:assert/strict";
import * as youtube from "../controller/youtube.ts";

// The real install sets only the YouTube credentials: the overrides for the fake YouTube are unset, and an option
// left `undefined` must keep Google's real endpoints (issue #337). No network: fetch is replaced by a recorder, and
// no gRPC channel opens (the broadcast list is empty).
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://www.googleapis.com/youtube/v3";
const GRPC_TARGET = "youtube.googleapis.com:443";

function recordFetch(t: { after: (fn: () => void) => void }) {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    const body = url === TOKEN_URL ? { access_token: "token", expires_in: 3600 } : { items: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return urls;
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const credentials = { clientId: "id", clientSecret: "secret", refreshToken: "refresh" };

test("C1: options left undefined keep Google's real token URL, API base and gRPC target", async (t) => {
  const urls = recordFetch(t);
  const logs: string[] = [];
  const chat = new youtube.YouTubeChat({
    ...credentials,
    apiBase: undefined,
    tokenUrl: undefined,
    grpcTarget: undefined,
    log: (line) => logs.push(line),
  });
  t.after(() => chat.stop());
  chat.start(() => {});
  await until(() => chat.status().state === "waiting-broadcast" || chat.status().state === "error");
  assert.equal(urls[0], TOKEN_URL);
  assert.ok(urls[1]?.startsWith(`${API_BASE}/liveBroadcasts`), urls[1]);
  assert.equal(chat.status().state, "waiting-broadcast");
  assert.ok(!logs.some((l) => l.includes("Failed to parse URL")), logs.join("\n"));

  assert.equal(typeof (youtube as Record<string, unknown>).resolveYouTubeOptions, "function", "resolveYouTubeOptions is exported");
  const resolved = (youtube as any).resolveYouTubeOptions({ ...credentials, apiBase: undefined, tokenUrl: undefined, grpcTarget: undefined });
  assert.equal(resolved.grpcTarget, GRPC_TARGET);
  assert.equal(resolved.tokenUrl, TOKEN_URL);
  assert.equal(resolved.apiBase, API_BASE);
  assert.equal(resolved.grpcInsecure, false);
});

function fromEnv(env: Record<string, string | undefined>) {
  const map = (youtube as Record<string, unknown>).youTubeOptionsFromEnv;
  assert.equal(typeof map, "function", "youTubeOptionsFromEnv is exported");
  return (map as (env: Record<string, string | undefined>) => youtube.YouTubeOptions | null)(env);
}

test("C2: production with only the three credentials logs no 'Failed to parse URL'", async (t) => {
  const options = fromEnv({ YT_CLIENT_ID: "id", YT_CLIENT_SECRET: "secret", YT_REFRESH_TOKEN: "refresh", FM_YOUTUBE_API_BASE: "", YT_QUOTA_PER_DAY: "" });
  assert.ok(options);
  const unset = Object.entries(options).filter(([, value]) => value === undefined).map(([key]) => key);
  assert.deepEqual(unset, [], "no undefined-valued key overrides a default");
  assert.equal(options.clientId, "id");
  assert.equal(options.clientSecret, "secret");
  assert.equal(options.refreshToken, "refresh");

  const urls = recordFetch(t);
  const logs: string[] = [];
  const chat = new youtube.YouTubeChat({ ...options, log: (line) => logs.push(line) });
  t.after(() => chat.stop());
  chat.start(() => {});
  await until(() => chat.status().state === "waiting-broadcast" || chat.status().state === "error");
  assert.equal(urls[0], TOKEN_URL);
  assert.ok(urls[1]?.startsWith(`${API_BASE}/liveBroadcasts`), urls[1]);
  assert.ok(!urls.includes("undefined"));
  assert.ok(!logs.some((l) => l.includes("Failed to parse URL")), logs.join("\n"));
  const resolved = youtube.resolveYouTubeOptions(options);
  assert.equal(resolved.grpcTarget, GRPC_TARGET);
  assert.equal(resolved.grpcInsecure, false);
  assert.equal(resolved.quotaPerDay, youtube.QUOTA_PER_DAY);
  assert.equal(resolved.transport, "stream");
});

test("C2: no YouTube options unless all three credentials are set", () => {
  assert.equal(fromEnv({}), null);
  assert.equal(fromEnv({ YT_CLIENT_ID: "id", YT_CLIENT_SECRET: "secret" }), null);
  assert.equal(fromEnv({ YT_CLIENT_ID: "id", YT_REFRESH_TOKEN: "refresh", YT_CLIENT_SECRET: "" }), null);
});

test("C3: the FM_YOUTUBE_* overrides still point the client at the fake YouTube", () => {
  const options = fromEnv({
    YT_CLIENT_ID: "id",
    YT_CLIENT_SECRET: "secret",
    YT_REFRESH_TOKEN: "refresh",
    FM_YOUTUBE_API_BASE: "http://127.0.0.1:4100/youtube/v3",
    FM_YOUTUBE_TOKEN_URL: "http://127.0.0.1:4100/token",
    FM_YOUTUBE_GRPC_TARGET: "127.0.0.1:4101",
    FM_YOUTUBE_GRPC_INSECURE: "1",
    FM_YOUTUBE_TRANSPORT: "list",
    YT_QUOTA_PER_DAY: "50000",
  });
  assert.ok(options);
  const resolved = youtube.resolveYouTubeOptions(options);
  assert.equal(resolved.apiBase, "http://127.0.0.1:4100/youtube/v3");
  assert.equal(resolved.tokenUrl, "http://127.0.0.1:4100/token");
  assert.equal(resolved.grpcTarget, "127.0.0.1:4101");
  assert.equal(resolved.grpcInsecure, true);
  assert.equal(resolved.transport, "list");
  assert.equal(resolved.quotaPerDay, 50_000);
});

test("C3: plaintext gRPC only for exactly FM_YOUTUBE_GRPC_INSECURE=1", () => {
  for (const value of ["true", "yes", "0", ""]) {
    const options = fromEnv({ YT_CLIENT_ID: "id", YT_CLIENT_SECRET: "secret", YT_REFRESH_TOKEN: "refresh", FM_YOUTUBE_GRPC_INSECURE: value });
    assert.equal(youtube.resolveYouTubeOptions(options!).grpcInsecure, false, value);
  }
});
