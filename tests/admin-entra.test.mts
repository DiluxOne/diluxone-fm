// The admin guard's third identity source: Entra ID behind Azure App Service Authentication (#595). Easy Auth puts
// the signed-in user's ID token in X-MS-TOKEN-AAD-ID-TOKEN; the guard verifies it on every request (signature
// against the tenant's keys, issuer, audience, validity) and lets in only an oid or email in FM_ENTRA_ALLOWED.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { createAccessVerifier } from "../controller/access.ts";
import { adminIdentityFromEnv, createAdminGuard, requireAdminIdentity, type AdminGuardOptions, type AdminIdentitySource } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import type { Storage } from "../controller/storage.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { UsageLog } from "../controller/usage.ts";
import { withRev } from "./helpers/settings-rev.mts";

const NOW = Date.parse("2026-12-22T10:00:00-03:00");
const ORIGIN = "https://dilofm-admin.azurewebsites.net";
const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const DILO_OID = "0f0f0f0f-1111-2222-3333-444444444444";
const PABLO_OID = "9a9a9a9a-1111-2222-3333-444444444444";
const ENTRA: AdminIdentitySource = { kind: "entra", tenantId: TENANT, clientId: CLIENT, allowed: ["dilo@example.com", PABLO_OID] };
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

// A token as Easy Auth would forward it, signed by the tenant's key unless another is given.
function token(claims: Record<string, unknown> = {}, o: { key?: crypto.KeyObject; kid?: string } = {}) {
  const h = b64({ alg: "RS256", kid: o.kid || "k1", typ: "JWT" });
  const t = NOW / 1000;
  const c = b64({ aud: CLIENT, iss: ISSUER, oid: DILO_OID, email: "Dilo@Example.com", iat: t - 10, nbf: t - 10, exp: t + 3600, ...claims });
  return `${h}.${c}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${c}`), o.key || privateKey).toString("base64url")}`;
}

const keysUrls: string[] = [];
const fakeFetch = async (url: string | URL | Request) => {
  keysUrls.push(String(url));
  return new Response(JSON.stringify({ keys: [jwk] }));
};
// Loaded on its own, so that without it every test fails on an assertion rather than the whole file on an import.
const entra = (await import("../controller/entra.ts").catch(() => null)) as typeof import("../controller/entra.ts") | null;
const verifier = () => {
  assert.ok(entra, "controller/entra.ts provides createEntraVerifier");
  return entra.createEntraVerifier({ tenantId: TENANT, clientId: CLIENT, fetch: fakeFetch, now: () => NOW });
};

// A production control server on 127.0.0.1 with an Entra guard, a real controller and a throwaway PostgreSQL for the records.
async function production(guardOptions: Partial<AdminGuardOptions> = {}) {
  const entraVerifier = verifier(); // before anything starts, so a missing module leaves nothing open
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const guard = createAdminGuard({ mode: "production", storage, publicOrigin: ORIGIN, now: () => NOW, identity: ENTRA, entraVerifier, ...guardOptions });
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
      req.end(withRev(method, path, body, controller.store));
    });
  return {
    storage,
    request,
    close() {
      control.close();
      controller.close();
    },
  };
}

// A request straight to guard.check, from any peer and with any headers.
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

const entraGuard = async (o: Partial<AdminGuardOptions> = {}) => {
  const storage = await openTestStorage();
  return { storage, guard: createAdminGuard({ mode: "production", storage, publicOrigin: ORIGIN, now: () => NOW, identity: ENTRA, entraVerifier: verifier(), ...o }) };
};
const failures = async (storage: Storage) => (await storage.security.page({ type: "auth_failure" }, NOW)).items;

test("C1: Entra mode: an allowed user's token gets in, and the audit's actor is the email (or the oid without one)", async () => {
  const p = await production();
  try {
    const t = token();
    assert.equal((await p.request("GET", "/api/config", { "x-ms-token-aad-id-token": t })).status, 200);
    const json = { "x-ms-token-aad-id-token": t, "content-type": "application/json", origin: ORIGIN };
    const changed = await p.request("POST", "/api/settings", json, JSON.stringify({ blocks: { blockMinutes: 45 } }));
    assert.equal(changed.status, 200);
    assert.equal(JSON.parse(changed.body).settings.blocks.blockMinutes, 45);

    const audit = (await p.storage.auditPage({}, NOW)).items;
    const settings = audit.find((a) => a.action === "settings.update")!;
    assert.equal(settings.actor, "dilo@example.com");
    assert.equal(settings.ip, "127.0.0.1");
    assert.equal(audit.filter((a) => a.action === "login" && a.actor === "dilo@example.com").length, 1);
    assert.equal((await p.storage.security.page({ type: "admin_login" }, NOW)).total, 1);

    // CSRF still holds with a good token: another origin is refused.
    assert.equal((await p.request("POST", "/api/settings", { ...json, origin: "https://evil.example" }, "{}")).status, 403);

    // A token with no email: the oid is the actor.
    const noEmail = token({ oid: PABLO_OID, email: undefined });
    const r = await p.request("POST", "/api/settings", { ...json, "x-ms-token-aad-id-token": noEmail }, JSON.stringify({ blocks: { blockMinutes: 30 } }));
    assert.equal(r.status, 200);
    assert.ok((await p.storage.auditPage({}, NOW)).items.some((a) => a.action === "settings.update" && a.actor === PABLO_OID));
  } finally {
    p.close();
  }
  // The keys come from the tenant's v2 keys URL only.
  assert.ok(keysUrls.every((u) => u === `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`));
});

test("C2: Entra mode: another audience, issuer, an expired token or a bad signature is 401, a user not allowed 403, each recorded once a minute per address", async () => {
  const cases: [string, string, number][] = [
    ["another audience", token({ aud: "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee" }), 401],
    ["another issuer", token({ iss: "https://login.microsoftonline.com/99999999-2222-3333-4444-555555555555/v2.0" }), 401],
    ["expired", token({ exp: NOW / 1000 - 3600 }), 401],
    ["bad signature", token({}, { key: other.privateKey }), 401],
    ["not allowed", token({ oid: "77777777-1111-2222-3333-444444444444", email: "intruder@example.com" }), 403],
  ];
  for (const [what, t, status] of cases) {
    const { storage, guard } = await entraGuard();
    const r = fakeRequest("203.0.113.9", { "x-ms-token-aad-id-token": t });
    assert.equal(await guard.check(r.req, r.res), null, what);
    assert.equal(r.answer.status, status, what);
    const events = await failures(storage);
    assert.equal(events.length, 1, what);
    assert.equal(events[0].details.ip, "203.0.113.9", what);
    assert.equal(events[0].details.path, "/api/config", what);
    // The event never keeps the token or the email.
    assert.ok(!JSON.stringify(events).includes(t) && !JSON.stringify(events).includes("intruder"), what);

    // A second failure from the same address within the minute is answered the same and records nothing more.
    const again = fakeRequest("203.0.113.9", { "x-ms-token-aad-id-token": t });
    assert.equal(await guard.check(again.req, again.res), null, what);
    assert.equal(again.answer.status, status, what);
    assert.equal((await failures(storage)).length, 1, what);
  }
});

test("Entra mode: the once-a-minute limit goes by peer and kind of failure, so one failing source behind the platform's proxy never hides another kind", async () => {
  const { storage, guard } = await entraGuard();
  const tries: [Record<string, string>, number][] = [
    [{ "x-ms-token-aad-id-token": token({ exp: NOW / 1000 - 3600 }) }, 401],
    [{ "x-ms-token-aad-id-token": token({ exp: NOW / 1000 - 7200 }) }, 401], // the same kind again: nothing more
    [{ "x-ms-token-aad-id-token": token({ oid: "77777777-1111-2222-3333-444444444444", email: "intruder@example.com" }) }, 403],
    [{}, 401],
    [{ "x-ms-token-aad-id-token": `${b64({ alg: "HS256", kid: "x" })}.${b64({})}.x` }, 401],
    [{ "x-ms-token-aad-id-token": `${b64({ alg: "none", kid: "x" })}.${b64({})}.x` }, 401], // alg again, another value
  ];
  for (const [headers, status] of tries) {
    const r = fakeRequest("10.0.0.4", headers);
    assert.equal(await guard.check(r.req, r.res), null);
    assert.equal(r.answer.status, status);
  }
  const reasons = (await failures(storage)).map((e) => String(e.details.reason));
  assert.equal(reasons.length, 4, reasons.join(" | "));
  assert.ok(reasons.some((x) => x.startsWith("exp")));
  assert.ok(reasons.includes("Entra user not allowed"));
  assert.ok(reasons.includes("missing Entra ID token"));
  assert.ok(reasons.some((x) => x.startsWith("alg")));
});

test("C3: Entra mode: X-MS-CLIENT-PRINCIPAL-NAME or -ID of an allowed user without a token is 401", async () => {
  for (const headers of [
    { "x-ms-client-principal-name": "dilo@example.com" },
    { "x-ms-client-principal-name": "dilo@example.com", "x-ms-client-principal-id": PABLO_OID, "x-ms-client-principal-idp": "aad" },
  ]) {
    const { storage, guard } = await entraGuard();
    const r = fakeRequest("203.0.113.9", headers);
    assert.equal(await guard.check(r.req, r.res), null);
    assert.equal(r.answer.status, 401);
    assert.equal((await failures(storage)).length, 1);
    assert.match((await failures(storage))[0].details.reason, /missing Entra ID token/);
    assert.ok(!(await storage.auditPage({}, NOW)).items.some((a) => a.action === "login"));
  }
  // Through the real server too, the body says unauthorized.
  const p = await production();
  try {
    const r = await p.request("GET", "/api/config", { "x-ms-client-principal-name": "dilo@example.com" });
    assert.equal(r.status, 401);
    assert.deepEqual(JSON.parse(r.body), { error: "unauthorized" });
  } finally {
    p.close();
  }
});

const ENTRA_ENV = {
  FM_ADMIN_IDENTITY: "entra",
  FM_ENTRA_TENANT_ID: TENANT,
  FM_ENTRA_CLIENT_ID: CLIENT,
  FM_ENTRA_ALLOWED: " Dilo@Example.com , 9A9A9A9A-1111-2222-3333-444444444444,,dilo@example.com ",
  FM_PUBLIC_ORIGIN: ORIGIN,
};

// npm run control in production with the given environment: it must exit before it listens.
function controlStart(env: Record<string, string>) {
  return spawnSync(process.execPath, [path.join(import.meta.dirname, "../controller/control.ts")], {
    env: { PATH: process.env.PATH, FM_MODE: "production", FM_DATA_DIR: "/nonexistent-diluxone", ...env },
    encoding: "utf8",
    timeout: 15000,
  });
}

test("C4: Entra with Cloudflare or Tailscale variables, nobody allowed, or a bad tenant or client id refuses the start", () => {
  let parsed: AdminIdentitySource | undefined;
  assert.doesNotThrow(() => (parsed = adminIdentityFromEnv(ENTRA_ENV)), "entra is a known identity source");
  assert.deepEqual(parsed, { kind: "entra", tenantId: TENANT, clientId: CLIENT, allowed: ["dilo@example.com", PABLO_OID] });
  for (const extra of [{ FM_CF_ACCESS_TEAM_DOMAIN: "diluxone.cloudflareaccess.com" }, { FM_CF_ACCESS_AUD: "a1b2" }, { FM_TS_ALLOWED_LOGINS: "dilo@example.com" }]) {
    assert.throws(() => adminIdentityFromEnv({ ...ENTRA_ENV, ...extra }), /one identity source/);
  }
  for (const allowed of [undefined, "", " , ,"]) {
    assert.throws(() => adminIdentityFromEnv({ ...ENTRA_ENV, FM_ENTRA_ALLOWED: allowed }), /FM_ENTRA_ALLOWED/);
  }
  for (const tenant of [undefined, "", "contoso.onmicrosoft.com", "common", "../evil", `${TENANT}/x`]) {
    assert.throws(() => adminIdentityFromEnv({ ...ENTRA_ENV, FM_ENTRA_TENANT_ID: tenant }), /FM_ENTRA_TENANT_ID/);
  }
  for (const client of [undefined, "", "dilofm-admin", `${CLIENT}0`]) {
    assert.throws(() => adminIdentityFromEnv({ ...ENTRA_ENV, FM_ENTRA_CLIENT_ID: client }), /FM_ENTRA_CLIENT_ID/);
  }
  assert.throws(() => adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "azure" }), /cloudflare or tailscale or entra/);

  for (const [env, reason] of [
    [{ ...ENTRA_ENV, FM_TS_ALLOWED_LOGINS: "dilo@example.com" }, /one identity source/],
    [{ ...ENTRA_ENV, FM_CF_ACCESS_AUD: "a1b2" }, /one identity source/],
    [{ ...ENTRA_ENV, FM_ENTRA_ALLOWED: "" }, /FM_ENTRA_ALLOWED/],
    [{ ...ENTRA_ENV, FM_ENTRA_TENANT_ID: "" }, /FM_ENTRA_TENANT_ID/],
  ] as const) {
    const control = controlStart(env);
    assert.notEqual(control.status, 0);
    assert.match(control.stderr, reason);
    assert.doesNotMatch(control.stdout, /control center \(production\) on/);
  }
});

// The container's stricter check (infra/container/supervisor.ts) knows Entra too, instead of asking it for Cloudflare's variables.
test("C4: the container starts with one complete Entra source, and an incomplete or mixed one is refused naming what is wrong", () => {
  let identity: AdminIdentitySource | undefined;
  assert.doesNotThrow(() => (identity = requireAdminIdentity(ENTRA_ENV)), "a complete Entra source is enough");
  assert.deepEqual(identity, { kind: "entra", tenantId: TENANT, clientId: CLIENT, allowed: ["dilo@example.com", PABLO_OID] });
  for (const name of ["FM_ENTRA_TENANT_ID", "FM_ENTRA_CLIENT_ID", "FM_ENTRA_ALLOWED", "FM_PUBLIC_ORIGIN"]) {
    assert.throws(() => requireAdminIdentity({ ...ENTRA_ENV, [name]: undefined }), new RegExp(`FM_ADMIN_IDENTITY=entra needs .*${name}`));
  }
  assert.throws(() => requireAdminIdentity({ ...ENTRA_ENV, FM_TS_ALLOWED_LOGINS: "dilo@example.com" }), /one identity source/);

  // The supervisor itself goes past the identity to its next check, the database, which is not there.
  const supervisor = spawnSync(process.execPath, [path.join(import.meta.dirname, "../infra/container/supervisor.ts")], {
    env: { PATH: process.env.PATH, FM_MODE: "production", ...ENTRA_ENV },
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(supervisor.status, 1);
  assert.match(supervisor.stderr, /FM_DATABASE_URL/);
  assert.doesNotMatch(supervisor.stderr, /FM_CF_ACCESS|FM_ADMIN_IDENTITY/);
});

test("C5: Cloudflare and Tailscale still answer 403 and ignore an Entra token", async () => {
  const t = token();
  const TEAM = "diluxone.cloudflareaccess.com";
  const access = createAccessVerifier({ teamDomain: TEAM, aud: "a1b2", fetch: fakeFetch, now: () => NOW });
  for (const identity of [undefined, { kind: "cloudflare" as const }]) {
    const storage = await openTestStorage();
    const guard = createAdminGuard({ mode: "production", storage, verifier: access, now: () => NOW, identity });
    for (const headers of [{}, { "x-ms-token-aad-id-token": t }, { "cf-access-jwt-assertion": "a.b.c" }, { "cf-access-jwt-assertion": t }]) {
      const r = fakeRequest("127.0.0.1", headers);
      assert.equal(await guard.check(r.req, r.res), null);
      assert.equal(r.answer.status, 403);
    }
    assert.match((await failures(storage))[0].details.reason, /missing Access token/);
  }
  const storage = await openTestStorage();
  const guard = createAdminGuard({ mode: "production", storage, now: () => NOW, identity: { kind: "tailscale", allowedLogins: ["dilo@example.com"] } });
  for (const headers of [{ "tailscale-user-login": "intruder@example.com" }, { "x-ms-token-aad-id-token": t }, { "x-ms-client-principal-name": "dilo@example.com" }]) {
    const r = fakeRequest("127.0.0.1", headers);
    assert.equal(await guard.check(r.req, r.res), null);
    assert.equal(r.answer.status, 403);
  }
  // The other sources' defaults are unchanged.
  assert.deepEqual(adminIdentityFromEnv({}), { kind: "cloudflare" });
  assert.deepEqual(adminIdentityFromEnv({ FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "dilo@example.com", FM_ENTRA_ALLOWED: "x" }), { kind: "tailscale", allowedLogins: ["dilo@example.com"] });
});

test("C6: Entra mode: a missing, malformed, badly signed, wrong-issuer, wrong-audience or expired token is 401 with its auth_failure", async () => {
  const good = token();
  const [h, c] = good.split(".");
  const cases: [string, Record<string, string>, RegExp][] = [
    ["missing", {}, /missing Entra ID token/],
    ["empty", { "x-ms-token-aad-id-token": "" }, /missing Entra ID token/],
    ["two parts", { "x-ms-token-aad-id-token": `${h}.${c}` }, /malformed/],
    ["bad base64 JSON", { "x-ms-token-aad-id-token": `${h}.!!notjson!!.sig` }, /malformed/],
    ["badly signed", { "x-ms-token-aad-id-token": token({}, { key: other.privateKey }) }, /signature/],
    ["tampered", { "x-ms-token-aad-id-token": `${h}.${b64({ aud: CLIENT, iss: ISSUER, oid: PABLO_OID, exp: NOW / 1000 + 60 })}.${good.split(".")[2]}` }, /signature/],
    ["unknown key", { "x-ms-token-aad-id-token": token({}, { kid: "k9" }) }, /unknown kid/],
    ["HS256", { "x-ms-token-aad-id-token": `${b64({ alg: "HS256", kid: "k1" })}.${c}.sig` }, /not RS256/],
    ["wrong issuer", { "x-ms-token-aad-id-token": token({ iss: "https://login.microsoftonline.com/common/v2.0" }) }, /iss/],
    ["wrong audience", { "x-ms-token-aad-id-token": token({ aud: "00000003-0000-0000-c000-000000000000" }) }, /aud/],
    ["expired", { "x-ms-token-aad-id-token": token({ exp: NOW / 1000 - 31 }) }, /exp/],
    ["not valid yet", { "x-ms-token-aad-id-token": token({ nbf: NOW / 1000 + 120 }) }, /nbf/],
    ["no oid", { "x-ms-token-aad-id-token": token({ oid: undefined }) }, /oid/],
  ];
  for (const [what, headers, reason] of cases) {
    const { storage, guard } = await entraGuard();
    const r = fakeRequest("198.51.100.7", headers);
    assert.equal(await guard.check(r.req, r.res), null, what);
    assert.equal(r.answer.status, 401, what);
    const events = await failures(storage);
    assert.equal(events.length, 1, what);
    assert.match(events[0].details.reason, reason, what);
  }
  // A guard with no verifier lets nobody in.
  const { guard } = await entraGuard({ entraVerifier: undefined });
  const r = fakeRequest("198.51.100.7", { "x-ms-token-aad-id-token": good });
  assert.equal(await guard.check(r.req, r.res), null);
  assert.equal(r.answer.status, 401);
  // The emergency door still opens on loopback without a token, never through Cloudflare or from afar.
  const open = await entraGuard({ localUntil: NOW + 3_600_000 });
  const door = fakeRequest("127.0.0.1", {});
  assert.deepEqual(await open.guard.check(door.req, door.res), { actor: "local", ip: "127.0.0.1", local: true });
  const viaCf = fakeRequest("127.0.0.1", { "cf-ray": "x" });
  assert.equal(await open.guard.check(viaCf.req, viaCf.res), null);
  assert.equal(viaCf.answer.status, 401);
  // A forged forwarded address changes nothing: the event keeps the socket's peer.
  const forged = await entraGuard();
  const f = fakeRequest("198.51.100.8", { "x-forwarded-for": "10.0.0.1", "x-client-ip": "10.0.0.2", "cf-connecting-ip": "10.0.0.3" });
  assert.equal(await forged.guard.check(f.req, f.res), null);
  assert.equal((await failures(forged.storage))[0].details.ip, "198.51.100.8");
});

test("C7: Entra mode: a valid token whose oid and email are not allowed is 403; the oid alone or the email alone lets in", async () => {
  const { storage, guard } = await entraGuard();
  const outsider = fakeRequest("192.0.2.4", { "x-ms-token-aad-id-token": token({ oid: "77777777-1111-2222-3333-444444444444", email: "someone@example.com" }) });
  assert.equal(await guard.check(outsider.req, outsider.res), null);
  assert.equal(outsider.answer.status, 403);
  assert.match((await failures(storage))[0].details.reason, /not allowed/);
  // preferred_username is never what lets someone in.
  const pref = fakeRequest("192.0.2.5", { "x-ms-token-aad-id-token": token({ oid: "77777777-1111-2222-3333-444444444444", email: undefined, preferred_username: "dilo@example.com" }) });
  assert.equal(await guard.check(pref.req, pref.res), null);
  assert.equal(pref.answer.status, 403);

  // Allowed by oid alone (its email is not in the list): the actor is the email.
  const byOid = fakeRequest("192.0.2.6", { "x-ms-token-aad-id-token": token({ oid: PABLO_OID.toUpperCase(), email: "pablo@example.com" }) });
  assert.deepEqual(await guard.check(byOid.req, byOid.res), { actor: "pablo@example.com", ip: "192.0.2.6", local: false });
  // Allowed by email alone (its oid is not in the list), compared case-insensitively.
  const byEmail = fakeRequest("192.0.2.7", { "x-ms-token-aad-id-token": token({ oid: "55555555-1111-2222-3333-444444444444", email: "DILO@example.com" }) });
  assert.deepEqual(await guard.check(byEmail.req, byEmail.res), { actor: "dilo@example.com", ip: "192.0.2.7", local: false });
});

test("C8: Entra without FM_PUBLIC_ORIGIN, or with one that is not a bare https:// origin, refuses the start", () => {
  for (const origin of [undefined, "", "http://dilofm-admin.azurewebsites.net", `${ORIGIN}/`, `${ORIGIN}/admin`, "dilofm-admin.azurewebsites.net", "https://user@dilofm-admin.azurewebsites.net"]) {
    assert.throws(() => adminIdentityFromEnv({ ...ENTRA_ENV, FM_PUBLIC_ORIGIN: origin }), /FM_PUBLIC_ORIGIN/, String(origin));
  }
  assert.equal(adminIdentityFromEnv({ ...ENTRA_ENV, FM_PUBLIC_ORIGIN: "https://admin.example.com:8443" }).kind, "entra");
  const { FM_PUBLIC_ORIGIN: _, ...noOrigin } = ENTRA_ENV;
  const control = controlStart(noOrigin);
  assert.notEqual(control.status, 0);
  assert.match(control.stderr, /FM_PUBLIC_ORIGIN/);
  assert.doesNotMatch(control.stdout, /control center \(production\) on/);
});
