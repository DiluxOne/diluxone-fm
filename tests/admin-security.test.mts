import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { createAccessVerifier } from "../controller/access.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { Storage } from "../controller/storage.ts";
import { UsageLog } from "../controller/usage.ts";

const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.parse("2026-10-24T21:00:00-03:00");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-key-1";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };

const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
function sign(claims: Record<string, unknown>, header: Record<string, unknown> = {}, key = privateKey) {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT", ...header });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "pablo@example.com", sub: "user-1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600, ...claims });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), key).toString("base64url");
  return `${h}.${p}.${sig}`;
}

function certsFetch() {
  let calls = 0;
  const fetch = async (url: string | URL | Request) => {
    calls++;
    assert.equal(String(url), `https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  };
  return { fetch, calls: () => calls };
}

test("Access JWT: valid, wrong audience, wrong issuer, expired, not yet valid, missing, tampered, wrong algorithm", async () => {
  const certs = certsFetch();
  const v = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: certs.fetch, now: () => NOW });
  assert.deepEqual(await v.verify(sign({})), { ok: true, email: "pablo@example.com", sub: "user-1" });
  const fails = async (token: string | undefined, reason: RegExp) => {
    const r = await v.verify(token);
    assert.equal(r.ok, false, String(token).slice(0, 30));
    assert.match((r as any).reason, reason);
  };
  await fails(sign({ aud: ["someone-else"] }), /aud/);
  await fails(sign({ iss: "https://evil.cloudflareaccess.com" }), /iss/);
  await fails(sign({ exp: NOW / 1000 - 120 }), /exp/);
  await fails(sign({ nbf: NOW / 1000 + 600 }), /nbf/);
  await fails(undefined, /missing/);
  await fails("not.a.jwt", /malformed|signature/);
  const good = sign({});
  await fails(`${good.slice(0, -4)}AAAA`, /signature/);
  const { privateKey: other } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  await fails(sign({}, {}, other), /signature/);
  await fails(sign({}, { alg: "none" }), /alg/);
  await fails(sign({}, { alg: "HS256" }), /alg/);
  await fails(sign({ email: undefined, common_name: undefined }), /identity/);
  // The keys are fetched once and cached; an unknown key id refreshes them, at most once a minute.
  assert.equal(certs.calls(), 1);
  await fails(sign({}, { kid: "rotated" }), /key/);
  await fails(sign({}, { kid: "rotated" }), /key/);
  assert.equal(certs.calls(), 2);
});

test("a service token's common_name is the identity when there is no email", async () => {
  const v = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: certsFetch().fetch, now: () => NOW });
  assert.deepEqual(await v.verify(sign({ email: undefined, common_name: "backup-bot.access" })), { ok: true, email: "backup-bot.access", sub: "user-1" });
});

// A production control server with the guard, a real controller and in-memory storage.
async function production(o: { allowLocal?: boolean; rate?: number } = {}) {
  const wsPort = 0; // ephemeral ports: nothing to clash with other test files or the previous server
  const storage = Storage.open(":memory:");
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, mode: "production", storage });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: certsFetch().fetch, now: () => NOW });
  const guard = createAdminGuard({
    mode: "production", verifier, storage, allowLocal: o.allowLocal ?? false, publicOrigin: "https://fm.example.com",
    rateLimit: { perMinute: o.rate ?? 600, changesPerMinute: o.rate ?? 60 }, now: () => NOW,
  });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: text }));
      });
      req.end(body);
    });
  const jwt = { "cf-access-jwt-assertion": sign({}), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc" };
  return {
    storage, request, jwt,
    close() {
      control.close();
      controller.close();
    },
  };
}

test("production: no Access token, no entry; a valid one gets in and its email signs every change", async () => {
  const p = await production();
  try {
    const denied = await p.request("GET", "/api/config", { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" });
    assert.equal(denied.status, 403);
    assert.equal(p.storage.security.page({}, NOW).items[0].type, "auth_failure");

    const ok = await p.request("GET", "/api/config", p.jwt);
    assert.equal(ok.status, 200);

    const json = { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com" };
    const changed = await p.request("POST", "/api/settings", json, JSON.stringify({ rounds: { roundSeconds: 120 }, moderation: { blockedAuthors: ["@troll"] } }));
    assert.equal(changed.status, 200);
    const audit = p.storage.auditPage({}, NOW).items;
    const settings = audit.find((a) => a.action === "settings.update")!;
    assert.equal(settings.actor, "pablo@example.com");
    assert.equal(settings.ip, "203.0.113.5");
    assert.deepEqual(settings.details.changed, { rounds: { roundSeconds: 120 }, moderation: { blockedAuthors: ["@troll"] } });
    assert.ok(audit.some((a) => a.action === "login" && a.actor === "pablo@example.com"));
    const types = p.storage.security.page({}, NOW).items.map((e) => e.type);
    for (const t of ["admin_login", "admin_settings", "admin_block_added"]) assert.ok(types.includes(t), t);

    await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockedAuthors: [] } }));
    assert.ok(p.storage.security.page({ type: "admin_block_removed" }, NOW).total === 1);

    await p.request("POST", "/api/round-now", json, "{}");
    assert.ok(p.storage.auditPage({ action: "round.now" }, NOW).total === 1);
  } finally {
    p.close();
  }
});

test("CSRF: a state change from another origin, or not as JSON, is refused", async () => {
  const p = await production();
  try {
    const body = JSON.stringify({ rounds: { roundSeconds: 90 } });
    const evil = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/json", origin: "https://evil.example" }, body);
    assert.equal(evil.status, 403);
    const crossSite = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/json", "sec-fetch-site": "cross-site" }, body);
    assert.equal(crossSite.status, 403);
    const form = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/x-www-form-urlencoded", origin: "https://fm.example.com" }, "a=1");
    assert.equal(form.status, 415);
    assert.equal(p.storage.auditPage({ action: "settings.update" }, NOW).total, 0);
    assert.ok(p.storage.security.page({ type: "csrf_blocked" }, NOW).total >= 2);
  } finally {
    p.close();
  }
});

test("security headers on every answer, size limits and a rate limit", async () => {
  const p = await production({ rate: 5 });
  try {
    const r = await p.request("GET", "/api/config", p.jwt);
    assert.match(String(r.headers["content-security-policy"]), /default-src 'self'/);
    assert.match(String(r.headers["content-security-policy"]), /script-src 'self'(;|$)/);
    assert.match(String(r.headers["content-security-policy"]), /frame-ancestors 'self'/);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["referrer-policy"], "same-origin");
    assert.equal(r.headers["x-frame-options"], "SAMEORIGIN");
    assert.match(String(r.headers["strict-transport-security"]), /max-age=/);
    const denied = await p.request("GET", "/api/config");
    assert.equal(denied.headers["x-content-type-options"], "nosniff"); // even a refusal carries them

    const big = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com", "content-length": String(200_000) }, "x".repeat(200_000));
    assert.equal(big.status, 413);

    let limited = 0;
    for (let i = 0; i < 10; i++) if ((await p.request("GET", "/api/usage", p.jwt)).status === 429) limited++;
    assert.ok(limited >= 4, String(limited));
  } finally {
    p.close();
  }
});

test("emergency local access: only with FM_ALLOW_LOCAL, only straight from loopback, always audited", async () => {
  const closed = await production({ allowLocal: false });
  try {
    assert.equal((await closed.request("GET", "/api/config")).status, 403);
  } finally {
    closed.close();
  }
  const open = await production({ allowLocal: true });
  try {
    assert.equal((await open.request("GET", "/api/config")).status, 200);
    // Through the tunnel (Cloudflare headers present) the local door does not apply.
    assert.equal((await open.request("GET", "/api/config", { "cf-ray": "abc", "cf-connecting-ip": "203.0.113.9" })).status, 403);
    const audit = open.storage.auditPage({ action: "local_access" }, NOW).items;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, "local");
    assert.equal(open.storage.security.page({ type: "local_access" }, NOW).total, 1);
  } finally {
    open.close();
  }
});

test("production: the Sala de escucha's routes and player files go through the guard; a rating needs CSRF and is audited (C5)", async () => {
  const { createRequire } = await import("node:module");
  const sheets = createRequire(import.meta.url)("../scene/sheet.js");
  const p = await production();
  try {
    const id = p.storage.recordTrack({ at: NOW, number: 2, sheet: sheets.generate({ genre: "cumbia", vibe: "upbeat", bpm: 94, minutes: 4, seed: 1 }), bpm: 94, source: "procedural" });
    const stranger = { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" };
    const forged = { ...stranger, "cf-access-jwt-assertion": sign({ aud: ["someone-else"] }) };
    const reads = ["/api/tracks", `/api/tracks/${id}/sheet`, "/scene/music.js", "/scene/Tone.js", "/samples/samples.js"];
    for (const path of reads) {
      assert.equal((await p.request("GET", path, stranger)).status, 403, `${path} without a token`);
      assert.equal((await p.request("GET", path, forged)).status, 403, `${path} with a forged token`);
      const ok = await p.request("GET", path, p.jwt);
      assert.equal(ok.status, 200, path);
      assert.match(String(ok.headers["content-security-policy"]), /default-src 'self'/, `${path} carries the security headers`);
    }
    assert.equal(JSON.parse((await p.request("GET", "/api/tracks", p.jwt)).body).items[0].id, id);

    const rate = (headers: Record<string, string>, rating: unknown = 5) => p.request("POST", "/api/tracks/rate", headers, JSON.stringify({ id, rating }));
    const json = { ...p.jwt, "content-type": "application/json" };
    assert.equal((await rate({ ...stranger, "content-type": "application/json", origin: "https://fm.example.com" })).status, 403, "no token");
    assert.equal((await rate({ ...json, origin: "https://evil.example" })).status, 403, "another origin");
    assert.equal((await rate({ ...json, "sec-fetch-site": "cross-site" })).status, 403, "cross-site");
    assert.equal((await rate({ ...p.jwt, "content-type": "application/x-www-form-urlencoded", origin: "https://fm.example.com" })).status, 415, "not JSON");
    assert.equal(p.storage.track(id)!.rating, null, "nothing refused got through");
    assert.equal(p.storage.auditPage({ action: "track.rate" }, NOW).total, 0);

    assert.equal((await rate({ ...json, origin: "https://fm.example.com" }, 4)).status, 200);
    const [audit] = p.storage.auditPage({ action: "track.rate" }, NOW).items;
    assert.equal(audit.actor, "pablo@example.com");
    assert.equal(audit.ip, "203.0.113.5");
    assert.deepEqual(audit.details, { id, old: null, rating: 4 });
    assert.equal(p.storage.track(id)!.rating, 4);
    assert.ok(p.storage.security.page({ type: "csrf_blocked" }, NOW).total >= 2);
  } finally {
    p.close();
  }
});
