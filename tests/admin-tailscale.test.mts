// The admin guard's second identity source: Tailscale on the home target (#325). `tailscale serve` in HTTPS mode on
// the same machine forwards a tailnet request to 127.0.0.1 with Tailscale-User-Login; the guard trusts that header
// only from a loopback peer with no sign of Cloudflare, and only for a login in FM_TS_ALLOWED_LOGINS.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { createAccessVerifier } from "../controller/access.ts";
import { adminIdentityFromEnv, createAdminGuard, type AdminGuardOptions } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { UsageLog } from "../controller/usage.ts";
import { openTestStorage } from "./helpers/pg.mts";

const NOW = Date.parse("2026-11-23T21:00:00-03:00");
const ORIGIN = "https://home.tail1234.ts.net:8443";
const TAILSCALE = { kind: "tailscale" as const, allowedLogins: ["dilo@example.com", "pablo@github"] };

// The guard's security events and its login audit are written fire-and-forget: wait (2 s at most) until a read
// satisfies the check, then assert on it as before.
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 2000;
  let v = await read();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
    v = await read();
  }
  return v;
}
const settle = () => new Promise((r) => setImmediate(r));

// A production control server on 127.0.0.1 with a guard in the given identity mode, a real controller and
// in-memory storage.
async function production(guardOptions: Partial<AdminGuardOptions> = {}) {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  // The start's prune runs on the real clock: let it finish before the guard records at the test's NOW.
  await controller.flushRecords();
  const guard = createAdminGuard({ mode: "production", storage, publicOrigin: ORIGIN, now: () => NOW, identity: TAILSCALE, ...guardOptions });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(body);
    });
  return {
    storage,
    request,
    async close() {
      control.close();
      controller.close();
      await controller.flushRecords();
      await storage.close();
    },
  };
}

test("C1: Tailscale mode: an allowed login from loopback gets in, and its changes are audited with that login", async () => {
  const p = await production();
  try {
    const ok = await p.request("GET", "/api/config", { "tailscale-user-login": "dilo@example.com" });
    assert.equal(ok.status, 200);
    // The allow-list compares case-insensitively.
    assert.equal((await p.request("GET", "/api/config", { "tailscale-user-login": "Pablo@GitHub" })).status, 200);

    const json = { "tailscale-user-login": "dilo@example.com", "content-type": "application/json", origin: ORIGIN };
    const changed = await p.request("POST", "/api/settings", json, JSON.stringify({ blocks: { blockMinutes: 45 } }));
    assert.equal(changed.status, 200);
    assert.equal(JSON.parse(changed.body).settings.blocks.blockMinutes, 45);

    const audit = (await until(() => p.storage.auditPage({}, NOW), (pg) => pg.items.some((a) => a.action === "settings.update"))).items;
    const settings = audit.find((a) => a.action === "settings.update")!;
    assert.equal(settings.actor, "dilo@example.com");
    assert.equal(settings.ip, "127.0.0.1");
    // The first request of the day is the login, audited once, with its security event.
    assert.equal(audit.filter((a) => a.action === "login" && a.actor === "dilo@example.com").length, 1);
    assert.equal((await until(() => p.storage.security.page({ type: "admin_login" }, NOW), (pg) => pg.total >= 2)).total, 2);

    // CSRF still holds: a change from another origin is refused even with a good login.
    const evil = await p.request("POST", "/api/settings", { ...json, origin: "https://evil.example" }, "{}");
    assert.equal(evil.status, 403);
  } finally {
    await p.close();
  }
});

// A request straight to guard.check, from any peer: the real server listens on 127.0.0.1 only.
function fakeRequest(remoteAddress: string, headers: Record<string, string>, method = "GET") {
  const req = { method, url: "/api/config", headers: { ...headers }, socket: { remoteAddress, localPort: 8083 } } as unknown as http.IncomingMessage;
  const answer = { status: 0 };
  const res = {
    setHeader() {},
    writeHead(status: number) {
      answer.status = status;
      return { end() {} };
    },
  } as unknown as http.ServerResponse;
  return { req, res, answer };
}

test("C2: Tailscale mode: no login, a login not allowed, or the header through Cloudflare is refused and recorded", async () => {
  const p = await production();
  try {
    const refused: [string, Record<string, string>][] = [
      ["no header", {}],
      ["empty header", { "tailscale-user-login": " " }],
      ["not allowed", { "tailscale-user-login": "intruder@example.com" }],
      ["through cloudflare", { "tailscale-user-login": "dilo@example.com", "cf-ray": "abc", "cf-connecting-ip": "203.0.113.5" }],
      ["an Access JWT", { "cf-access-jwt-assertion": "a.b.c" }],
    ];
    for (const [what, headers] of refused) {
      const r = await p.request("GET", "/api/config", headers);
      assert.equal(r.status, 403, what);
      assert.doesNotMatch(r.body, /settings/, what);
    }
    // One failure is logged per ip a minute (FAILURE_LOG_MS): a tick lets every event started land, then the read.
    await settle();
    const failures = (await until(() => p.storage.security.page({ type: "auth_failure" }, NOW), (pg) => pg.total >= 1)).items;
    assert.ok(failures.length >= 1);
    assert.equal(failures[0].details.path, "/api/config");
    // The event keeps ip, reason and path, never the attempted login.
    assert.ok(!JSON.stringify(failures).includes("intruder"));
    await settle();
    assert.ok(!(await p.storage.auditPage({}, NOW)).items.some((a) => a.action === "login"));
  } finally {
    await p.close();
  }
});

test("C2: Tailscale mode: the header from a non-loopback peer is removed before anything reads it, and refused", async () => {
  const storage = await openTestStorage();
  const guard = createAdminGuard({ mode: "production", storage, now: () => NOW, identity: TAILSCALE });
  for (const peer of ["192.168.1.20", "100.101.102.103", "::ffff:10.0.0.4"]) {
    const { req, res, answer } = fakeRequest(peer, { "tailscale-user-login": "dilo@example.com" });
    assert.equal(await guard.check(req, res), null, peer);
    assert.equal(answer.status, 403, peer);
    assert.equal(req.headers["tailscale-user-login"], undefined, peer);
  }
  const events = (await until(() => storage.security.page({ type: "auth_failure" }, NOW), (pg) => pg.total >= 3)).items;
  assert.equal(events.length, 3);
  for (const e of events) assert.match(e.details.reason, /non-loopback/);
  // Through a local cloudflared (loopback too) the header goes as well.
  const relayed = fakeRequest("127.0.0.1", { "tailscale-user-login": "dilo@example.com", "cf-ray": "abc" });
  assert.equal(await guard.check(relayed.req, relayed.res), null);
  assert.equal(relayed.req.headers["tailscale-user-login"], undefined);
  // The same login from loopback gets in.
  const ok = fakeRequest("::1", { "tailscale-user-login": "dilo@example.com" });
  assert.deepEqual(await guard.check(ok.req, ok.res), { actor: "dilo@example.com", ip: "::1", local: false });
  await settle();
  await storage.close();
});

test("C2: Tailscale mode: the emergency door still opens on loopback without the header, never through Cloudflare", async () => {
  const storage = await openTestStorage();
  const guard = createAdminGuard({ mode: "production", storage, now: () => NOW, identity: TAILSCALE, localUntil: NOW + 3_600_000 });
  const door = fakeRequest("127.0.0.1", {});
  assert.deepEqual(await guard.check(door.req, door.res), { actor: "local", ip: "127.0.0.1", local: true });
  const viaCf = fakeRequest("127.0.0.1", { "cf-access-jwt-assertion": "a.b.c" });
  assert.equal(await guard.check(viaCf.req, viaCf.res), null);
  assert.equal(viaCf.answer.status, 403);
  const remote = fakeRequest("192.168.1.20", {});
  assert.equal(await guard.check(remote.req, remote.res), null);
  await settle();
  await storage.close();
});

test("C3: a bad identity configuration refuses the start, and production without a guard still does", async () => {
  assert.deepEqual(adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: " Dilo@Example.com , pablo@github,,dilo@example.com " }), {
    kind: "tailscale",
    allowedLogins: ["dilo@example.com", "pablo@github"],
  });
  assert.throws(() => adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "tailscale" }), /FM_TS_ALLOWED_LOGINS/);
  assert.throws(() => adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: " , " }), /FM_TS_ALLOWED_LOGINS/);
  const logins = { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "dilo@example.com" };
  assert.throws(() => adminIdentityFromEnv({ ...logins, FM_CF_ACCESS_TEAM_DOMAIN: "diluxone.cloudflareaccess.com" }), /one identity source/);
  assert.throws(() => adminIdentityFromEnv({ ...logins, FM_CF_ACCESS_AUD: "a1b2" }), /one identity source/);
  assert.throws(() => adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "tailnet" }), /cloudflare or tailscale/);

  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  try {
    assert.throws(() => startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage }), /admin guard/);
  } finally {
    controller.close();
    await controller.flushRecords();
    await storage.close();
  }
});

test("C3: npm run control exits before it listens when the identity source is misconfigured", () => {
  const control = spawnSync(process.execPath, [path.join(import.meta.dirname, "../controller/control.ts")], {
    env: { PATH: process.env.PATH, FM_MODE: "production", FM_ADMIN_IDENTITY: "tailscale", FM_DATA_DIR: "/nonexistent-diluxone" },
    encoding: "utf8",
    timeout: 15000,
  });
  assert.notEqual(control.status, 0);
  assert.match(control.stderr, /FM_TS_ALLOWED_LOGINS/);
  assert.doesNotMatch(control.stdout, /control center \(production\) on/);
});

test("C4: Cloudflare stays the default, ignores Tailscale-User-Login, and a valid Access JWT still names who changes", async () => {
  assert.deepEqual(adminIdentityFromEnv({}), { kind: "cloudflare" });
  assert.deepEqual(adminIdentityFromEnv({ FM_CF_ACCESS_TEAM_DOMAIN: "t", FM_CF_ACCESS_AUD: "a" }), { kind: "cloudflare" });
  assert.deepEqual(adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "cloudflare" }), { kind: "cloudflare" });

  const TEAM = "diluxone.cloudflareaccess.com";
  const AUD = "a1b2c3d4e5f6";
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256", use: "sig" };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const h = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
  const claims = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "pablo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  const jwt = `${h}.${claims}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${claims}`), privateKey).toString("base64url")}`;
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: async () => new Response(JSON.stringify({ keys: [jwk] })), now: () => NOW });

  for (const identity of [undefined, { kind: "cloudflare" as const }]) {
    const storage = await openTestStorage();
    const guard = createAdminGuard({ mode: "production", storage, verifier, now: () => NOW, identity });
    const only = fakeRequest("127.0.0.1", { "tailscale-user-login": "dilo@example.com" });
    assert.equal(await guard.check(only.req, only.res), null);
    assert.equal(only.answer.status, 403);
    assert.match((await until(() => storage.security.page({ type: "auth_failure" }, NOW), (pg) => pg.total >= 1)).items[0].details.reason, /missing Access token/);

    const access = fakeRequest("127.0.0.1", { "cf-access-jwt-assertion": jwt, "cf-connecting-ip": "203.0.113.5", "cf-ray": "x", "tailscale-user-login": "dilo@example.com" });
    assert.deepEqual(await guard.check(access.req, access.res), { actor: "pablo@example.com", ip: "203.0.113.5", local: false });
    const logins = await until(() => storage.auditPage({}, NOW), (pg) => pg.items.some((a) => a.action === "login"));
    assert.ok(logins.items.some((a) => a.action === "login" && a.actor === "pablo@example.com"));
    await settle();
    await storage.close();
  }
});
