// Bulk curation of the library (#493): one POST /api/library/batch approves, discards or sends back to pending a
// list of tracks, behind the admin guard (Access JWT, CSRF, JSON only, rate limits), all or nothing, each changed
// track audited as its own library.approve|discard|pending entry with who made it. POST /api/library/pending sends
// one track back. e2e/library.spec.ts drives the page's bulk bar in a real browser.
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
import { Library, eligibleGenres, libraryBucket } from "../controller/library.ts";
import { UsageLog } from "../controller/usage.ts";
import { libraryTrack, libraryTracks, writeLibrary } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";

const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.parse("2026-12-17T21:00:00-03:00");
const ORIGIN = "https://fm.example.com";
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "library-batch-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign() {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

type Track = ReturnType<typeof libraryTrack>;

async function production(t: { after: (fn: () => void | Promise<void>) => void }, tracks: Track[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-batch-"));
  writeLibrary(dir, tracks);
  const library = new Library({ dir });
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch, now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: ORIGIN, rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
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
  const signed: Record<string, string> = { "cf-access-jwt-assertion": sign(), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: ORIGIN };
  const request = (method: string, url: string, body?: unknown, headers: Record<string, string> = signed) =>
    new Promise<{ status: number; body: Buffer }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
      });
      req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
    });
  const post = async (url: string, body: unknown, headers?: Record<string, string>) => {
    const r = await request("POST", url, body, headers);
    let parsed: any = {};
    try {
      parsed = JSON.parse(r.body.toString() || "{}");
    } catch {}
    return { status: r.status, body: parsed };
  };
  // The per-route audit runs on the response's "finish": a tick lets it land before the page is read.
  const audits = async (action: string) => {
    await new Promise((r) => setImmediate(r));
    return storage.auditPage({ action, pageSize: 200 } as any, NOW);
  };
  const manifestText = () => fs.readFileSync(path.join(dir, "library.json"), "utf8");
  const onDisk = () => JSON.parse(manifestText()).tracks as { id: string; status: string }[];
  return { dir, library, storage, request, post, audits, manifestText, onDisk, signed };
}

test("C3 #493: one batch request approves 90 pending tracks, answers the new listing and summary, and audits 90 entries with who", async (t) => {
  const tracks = libraryTracks(90);
  const p = await production(t, tracks);
  const ids = tracks.map((x) => x.id);
  const r = await p.post("/api/library/batch", { action: "approve", ids });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.changed, 90);
  assert.equal(r.body.unchanged, 0);
  assert.equal(r.body.tracks.length, 90);
  assert.ok(r.body.tracks.every((x: { status: string }) => x.status === "approved"));
  assert.deepEqual(r.body.summary, {
    "cumbia-tranqui": { approved: 30, pending: 0, discarded: 0 },
    "rock-arriba": { approved: 30, pending: 0, discarded: 0 },
    "reggae-de-noche": { approved: 30, pending: 0, discarded: 0 },
  });
  // The answer is the same listing GET /api/library gives: no prompt, no file path.
  assert.doesNotMatch(JSON.stringify(r.body), /instrumental test track|\.mp3/);
  assert.ok(p.onDisk().every((x) => x.status === "approved"));

  const page = await p.audits("library.approve");
  assert.equal(page.total, 90);
  assert.ok(page.items.every((a: { actor: string }) => a.actor === "dilo@example.com"));
  const one = page.items.find((a: { target: string }) => a.target === "library rock-arriba-07");
  assert.deepEqual(one?.details, { id: "rock-arriba-07", old: "pending", status: "approved", batch: true });
  // The request itself adds no entry of its own.
  assert.equal((await p.audits("POST /api/library/batch")).total, 0);
});

test("C3 #493: a batch audits only the tracks whose status really changed", async (t) => {
  const p = await production(t, [libraryTrack("cumbia-tranqui-01", { status: "pending" }), libraryTrack("cumbia-tranqui-02", { status: "approved" })]);
  const r = await p.post("/api/library/batch", { action: "approve", ids: ["cumbia-tranqui-01", "cumbia-tranqui-02"] });
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, 1);
  assert.equal(r.body.unchanged, 1);
  assert.equal((await p.audits("library.approve")).total, 1);
});

test("C5 #493: an approved track sent back to pending, alone or in bulk, is pending on disk, audited library.pending and off the air", async (t) => {
  const p = await production(t, libraryTracks(6, { buckets: ["rock-arriba"], status: "approved" }));
  assert.equal(libraryBucket(p.library, "rock-arriba", 6)?.length, 6);
  assert.ok(eligibleGenres(p.library, "upbeat", 6).includes("rock"));

  const one = await p.post("/api/library/pending", { id: "rock-arriba-03" });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(one.body.status, "pending");
  assert.equal(p.onDisk().find((x) => x.id === "rock-arriba-03")?.status, "pending");
  const audited = await p.audits("library.pending");
  assert.equal(audited.total, 1);
  assert.equal(audited.items[0].actor, "dilo@example.com");
  assert.deepEqual(audited.items[0].details, { id: "rock-arriba-03", old: "approved", status: "pending" });
  // Five approved left, under minApproved: the bucket no longer plays and rock leaves the closed vote.
  assert.equal(libraryBucket(p.library, "rock-arriba", 6), null);
  assert.ok(!eligibleGenres(p.library, "upbeat", 6).includes("rock"));
  assert.equal((await p.audits("POST /api/library/pending")).total, 0);

  const many = await p.post("/api/library/batch", { action: "pending", ids: ["rock-arriba-01", "rock-arriba-02"] });
  assert.equal(many.status, 200, JSON.stringify(many.body));
  assert.equal(many.body.changed, 2);
  assert.deepEqual(many.body.summary["rock-arriba"], { approved: 3, pending: 3, discarded: 0 });
  for (const id of ["rock-arriba-01", "rock-arriba-02"]) assert.equal(p.onDisk().find((x) => x.id === id)?.status, "pending");
  assert.equal((await p.audits("library.pending")).total, 3);
  assert.equal(libraryBucket(p.library, "rock-arriba", 3)?.length, 3);
  assert.ok(!libraryBucket(p.library, "rock-arriba", 3)?.some((x) => ["rock-arriba-01", "rock-arriba-02", "rock-arriba-03"].includes(x.id)));
});

test("C5 #493: a discarded track goes back to pending too, and an unknown one is a 404 with nothing audited", async (t) => {
  const p = await production(t, [libraryTrack("cumbia-tranqui-01", { status: "discarded" })]);
  assert.equal((await p.post("/api/library/pending", { id: "cumbia-tranqui-01" })).body.status, "pending");
  assert.equal((await p.post("/api/library/pending", { id: "nope-tranqui-01" })).status, 404);
  assert.equal((await p.audits("library.pending")).total, 1);
});

test("C6 #493: the batch route refuses, with no change and nothing audited, without the guard's identity, without CSRF, and with bad ids or action", async (t) => {
  const p = await production(t, [libraryTrack("cumbia-tranqui-01", { status: "pending" }), libraryTrack("cumbia-tranqui-02", { status: "pending" })]);
  const before = p.manifestText();
  const good = { action: "approve", ids: ["cumbia-tranqui-01"] };
  const unchanged = async (label: string) => {
    assert.equal(p.manifestText(), before, `${label}: the manifest is byte-identical`);
    for (const action of ["library.approve", "library.discard", "library.pending", "POST /api/library/batch"]) assert.equal((await p.audits(action)).total, 0, `${label}: nothing audited as ${action}`);
  };

  // No Access JWT: the guard answers before the route.
  const { "cf-access-jwt-assertion": _, ...unsigned } = p.signed;
  const noJwt = await p.post("/api/library/batch", good, unsigned);
  assert.ok([401, 403].includes(noJwt.status), `no JWT: ${noJwt.status}`);
  await unchanged("no JWT");
  // CSRF: another origin, or a body that is not JSON.
  const crossOrigin = await p.post("/api/library/batch", good, { ...p.signed, origin: "https://evil.example" });
  assert.equal(crossOrigin.status, 403, `cross-origin: ${crossOrigin.status}`);
  await unchanged("cross-origin");
  const notJson = await p.post("/api/library/batch", JSON.stringify(good), { ...p.signed, "content-type": "text/plain" });
  assert.ok(notJson.status >= 400 && notJson.status < 500 && notJson.status !== 404, `not JSON: ${notJson.status}`);
  await unchanged("not JSON");

  const bad: [string, unknown, RegExp][] = [
    ["an unknown id", { action: "approve", ids: ["cumbia-tranqui-01", "nope-tranqui-01"] }, /no track nope-tranqui-01/],
    ["a duplicate id", { action: "approve", ids: ["cumbia-tranqui-01", "cumbia-tranqui-01"] }, /twice/],
    ["more ids than tracks", { action: "approve", ids: ["cumbia-tranqui-01", "cumbia-tranqui-02", "cumbia-tranqui-03"] }, /more than the library holds/],
    ["an empty list", { action: "approve", ids: [] }, /non-empty/],
    ["no list", { action: "approve" }, /non-empty/],
    ["a malformed id", { action: "approve", ids: ["../library"] }, /non-empty list of track ids/],
    ["an id that is not a string", { action: "approve", ids: [7] }, /non-empty list of track ids/],
    ["an unknown action", { action: "delete", ids: ["cumbia-tranqui-01"] }, /approve, discard or pending/],
    ["no action", { ids: ["cumbia-tranqui-01"] }, /approve, discard or pending/],
    ["an inherited key as action", { action: "toString", ids: ["cumbia-tranqui-01"] }, /approve, discard or pending/],
  ];
  for (const [label, body, reason] of bad) {
    const r = await p.post("/api/library/batch", body);
    assert.equal(r.status, 400, `${label}: ${r.status}`);
    assert.match(r.body.error, reason, label);
    await unchanged(label);
  }
});

test("C6 #493: setStatusMany is all or nothing: one unknown id among good ones writes nothing", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-batch-unit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(dir, libraryTracks(4));
  const library = new Library({ dir });
  const file = path.join(dir, "library.json");
  const before = fs.readFileSync(file, "utf8");
  assert.throws(() => library.setStatusMany(["cumbia-tranqui-01", "rock-arriba-01", "nope-tranqui-09"], "approved"), RangeError);
  assert.throws(() => library.setStatusMany(["cumbia-tranqui-01"], "gone" as never), RangeError);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.ok(!fs.existsSync(`${file}.lock`), "the lock is released");
  assert.ok(library.tracks().every((x) => x.status === "pending"));
  const changed = library.setStatusMany(["cumbia-tranqui-01", "rock-arriba-01"], "discarded");
  assert.deepEqual(changed.map((c) => [c.track.id, c.old, c.track.status]), [["cumbia-tranqui-01", "pending", "discarded"], ["rock-arriba-01", "pending", "discarded"]]);
});
