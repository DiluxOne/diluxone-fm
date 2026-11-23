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
