// Curation of the library (#485, C2): in Administración > Sala de escucha an admin approves, discards or rates a
// pending track; the manifest changes and each action is audited with who made it (library.approve,
// library.discard, library.rate). The page-only player reads a track (pending too) behind the admin guard. The E2E
// e2e/library.spec.ts drives the three buttons and the player in a real browser.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAccessVerifier } from "../controller/access.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { Library } from "../controller/library.ts";
import { UsageLog } from "../controller/usage.ts";
import { libraryTrack, writeLibrary } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";

const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.parse("2026-12-16T21:00:00-03:00");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "library-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign() {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

async function production(t: { after: (fn: () => void | Promise<void>) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-admin-"));
  writeLibrary(dir, [libraryTrack("cumbia-tranqui-01", { status: "pending" }), libraryTrack("cumbia-tranqui-02", { status: "pending" }), libraryTrack("rock-arriba-01", { status: "approved", rating: 4 })]);
  const library = new Library({ dir });
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch, now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard, library });
  await new Promise((r) => control.server.once("listening", r));
  t.after(async () => {
    control.close();
    controller.close();
    await controller.flushRecords();
    await storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = (control.server.address() as { port: number }).port;
  const signed = { "cf-access-jwt-assertion": sign(), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
  const request = (method: string, url: string, body?: unknown, headers: Record<string, string> = signed) =>
    new Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), headers: res.headers }));
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  const post = async (url: string, body: unknown) => {
    const r = await request("POST", url, body);
    return { status: r.status, body: JSON.parse(r.body.toString() || "{}") };
  };
  // The per-route audit runs on the response's "finish": a tick lets it land before the page is read.
  const audits = async (action: string) => {
    await new Promise((r) => setImmediate(r));
    return (await storage.auditPage({ action }, NOW)).items;
  };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, "library.json"), "utf8")).tracks as { id: string; status: string; rating: number | null }[];
  return { dir, library, request, post, audits, onDisk, signed };
}

test("C2: an admin approves, discards and rates a pending track: the manifest changes and each action is audited with who", async (t) => {
  const p = await production(t);

  const list = await p.request("GET", "/api/library");
  assert.equal(list.status, 200);
  const data = JSON.parse(list.body.toString());
  assert.deepEqual(data.summary["cumbia-tranqui"], { approved: 0, pending: 2, discarded: 0 });
  assert.deepEqual(data.summary["rock-arriba"], { approved: 1, pending: 0, discarded: 0 });
  assert.equal(data.minApproved, 6);
  const row = data.tracks.find((x: { id: string }) => x.id === "cumbia-tranqui-01");
  assert.equal(row.title, "Cumbia tranqui");
  assert.equal(row.bucket, "cumbia-tranqui");
  assert.equal(row.status, "pending");
  // The listing carries no prompt: the provenance stays in the manifest.
  assert.doesNotMatch(list.body.toString(), /instrumental test track/);

  const approved = await p.post("/api/library/approve", { id: "cumbia-tranqui-01" });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.status, "approved");
  assert.equal(p.onDisk().find((x) => x.id === "cumbia-tranqui-01")?.status, "approved");
  const a = await p.audits("library.approve");
  assert.equal(a.length, 1);
  assert.equal(a[0].actor, "dilo@example.com");
  assert.equal(a[0].target, "library cumbia-tranqui-01");
  assert.deepEqual(a[0].details, { id: "cumbia-tranqui-01", old: "pending", status: "approved" });

  const discarded = await p.post("/api/library/discard", { id: "cumbia-tranqui-02" });
  assert.equal(discarded.status, 200);
  assert.equal(p.onDisk().find((x) => x.id === "cumbia-tranqui-02")?.status, "discarded");
  // The discarded file stays on disk, and can be approved later.
  assert.ok(fs.existsSync(path.join(p.dir, "cumbia-tranqui", "cumbia-tranqui-02.mp3")));
  assert.equal((await p.audits("library.discard"))[0].actor, "dilo@example.com");

  const rated = await p.post("/api/library/rate", { id: "cumbia-tranqui-01", rating: 5 });
  assert.equal(rated.status, 200);
  assert.equal(p.onDisk().find((x) => x.id === "cumbia-tranqui-01")?.rating, 5);
  const r = await p.audits("library.rate");
  assert.equal(r[0].actor, "dilo@example.com");
  assert.deepEqual(r[0].details, { id: "cumbia-tranqui-01", old: null, rating: 5 });
  // null clears it.
  assert.equal((await p.post("/api/library/rate", { id: "cumbia-tranqui-01", rating: null })).body.rating, null);

  const again = await p.post("/api/library/approve", { id: "cumbia-tranqui-02" });
  assert.equal(again.body.status, "approved");
  assert.deepEqual(JSON.parse((await p.request("GET", "/api/library")).body.toString()).summary["cumbia-tranqui"], { approved: 2, pending: 0, discarded: 0 });
});

test("C2: a bad id or rating changes nothing and is not audited", async (t) => {
  const p = await production(t);
  const before = fs.readFileSync(path.join(p.dir, "library.json"), "utf8");
  assert.equal((await p.post("/api/library/approve", { id: "nope-tranqui-01" })).status, 404);
  assert.equal((await p.post("/api/library/approve", { id: "../library" })).status, 404);
  assert.equal((await p.post("/api/library/discard", {})).status, 404);
  assert.equal((await p.post("/api/library/rate", { id: "cumbia-tranqui-01", rating: 7 })).status, 400);
  assert.equal((await p.post("/api/library/rate", { id: "cumbia-tranqui-01", rating: "5" })).status, 400);
  assert.equal(fs.readFileSync(path.join(p.dir, "library.json"), "utf8"), before);
  for (const action of ["library.approve", "library.discard", "library.rate"]) assert.equal((await p.audits(action)).length, 0);
});

test("C2: the page-only player reads a pending track behind the guard, with ranges, and nothing outside the library", async (t) => {
  const p = await production(t);
  const file = fs.readFileSync(path.join(p.dir, "cumbia-tranqui", "cumbia-tranqui-01.mp3"));
  const whole = await p.request("GET", "/api/library/cumbia-tranqui-01/audio");
  assert.equal(whole.status, 200);
  assert.equal(whole.headers["content-type"], "audio/mpeg");
  assert.equal(whole.headers["accept-ranges"], "bytes");
  assert.deepEqual(whole.body, file);
  const part = await p.request("GET", "/api/library/cumbia-tranqui-01/audio", undefined, { ...p.signed, range: "bytes=4-99" });
  assert.equal(part.status, 206);
  assert.equal(part.headers["content-range"], `bytes 4-99/${file.length}`);
  assert.deepEqual(part.body, file.subarray(4, 100));
  assert.equal((await p.request("GET", "/api/library/cumbia-tranqui-01/audio", undefined, { ...p.signed, range: "bytes=999999-" })).status, 416);
  for (const bad of ["/api/library/nope-tranqui-01/audio", "/api/library/..%2Flibrary.json/audio", "/api/library/%2e%2e/audio"]) {
    assert.equal((await p.request("GET", bad)).status, 404, bad);
  }
  // Without the Access token, the guard answers first.
  const { "cf-access-jwt-assertion": _, ...unsigned } = p.signed;
  assert.notEqual((await p.request("GET", "/api/library/cumbia-tranqui-01/audio", undefined, unsigned)).status, 200);
});

test("C2: without a library the routes answer an empty list, and changes 404", async (t) => {
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development" });
  const control = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}) });
  await new Promise((r) => control.server.once("listening", r));
  t.after(() => (control.close(), controller.close()));
  const port = (control.server.address() as { port: number }).port;
  const res = await fetch(`http://127.0.0.1:${port}/api/library`);
  assert.deepEqual(await res.json(), { tracks: [], summary: {}, minApproved: 6, error: null });
  const post = await fetch(`http://127.0.0.1:${port}/api/library/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "cumbia-tranqui-01" }) });
  assert.equal(post.status, 404);
});

// ---- a track's own name (#501, C5) -----------------------------------------------------------------------------

test("C5: an admin names a track: the listing shows it, the manifest keeps it, and library.rename is audited with who, old and new", async (t) => {
  const p = await production(t);
  const listed = JSON.parse((await p.request("GET", "/api/library")).body.toString());
  assert.equal(listed.tracks.find((x: { id: string }) => x.id === "cumbia-tranqui-01").name, null);

  const named = await p.post("/api/library/rename", { id: "cumbia-tranqui-01", name: "  Brisa en la rambla " });
  assert.equal(named.status, 200);
  assert.equal(named.body.name, "Brisa en la rambla");
  assert.equal((p.onDisk().find((x) => x.id === "cumbia-tranqui-01") as { name?: string }).name, "Brisa en la rambla");
  let a = await p.audits("library.rename");
  assert.equal(a.length, 1);
  assert.equal(a[0].actor, "dilo@example.com");
  assert.equal(a[0].target, "library cumbia-tranqui-01");
  assert.deepEqual(a[0].details, { id: "cumbia-tranqui-01", old: null, name: "Brisa en la rambla" });

  const renamed = await p.post("/api/library/rename", { id: "cumbia-tranqui-01", name: "Médanos al sol" });
  assert.equal(renamed.status, 200);
  a = await p.audits("library.rename");
  assert.equal(a.length, 2);
  assert.ok(a.some((x) => JSON.stringify(x.details) === JSON.stringify({ id: "cumbia-tranqui-01", old: "Brisa en la rambla", name: "Médanos al sol" })));
  const row = JSON.parse((await p.request("GET", "/api/library")).body.toString()).tracks.find((x: { id: string }) => x.id === "cumbia-tranqui-01");
  assert.equal(row.name, "Médanos al sol");
  assert.equal(row.title, "Cumbia tranqui");
});

test("C5: an invalid or duplicate name answers the reason, changes nothing and is not audited", async (t) => {
  const p = await production(t);
  assert.equal((await p.post("/api/library/rename", { id: "cumbia-tranqui-01", name: "Médanos al sol" })).status, 200);
  const before = fs.readFileSync(path.join(p.dir, "library.json"), "utf8");
  const cases: [unknown, RegExp][] = [
    ["médanos AL SOL", /already/],
    ["x".repeat(41), /40/],
    ["", /empty/],
    ["Una de Soda Stereo", /names/],
    ["olas.com", /link/],
    ["Persiana americana", /names|song/],
    [null, /text/],
  ];
  for (const [name, reason] of cases) {
    const r = await p.post("/api/library/rename", { id: "cumbia-tranqui-02", name });
    assert.equal(r.status, 400, String(name));
    assert.match(r.body.error, reason, String(name));
  }
  assert.equal((await p.post("/api/library/rename", { id: "nope-tranqui-01", name: "Faro" })).status, 404);
  assert.equal(fs.readFileSync(path.join(p.dir, "library.json"), "utf8"), before);
  assert.equal((await p.audits("library.rename")).length, 1);
});
