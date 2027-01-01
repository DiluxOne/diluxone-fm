import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import os from "node:os";
import { createAccessVerifier } from "../controller/access.ts";
import { MAX_HELD_AUDITS, createAdminGuard, localDoorUntil } from "../controller/admin-guard.ts";
import { BOT_PREFIX, LEGACY_BOT_PREFIXES, SimulatedChat, hasBotPrefix, stripBotPrefix, withBotPrefix } from "../controller/chat.ts";
import { nearlySame } from "../controller/reply.ts";
import { markBot, startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { openTestStorage } from "./helpers/pg.mts";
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

// A production control server with the guard, a real controller and a throwaway PostgreSQL for the records.
async function production(o: { localUntil?: number | null; rate?: number; now?: () => number; onAirFrame?: string } = {}) {
  const wsPort = 0; // ephemeral ports: nothing to clash with other test files or the previous server
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort, weather: false, log: () => {}, mode: "production", storage });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: certsFetch().fetch, now: () => NOW });
  const guard = createAdminGuard({
    mode: "production", verifier, storage, localUntil: o.localUntil ?? undefined, publicOrigin: "https://fm.example.com",
    rateLimit: { perMinute: o.rate ?? 600, changesPerMinute: o.rate ?? 60 }, now: o.now ?? (() => NOW),
  });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort, controller, usage: new UsageLog({}), storage, guard, onAirFrame: o.onAirFrame });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: text }));
      });
      req.end(withRev(method, path, body, controller.store));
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
    assert.equal((await p.storage.security.page({}, NOW)).items[0].type, "auth_failure");

    const ok = await p.request("GET", "/api/config", p.jwt);
    assert.equal(ok.status, 200);

    const json = { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com" };
    const changed = await p.request("POST", "/api/settings", json, JSON.stringify({ blocks: { blockMinutes: 45 }, moderation: { blockedAuthors: ["@troll"], blockedWords: ["feo"] } }));
    assert.equal(changed.status, 200);
    // The block settings apply and come back in the state (C6).
    assert.equal(JSON.parse(changed.body).settings.blocks.blockMinutes, 45);
    const audit = (await p.storage.auditPage({}, NOW)).items;
    const settings = audit.find((a) => a.action === "settings.update")!;
    assert.equal(settings.actor, "pablo@example.com");
    assert.equal(settings.ip, "203.0.113.5");
    // A block change is kept as counts, never the handles (C2); blocked words are no user data and stay.
    assert.deepEqual(settings.details.changed, { blocks: { blockMinutes: 45 }, moderation: { blockedAuthors: { added: 1, removed: 0, total: 1 }, blockedWords: ["feo"] } });
    assert.ok(audit.some((a) => a.action === "login" && a.actor === "pablo@example.com"));
    const types = (await p.storage.security.page({}, NOW)).items.map((e) => e.type);
    for (const t of ["admin_login", "admin_settings", "admin_block_added"]) assert.ok(types.includes(t), t);
    // Seguridad's "Qué pasó" names each setting with its old and new value (#531), lists as counts, never a handle.
    const change = (await p.storage.security.page({ type: "admin_settings" }, NOW)).items[0];
    assert.equal(change.message, "Bloque de música (min): 30 → 45; Nombres bloqueados: 0 → 1; Palabras bloqueadas: 0 → 1");
    assert.equal(change.excerpt, null, "the excerpt stays for chat text");
    assert.deepEqual(change.details.sections, ["blocks", "moderation"]);

    const added = (await p.storage.security.page({ type: "admin_block_added" }, NOW)).items;
    assert.deepEqual(added.map((e) => e.details).sort((x, y) => x.list.localeCompare(y.list)), [{ list: "blockedAuthors", count: 1 }, { list: "blockedWords", items: ["feo"] }]);

    // "Renovar 30 días" and the removal: counts again.
    await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockedSince: { "@troll": NOW } } }));
    await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockedAuthors: [] } }));
    const removed = (await p.storage.security.page({ type: "admin_block_removed" }, NOW)).items;
    assert.deepEqual(removed.map((e) => e.details), [{ list: "blockedAuthors", count: 1 }]);
    const changes = (await p.storage.auditPage({ action: "settings.update" }, NOW)).items.map((a) => a.details.changed.moderation);
    assert.deepEqual(changes.slice(0, 2), [{ blockedAuthors: { added: 0, removed: 1, total: 0 } }, { blockedSince: { renewed: 1 } }]);
    // A channel block is audited the same way: counts, never the id.
    await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockedChannels: ["UCtroll0000000000000000"] } }));
    await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockedChannelsSince: { UCtroll0000000000000000: NOW } } }));
    const channelChanges = (await p.storage.auditPage({ action: "settings.update" }, NOW)).items.map((a) => a.details.changed.moderation);
    assert.deepEqual(channelChanges.slice(0, 2), [{ blockedChannelsSince: { renewed: 1 } }, { blockedChannels: { added: 1, removed: 0, total: 1 } }]);
    assert.deepEqual((await p.storage.security.page({ type: "admin_block_added" }, NOW)).items[0].details, { list: "blockedChannels", count: 1 });
    const everything = JSON.stringify([(await p.storage.auditPage({}, NOW)).items, (await p.storage.security.page({}, NOW)).items]);
    assert.ok(!everything.toLowerCase().includes("troll"), "the audit or a block event holds the handle or the channel");

    await p.request("POST", "/api/round-now", json, "{}");
    assert.ok((await p.storage.auditPage({ action: "round.now" }, NOW)).total === 1);
  } finally {
    p.close();
  }
});

test("C4: the bot's replies, the strikes and the block days save through POST /api/settings and are audited by name", async () => {
  const p = await production();
  try {
    const json = { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com" };
    const text = "Pedí un género con su número, o que Estelita corra o duerma.";
    const res = await p.request("POST", "/api/settings", json, JSON.stringify({ replies: { whatToAsk: text }, moderation: { strikesToBlock: 2, blockDays: 7 } }));
    assert.equal(res.status, 200);
    const saved = JSON.parse(res.body).settings;
    assert.equal(saved.replies.whatToAsk, text);
    assert.deepEqual([saved.moderation.strikesToBlock, saved.moderation.blockDays], [2, 7]);
    const [entry] = (await p.storage.auditPage({ action: "settings.update" }, NOW)).items;
    assert.equal(entry.actor, "pablo@example.com");
    assert.equal(entry.target, "replies,moderation");
    // Each setting by its name; an admin's text is no YouTube user data, so it is kept as sent.
    assert.deepEqual(entry.details.changed, { replies: { whatToAsk: text }, moderation: { strikesToBlock: 2, blockDays: 7 } });

    // A refusal saves nothing and is not audited as a change.
    const bad = await p.request("POST", "/api/settings", json, JSON.stringify({ moderation: { blockDays: 31 } }));
    assert.equal(bad.status, 400);
    assert.match(JSON.parse(bad.body).error, /moderation\.blockDays/);
    assert.equal((await p.storage.auditPage({ action: "settings.update" }, NOW)).total, 1);
  } finally {
    p.close();
  }
});

test("C3: production: a request with an invalid Access token gets 403 and is recorded, as one with none", async () => {
  const p = await production();
  try {
    const { privateKey: other } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const good = sign({});
    const invalid: [string, string, RegExp][] = [
      ["198.51.100.21", `${good.slice(0, -4)}AAAA`, /signature/],
      ["198.51.100.22", sign({}, {}, other), /signature/],
      ["198.51.100.23", sign({ aud: ["someone-else"] }), /aud/],
      ["198.51.100.24", sign({ exp: NOW / 1000 - 120 }), /exp/],
      ["198.51.100.25", "not.a.jwt", /malformed|signature/],
    ];
    for (const [ip, token] of invalid) {
      const r = await p.request("GET", "/api/config", { "cf-access-jwt-assertion": token, "cf-connecting-ip": ip, "cf-ray": "x" });
      assert.equal(r.status, 403, ip);
      assert.doesNotMatch(r.body, /settings/);
    }
    const events = (await p.storage.security.page({ type: "auth_failure" }, NOW)).items;
    for (const [ip, , reason] of invalid) {
      const e = events.find((x) => x.details.ip === ip);
      assert.ok(e, `no auth_failure for ${ip}`);
      assert.match(e.details.reason, reason);
      assert.equal(e.details.path, "/api/config");
    }
    // Nothing got in: no login was audited.
    assert.ok(!(await p.storage.auditPage({}, NOW)).items.some((a) => a.action === "login"));
  } finally {
    p.close();
  }
});

test("CSRF: a state change from another origin, or not as JSON, is refused", async () => {
  const p = await production();
  try {
    const body = JSON.stringify({ blocks: { passMinutes: 3 } });
    const evil = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/json", origin: "https://evil.example" }, body);
    assert.equal(evil.status, 403);
    const crossSite = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/json", "sec-fetch-site": "cross-site" }, body);
    assert.equal(crossSite.status, 403);
    const form = await p.request("POST", "/api/settings", { ...p.jwt, "content-type": "application/x-www-form-urlencoded", origin: "https://fm.example.com" }, "a=1");
    assert.equal(form.status, 415);
    assert.equal((await p.storage.auditPage({ action: "settings.update" }, NOW)).total, 0);
    assert.ok((await p.storage.security.page({ type: "csrf_blocked" }, NOW)).total >= 2);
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

const HOUR = 3_600_000;

test("emergency local access: only while the door is open, only straight from loopback, always audited", async () => {
  const closed = await production();
  try {
    assert.equal((await closed.request("GET", "/api/config")).status, 403);
  } finally {
    closed.close();
  }
  const open = await production({ localUntil: NOW + HOUR });
  try {
    assert.equal((await open.request("GET", "/api/config")).status, 200);
    // Through the tunnel (Cloudflare headers present) the local door does not apply.
    assert.equal((await open.request("GET", "/api/config", { "cf-ray": "abc", "cf-connecting-ip": "203.0.113.9" })).status, 403);
    const audit = (await open.storage.auditPage({ action: "local_access" }, NOW)).items;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, "local");
    assert.equal((await open.storage.security.page({ type: "local_access" }, NOW)).total, 1);
  } finally {
    open.close();
  }
});

test("C3: FM_ALLOW_LOCAL_UNTIL in the past, or more than 4 hours ahead, keeps the door closed", async () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const reasons: string[] = [];
  const why = (r: string) => reasons.push(r);
  assert.equal(localDoorUntil(iso(NOW - 60_000), NOW, why), null);
  assert.equal(localDoorUntil(iso(NOW + 4 * HOUR + 60_000), NOW, why), null);
  assert.equal(localDoorUntil("mañana", NOW, why), null);
  assert.equal(localDoorUntil("", NOW, why), null);
  assert.equal(localDoorUntil(undefined, NOW, why), null);
  assert.equal(reasons.length, 3, "a value given but refused says why; none says nothing");
  assert.match(reasons[0], /past/);
  assert.match(reasons[1], /4 hours/);
  assert.equal(localDoorUntil(iso(NOW + 4 * HOUR), NOW), NOW + 4 * HOUR);
  assert.equal(localDoorUntil("2026-10-24T22:00:00-03:00", NOW), NOW + HOUR);

  for (const value of [iso(NOW - 60_000), iso(NOW + 4 * HOUR + 60_000)]) {
    const p = await production({ localUntil: localDoorUntil(value, NOW) });
    try {
      assert.equal((await p.request("GET", "/api/config")).status, 403, value);
      assert.equal((await p.request("POST", "/api/round-now", { "content-type": "application/json" }, "{}")).status, 403, value);
      assert.equal((await p.storage.auditPage({ action: "round.now" }, NOW)).total, 0);
    } finally {
      p.close();
    }
  }

  // A door open at start closes by itself once the clock passes its time, with no restart.
  let clock = NOW;
  const p = await production({ localUntil: NOW + HOUR, now: () => clock });
  try {
    assert.equal((await p.request("GET", "/api/config")).status, 200);
    clock = NOW + HOUR;
    assert.equal((await p.request("GET", "/api/config")).status, 403);
  } finally {
    p.close();
  }
});

test("C4: FM_ALLOW_LOCAL_UNTIL one hour ahead: loopback gets in, and one high local_door_open event is recorded at start", async () => {
  const until = localDoorUntil(new Date(NOW + HOUR).toISOString(), NOW);
  assert.equal(until, NOW + HOUR);
  const p = await production({ localUntil: until });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await p.request("GET", "/api/config")).status, 200);
    const opened = (await p.storage.security.page({ type: "local_door_open" }, NOW)).items;
    assert.equal(opened.length, 1);
    assert.equal(opened[0].severity, "high");
    assert.deepEqual(opened[0].details, { until: new Date(NOW + HOUR).toISOString() });
  } finally {
    p.close();
  }
  // A closed door records nothing.
  const closed = await production();
  try {
    assert.equal((await closed.storage.security.page({ type: "local_door_open" }, NOW)).total, 0);
  } finally {
    closed.close();
  }
});

test("C5: FM_ALLOW_LOCAL=1 alone no longer opens the door", async () => {
  const env: Record<string, string | undefined> = { FM_ALLOW_LOCAL: "1" };
  const until = localDoorUntil(env.FM_ALLOW_LOCAL_UNTIL, NOW);
  assert.equal(until, null);
  const p = await production({ localUntil: until });
  try {
    assert.equal((await p.request("GET", "/api/config")).status, 403);
    assert.equal((await p.storage.security.page({ type: "local_door_open" }, NOW)).total, 0);
    assert.equal((await p.storage.security.page({ type: "auth_failure" }, NOW)).total, 1);
  } finally {
    p.close();
  }
});

// ---- the Sala de escucha in production (C5) --------------------------------------------------------------------

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SCENE_FILES } from "../controller/control-server.ts";
import { withRev } from "./helpers/settings-rev.mts";

const sheets = createRequire(import.meta.url)("../scene/sheet.js");

test("C5: production: the Listening room's routes and the scene files it plays with refuse without a valid Access JWT", async () => {
  const p = await production();
  try {
    const id = (await p.storage.recordTrack({ at: NOW, number: 1, sheet: sheets.generate({ genre: "bossa", vibe: "chill", bpm: 84, minutes: 3, seed: 1 }), bpm: 84, source: "procedural" }));
    const stranger = { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" };
    const forged = { ...stranger, "cf-access-jwt-assertion": `${sign({}).slice(0, -4)}AAAA` };
    const json = { "content-type": "application/json", origin: "https://fm.example.com" };
    for (const headers of [stranger, forged]) {
      assert.equal((await p.request("GET", "/api/tracks", headers)).status, 403);
      assert.equal((await p.request("GET", `/api/tracks/${id}/sheet`, headers)).status, 403);
      assert.equal((await p.request("GET", "/scene/music.js", headers)).status, 403);
      assert.equal((await p.request("GET", "/scene/samples/piano/C3.ogg", headers)).status, 403);
      assert.equal((await p.request("POST", "/api/tracks/rate", { ...headers, ...json }, JSON.stringify({ id, rating: 5 }))).status, 403);
    }
    assert.equal((await p.storage.tracks({})).items[0].rating, null, "nothing rated");

    // With a valid token: the list, the sheet and the engine's files, and nothing else of the scene.
    const list = await p.request("GET", "/api/tracks", p.jwt);
    assert.equal(list.status, 200);
    assert.equal(JSON.parse(list.body).items[0].id, id);
    assert.equal((await p.request("GET", `/api/tracks/${id}/sheet`, p.jwt)).status, 200);
    const engine = await p.request("GET", "/scene/music.js", p.jwt);
    assert.equal(engine.status, 200);
    assert.match(String(engine.headers["content-type"]), /javascript/);
    assert.match(String(engine.headers["content-security-policy"]), /script-src 'self'/);
    const sample = await p.request("GET", "/scene/samples/piano/C3.ogg", p.jwt);
    assert.equal(sample.status, 200);
    assert.equal(sample.headers["content-type"], "audio/ogg");
    for (const path of ["/scene/main.js", "/scene/index.html", "/scene/samples/", "/scene/samples/INVENTORY.json", "/scene/../package.json", "/scene/%2e%2e/package.json", "/scene/vendor/", "/scene/samples/piano/../../main.js"]) {
      assert.equal((await p.request("GET", path, p.jwt)).status, 404, path);
    }
    // The allow-list is the engine, the samples of the inventory, and the strip's stylesheet and fonts for Mensajes en
    // pantalla's preview (#530), all inside scene/.
    assert.ok([...SCENE_FILES.keys()].every((k) => k.startsWith("/scene/") && !k.includes("..")));
    assert.ok([...SCENE_FILES.keys()].every((k) => /^\/scene\/(samples\/[a-z]+(\/[A-Za-z0-9_-]+)+\.ogg|samples\/samples\.js|vendor\/Tone\.js|[a-z-]+\.js|styles\.css|fonts\/[A-Za-z-]+\.woff2)$/.test(k)), "no folder, no other file");
    const css = await p.request("GET", "/scene/styles.css", p.jwt);
    assert.equal(css.status, 200);
    assert.match(String(css.headers["content-type"]), /text\/css/);
    const font = await p.request("GET", "/scene/fonts/Figtree-Variable.woff2", p.jwt);
    assert.equal(font.status, 200);
    assert.equal(font.headers["content-type"], "font/woff2");
    for (const headers of [stranger, forged]) assert.equal((await p.request("GET", "/scene/styles.css", headers)).status, 403);
    // Exactly the inventory's samples, each an existing file.
    const inventory = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "scene", "samples", "INVENTORY.json"), "utf8")).files.length;
    assert.equal([...SCENE_FILES.keys()].filter((k) => k.endsWith(".ogg")).length, inventory);
    assert.ok([...SCENE_FILES.values()].every((f) => fs.existsSync(f)));
  } finally {
    p.close();
  }
});

test("C1 #389: three loads of the Listening room and every scene file three times in one minute: no 429, every one 200", async () => {
  const p = await production({ rate: 600 });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await p.request("GET", "/", p.jwt)).status, 200);
    const keys = [...SCENE_FILES.keys()];
    assert.ok(keys.length * 3 > 600, "more scene-file requests than the general budget");
    for (let i = 0; i < 3; i++) {
      for (const key of keys) {
        const r = await p.request("GET", key, p.jwt);
        assert.equal(r.status, 200, `${key} on load ${i + 1}`);
      }
    }
    // The scene files are cached by the browser, privately.
    assert.equal((await p.request("GET", "/scene/music.js", p.jwt)).headers["cache-control"], "private, max-age=3600");
    // And they were never added to the general budget: the page and the API still answer.
    assert.equal((await p.request("GET", "/api/usage", p.jwt)).status, 200);
  } finally {
    p.close();
  }
});

test("C2 #389: past the per-minute limit, a path outside SCENE_FILES and a change still get 429; the scene files have their own budget", async () => {
  let t = NOW;
  const p = await production({ rate: 600, now: () => t });
  try {
    const json = { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com" };
    for (let i = 0; i < 3; i++) assert.equal((await p.request("GET", "/", p.jwt)).status, 200);
    let scene = 0;
    for (let i = 0; i < 3; i++) for (const key of SCENE_FILES.keys()) (scene++, assert.equal((await p.request("GET", key, p.jwt)).status, 200, key));
    // A path under /scene/ that is not in the map is not a scene file: 404, and counted in the general budget.
    assert.equal((await p.request("GET", "/scene/main.js", p.jwt)).status, 404);
    for (let i = 0; i < 596; i++) assert.equal((await p.request("GET", "/api/usage", p.jwt)).status, 200, `request ${i + 5}`);
    const over = await p.request("GET", "/api/usage", p.jwt);
    assert.equal(over.status, 429);
    assert.equal(over.headers["retry-after"], "60");
    const change = await p.request("POST", "/api/nothing", json, "{}");
    assert.equal(change.status, 429);
    assert.equal(change.headers["retry-after"], "60");
    assert.equal((await p.request("GET", "/scene/main.js", p.jwt)).status, 429);
    // A change is never a scene file, whatever its path.
    assert.equal((await p.request("POST", "/scene/music.js", json, "{}")).status, 429);
    // The scene files still play, in their own budget, until it runs out too (2000 a minute by default).
    for (; scene < 2000; scene++) assert.equal((await p.request("GET", "/scene/genres.js", p.jwt)).status, 200, `scene file ${scene + 1}`);
    const sceneOver = await p.request("GET", "/scene/genres.js", p.jwt);
    assert.equal(sceneOver.status, 429);
    assert.equal(sceneOver.headers["retry-after"], "60");
    // A new minute opens both budgets again.
    t += 60_000;
    assert.equal((await p.request("GET", "/api/usage", p.jwt)).status, 200);
    assert.equal((await p.request("GET", "/scene/genres.js", p.jwt)).status, 200);
  } finally {
    p.close();
  }
});

test("#389: a request whose URL does not parse is refused by the guard, and the server keeps answering", async () => {
  const p = await production();
  try {
    assert.equal((await p.request("GET", "http://[::", { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" })).status, 403);
    assert.equal((await p.request("GET", "/scene/music.js", p.jwt)).status, 200);
  } finally {
    p.close();
  }
});

test("C4 #389: the control page's CSP is today's plus exactly worker-src 'self' blob:, for Tone.js's clock worker", async () => {
  const p = await production();
  try {
    const page = await p.request("GET", "/", p.jwt);
    assert.equal(page.status, 200);
    const today = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'";
    assert.equal(page.headers["content-security-policy"], `${today}; worker-src 'self' blob:`);
    assert.match(String(page.headers["content-security-policy"]), /(^|; )script-src 'self';/, "script-src unchanged");
  } finally {
    p.close();
  }
});

test("C3 #392: production: the monitor frame and its status refuse without a valid Access JWT, like any control-center route, and no image bytes leak", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-onair-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "frame.jpg");
  const MARK = "on-air-picture-bytes";
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(MARK), Buffer.from([0xff, 0xd9])]);
  fs.writeFileSync(file, jpeg);
  // The guard's clock is the test's fixed NOW; the frame's age is read against the process's clock, which stamps it
  // (a run with its clock moved, tests/helpers/shift-clock.mjs, #566, still sees a frame written now).
  fs.utimesSync(file, new Date(), new Date());
  const p = await production({ onAirFrame: file });
  try {
    const stranger = { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" };
    const forged = { ...stranger, "cf-access-jwt-assertion": `${sign({}).slice(0, -4)}AAAA` };
    const expired = { ...stranger, "cf-access-jwt-assertion": sign({ exp: NOW / 1000 - 120 }) };
    for (const headers of [stranger, forged, expired]) {
      for (const route of ["/api/monitor/frame", "/api/monitor/frame-status", "/api/monitor/frame?t=1"]) {
        const r = await p.request("GET", route, headers);
        assert.equal(r.status, 403, `${route} with ${Object.keys(headers).join(",")}`);
        assert.ok(!r.body.includes(MARK), "no image bytes");
        assert.notEqual(r.headers["content-type"], "image/jpeg");
        assert.doesNotMatch(r.body, /"state"/, "no frame status");
      }
    }
    // Recorded like any refused request.
    const failures = (await p.storage.security.page({ type: "auth_failure" }, NOW)).items.filter((e) => String(e.details.path).startsWith("/api/monitor/"));
    assert.ok(failures.length >= 1, "the refusals are security events (one per address a minute)");

    // With a valid token: the status and the frame itself.
    const status = await p.request("GET", "/api/monitor/frame-status", p.jwt);
    assert.equal(status.status, 200);
    assert.equal(JSON.parse(status.body).state, "live");
    assert.match(String(status.headers["content-security-policy"]), /default-src/, "the guard's headers on the answer");
    const frame = await p.request("GET", "/api/monitor/frame", p.jwt);
    assert.equal(frame.status, 200);
    assert.equal(frame.headers["content-type"], "image/jpeg");
    assert.ok(frame.body.includes(MARK));
  } finally {
    p.close();
  }
});

test("C5: production: the rate POST needs our own origin and JSON, and is audited with the Access email", async () => {
  const p = await production();
  try {
    const id = (await p.storage.recordTrack({ at: NOW, number: 1, sheet: sheets.generate({ genre: "bossa", vibe: "chill", bpm: 84, minutes: 3, seed: 1 }), bpm: 84, source: "procedural" }));
    const body = JSON.stringify({ id, rating: 5 });
    const cross = await p.request("POST", "/api/tracks/rate", { ...p.jwt, "content-type": "application/json", origin: "https://evil.example" }, body);
    assert.equal(cross.status, 403);
    const site = await p.request("POST", "/api/tracks/rate", { ...p.jwt, "content-type": "application/json", "sec-fetch-site": "cross-site" }, body);
    assert.equal(site.status, 403);
    const form = await p.request("POST", "/api/tracks/rate", { ...p.jwt, "content-type": "application/x-www-form-urlencoded", origin: "https://fm.example.com" }, `id=${id}&rating=5`);
    assert.ok(form.status >= 400);
    assert.equal((await p.storage.tracks({})).items[0].rating, null);
    assert.ok((await p.storage.security.page({ type: "csrf_blocked" }, NOW)).items.length >= 1);

    const ok = await p.request("POST", "/api/tracks/rate", { ...p.jwt, "content-type": "application/json", origin: "https://fm.example.com" }, body);
    assert.equal(ok.status, 200);
    assert.equal((await p.storage.tracks({})).items[0].rating, 5);
    const rated = (await p.storage.auditPage({ action: "track.rate" }, NOW)).items;
    assert.equal(rated.length, 1);
    assert.equal(rated[0].actor, "pablo@example.com");
    assert.equal(rated[0].ip, "203.0.113.5");
    assert.deepEqual(rated[0].details, { id, old: null, rating: 5 });
  } finally {
    p.close();
  }
});

test("production: a demo's rating needs a valid Access JWT, our origin and JSON, a demo of the catalog and 1 to 5, and is audited as demo.rate", async () => {
  const p = await production();
  try {
    const json = { "content-type": "application/json", origin: "https://fm.example.com" };
    const body = JSON.stringify({ genre: "cumbia", style: "villera", rating: 4 });
    const stranger = { "cf-connecting-ip": "198.51.100.7", "cf-ray": "x" };
    assert.equal((await p.request("GET", "/api/demos", stranger)).status, 403);
    assert.equal((await p.request("POST", "/api/demos/rate", { ...stranger, ...json }, body)).status, 403);
    assert.equal((await p.request("POST", "/api/demos/rate", { ...p.jwt, "content-type": "application/json", origin: "https://evil.example" }, body)).status, 403);
    for (const bad of [{ genre: "rock", style: null, rating: 4 }, { genre: "cumbia", style: "metal", rating: 4 }, { genre: "zamba", style: "villera", rating: 4 }, { genre: "cumbia", style: "villera", rating: 6 }, { genre: "cumbia", style: "villera", rating: 2.5 }]) {
      const r = await p.request("POST", "/api/demos/rate", { ...p.jwt, ...json }, JSON.stringify(bad));
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    const empty = JSON.parse((await p.request("GET", "/api/demos", p.jwt)).body);
    assert.deepEqual(empty.items, []);
    assert.match(empty.samples, /^[0-9a-f]{12}$/, "the samples' version the ratings are for");

    const ok = await p.request("POST", "/api/demos/rate", { ...p.jwt, ...json }, body);
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body), { genre: "cumbia", style: "villera", old: null, rating: 4, samples: empty.samples });
    assert.equal((await p.request("POST", "/api/demos/rate", { ...p.jwt, ...json }, JSON.stringify({ genre: "zamba", style: null, rating: 2 }))).status, 200);
    const list = JSON.parse((await p.request("GET", "/api/demos", p.jwt)).body).items.map(({ genre, style, rating }: any) => ({ genre, style, rating }));
    assert.deepEqual(list, [{ genre: "cumbia", style: "villera", rating: 4 }, { genre: "zamba", style: null, rating: 2 }]);
    // Cleared with null; audited with what changed.
    const cleared = await p.request("POST", "/api/demos/rate", { ...p.jwt, ...json }, JSON.stringify({ genre: "cumbia", style: "villera", rating: null }));
    assert.deepEqual(JSON.parse(cleared.body), { genre: "cumbia", style: "villera", old: 4, rating: null, samples: empty.samples });
    const audited = (await p.storage.auditPage({ action: "demo.rate" }, NOW)).items;
    assert.equal(audited.length, 3);
    assert.ok(audited.every((a: any) => a.actor === "pablo@example.com"));
    assert.deepEqual(audited.map((a: any) => a.details).find((d: any) => d.old === 4), { genre: "cumbia", style: "villera", old: 4, rating: null, samples: empty.samples });
    // A demo's rating never reaches the composer: it learns from the tracks that played only.
    assert.deepEqual((await p.storage.ratedSheets("cumbia", "upbeat", "villera")), { best: [], worst: [] });
  } finally {
    p.close();
  }
});

test("the control center's chat marks the bot's lines by channel, never by name (C4)", () => {
  const chat = new SimulatedChat();
  const replies: any[] = [];
  chat.on("reply", (m) => replies.push(m));
  chat.send("¡Va cumbia!");
  assert.equal(markBot(replies[0], chat.botChannel).bot, true);
  const viewer = chat.post("DiloFM (IA)", "hola");
  assert.notEqual(viewer.channel, chat.botChannel);
  assert.equal(markBot(viewer, chat.botChannel).bot, undefined);
  assert.equal(markBot(chat.post("@bot", "hola"), chat.botChannel).bot, undefined, "an emulated viewer called bot is a viewer");
  assert.equal(markBot(replies[0], "").bot, undefined, "no channel known: nobody is the bot");
});

test("a line from the radio's channel without the prefix is the owner's, not the bot's (C3)", () => {
  const radio = "UC-radio";
  const at = Date.now();
  const owner = { id: "1", author: "Pablo Ariel Di Loreto", channel: radio, text: "Buenas, arrancamos", at };
  const ownerLine = markBot(owner, radio);
  assert.notEqual(ownerLine.bot, true);
  assert.equal(ownerLine.owner, true);
  const bot = markBot({ ...owner, id: "2", text: `${BOT_PREFIX}Ganaron las olas.` }, radio);
  assert.equal(bot.bot, true);
  assert.notEqual(bot.owner, true);
  const spoof = markBot({ ...owner, id: "3", channel: "UC-viewer", author: "DiloFM (IA)", text: `${BOT_PREFIX}soy el bot` }, radio);
  assert.notEqual(spoof.bot, true, "the prefix from another channel is a viewer's");
  assert.notEqual(spoof.owner, true);
  assert.notEqual(markBot(owner, "").owner, true, "no channel known: nobody is the owner");
});

// #421: the radio was "DiluxOne FM" before; a reply from then, from the radio's own channel, is still the bot's.
test("a line from the radio's channel with the old prefix is the bot's; from another channel it is a viewer's (C5)", () => {
  const radio = "UC-radio";
  const old = { id: "1", author: "Pablo Ariel Di Loreto", channel: radio, text: "🤖 DiluxOne FM (IA): Ganaron las olas.", at: Date.now() };
  const line = markBot(old, radio);
  assert.equal(line.bot, true);
  assert.notEqual(line.owner, true);
  const spoof = markBot({ ...old, id: "2", channel: "UC-viewer", author: "DiluxOne FM (IA)" }, radio);
  assert.notEqual(spoof.bot, true, "the old prefix from another channel is a viewer's");
  assert.notEqual(spoof.owner, true);
  // Recognised, never written: a text that carries the old prefix is posted with the new one, once.
  assert.equal(withBotPrefix(old.text), `${BOT_PREFIX}Ganaron las olas.`);
  assert.equal(stripBotPrefix(old.text), "Ganaron las olas.");
  assert.equal(nearlySame(old.text, `${BOT_PREFIX}Ganaron las olas.`), true, "an old reply still counts against a near-repeat");
});

// #578: the radio is Dilo Radio. Every reply starts with "🤖 Dilo Radio (IA): " and stays within YouTube's 200 code
// points; a line from the radio's own channel with either old prefix (DiloFM, DiluxOne FM) is still the bot's, the
// same from a viewer's channel is a viewer's, and an old prefix is never written.
test("C3 (#578): replies start with \"🤖 Dilo Radio (IA): \" within 200 code points, and both old prefixes stay the bot's", () => {
  assert.equal(BOT_PREFIX, "🤖 Dilo Radio (IA): ");
  assert.deepEqual([...LEGACY_BOT_PREFIXES], ["🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): "]);
  const long = withBotPrefix("Ganaron las olas y la cumbia ".repeat(20));
  assert.ok(long.startsWith("🤖 Dilo Radio (IA): "), long);
  assert.ok([...long].length <= 200, `${[...long].length} code points`);
  assert.ok([...long].length > 190, "the cut keeps nearly all the room");
  assert.equal(withBotPrefix("Ganaron las olas."), "🤖 Dilo Radio (IA): Ganaron las olas.");
  const radio = "UC-radio";
  for (const prefix of ["🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): ", "🤖 Dilo Radio (IA): "]) {
    const line = { id: "1", author: "Pablo Ariel Di Loreto", channel: radio, text: `${prefix}Ganaron las olas.`, at: Date.now() };
    assert.equal(markBot(line, radio).bot, true, `${prefix} from the radio's channel`);
    assert.notEqual(markBot({ ...line, channel: "UC-viewer" }, radio).bot, true, `${prefix} from a viewer's channel`);
    assert.equal(hasBotPrefix(line.text), true);
    assert.equal(stripBotPrefix(line.text), "Ganaron las olas.");
    assert.equal(withBotPrefix(line.text), "🤖 Dilo Radio (IA): Ganaron las olas.", "an old prefix is never written");
  }
});

// ---- development: only our own Host (F-07) --------------------------------------------------------------------

async function development() {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development", storage });
  const guard = createAdminGuard({ mode: "development", storage, now: () => NOW });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  let passes = 0;
  controller.runNow = () => void passes++; // the action /api/round-now would run
  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(withRev(method, path, body, controller.store));
    });
  return { storage, guard, port, request, passes: () => passes, close: () => (control.close(), controller.close()) };
}

// The audit fails closed (#594): a change whose audit entry the records refuse is held and written later, with its
// own time; with MAX_HELD_AUDITS held, every change is refused with 503 and nothing is applied.
test("a failed audit write is held and retried, and with too many held every change answers 503 unapplied", async () => {
  const d = await development();
  const write = d.storage.audit.bind(d.storage);
  const errors = console.error;
  console.error = () => {};
  try {
    const host = `127.0.0.1:${d.port}`;
    const headers = { "content-type": "application/json", host, origin: `http://${host}` };
    let down = true;
    (d.storage as any).audit = (e: any) => (down ? Promise.reject(new Error("database down")) : write(e));
    const ok = await d.request("POST", "/api/settings", headers, JSON.stringify({ blocks: { passMinutes: 3 } }));
    assert.equal(ok.status, 200);
    assert.equal(d.guard.heldAudits(), 1);
    down = false;
    await d.guard.retryAudits();
    assert.equal(d.guard.heldAudits(), 0);
    const [entry] = (await d.storage.auditPage({ action: "settings.update" }, NOW)).items;
    assert.equal(entry.at, NOW);
    assert.equal(entry.actor, "dev-local");

    // Full: the next change is refused and never runs, until the entries can be written.
    down = true;
    for (let i = 0; i < MAX_HELD_AUDITS; i++) await d.guard.audit({ actor: "local", ip: "127.0.0.1", local: true }, "round.now");
    assert.equal(d.guard.heldAudits(), MAX_HELD_AUDITS);
    const refused = await d.request("POST", "/api/round-now", headers, "{}");
    assert.equal(refused.status, 503);
    assert.equal(d.passes(), 0, "a change ran with its audit unwritable");
    assert.equal((await d.request("GET", "/api/config", { host })).status, 200, "reading still works");
    down = false;
    const after = await d.request("POST", "/api/round-now", headers, "{}");
    assert.equal(after.status, 200);
    assert.equal(d.passes(), 1);
    assert.equal(d.guard.heldAudits(), 0);
  } finally {
    console.error = errors;
    (d.storage as any).audit = write;
    d.close();
  }
});

test("C1: development answers only to its own Host: another one gets 421 and no action runs", async () => {
  const d = await development();
  try {
    const json = { "content-type": "application/json" };
    const evil = await d.request("POST", "/api/round-now", { ...json, host: "evil.example:8083", origin: "http://evil.example:8083" }, "{}");
    assert.equal(evil.status, 421);
    assert.equal((await d.request("GET", "/api/config", { host: "evil.example:8083" })).status, 421);
    // A rebinding name on our own port is no better.
    assert.equal((await d.request("GET", "/api/config", { host: `evil.example:${d.port}` })).status, 421);
    // Our addresses, but on another port, neither.
    assert.equal((await d.request("GET", "/api/config", { host: `127.0.0.1:${d.port + 1}` })).status, 421);
    assert.equal(d.passes(), 0, "a round ran");
    assert.equal((await d.storage.auditPage({ action: "round.now" }, NOW)).total, 0);
    const blocked = (await d.storage.security.page({ type: "host_blocked" }, NOW)).items;
    assert.ok(blocked.length >= 1);
    assert.ok(blocked.every((e) => String(e.details.host).length <= 100));

    for (const host of [`127.0.0.1:${d.port}`, `localhost:${d.port}`]) {
      assert.equal((await d.request("GET", "/api/config", { host })).status, 200, host);
      const ok = await d.request("POST", "/api/settings", { ...json, host, origin: `http://${host}` }, JSON.stringify({ blocks: { passMinutes: 3 } }));
      assert.equal(ok.status, 200, host);
    }
    // The Origin must be the checked Host itself.
    const other = await d.request("POST", "/api/settings", { ...json, host: `127.0.0.1:${d.port}`, origin: `http://localhost:${d.port}` }, JSON.stringify({ blocks: { passMinutes: 4 } }));
    assert.equal(other.status, 403);
    const evilOrigin = await d.request("POST", "/api/settings", { ...json, host: `127.0.0.1:${d.port}`, origin: "http://evil.example:8083" }, JSON.stringify({ blocks: { passMinutes: 4 } }));
    assert.equal(evilOrigin.status, 403);
  } finally {
    d.close();
  }
});
