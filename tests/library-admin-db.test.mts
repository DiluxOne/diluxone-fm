// Sala de escucha over the database-backed library (#596, C6): the control server lists, plays, approves and renames
// tracks whose rows are in the records' database and whose files are <sha256>.mp3, as before, and never sends a hex
// file name or a sha256 in any response. The real-browser flow is e2e/library.spec.ts.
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
import { UsageLog } from "../controller/usage.ts";
import { openTestLibrary, reopen } from "./helpers/library-db.mts";
import { libraryTrack, trackBytes } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";

const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.parse("2026-12-24T21:00:00-03:00");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "library-db-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign() {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}
const HEX = /[0-9a-f]{64}/i;

test("C6: Sala de escucha lists, plays, approves and renames database rows as before, and never sends a hex file name", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-admin-db-"));
  const storage = await openTestStorage();
  const tracks = [libraryTrack("cumbia-tranqui-01", { status: "pending" }), libraryTrack("cumbia-tranqui-02", { status: "pending" }), libraryTrack("rock-arriba-01", { status: "approved", rating: 4, name: "Brisa en la rambla" })];
  // The library on the records' own database, as the radio opens it.
  const library = await openTestLibrary(dir, tracks, { db: storage.db });
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage, library });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }), now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard, library });
  await new Promise((r) => control.server.once("listening", r));
  t.after(() => {
    control.close();
    controller.close();
    library.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = (control.server.address() as { port: number }).port;
  const headers = { "cf-access-jwt-assertion": sign(), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
  const bodies: string[] = [];
  const request = (method: string, url: string, body?: unknown) =>
    new Promise<{ status: number; body: Buffer; type: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          const out = { status: res.statusCode || 0, body: Buffer.concat(chunks), type: String(res.headers["content-type"] || "") };
          if (out.type.includes("json")) bodies.push(out.body.toString());
          resolve(out);
        });
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  const json = async (method: string, url: string, body?: unknown) => {
    const r = await request(method, url, body);
    return { status: r.status, data: JSON.parse(r.body.toString() || "{}") };
  };

  // Lists: every row with its friendly id, name, bucket and the station's status, by bucket.
  const list = await json("GET", "/api/library");
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.tracks.map((x: { id: string }) => x.id).sort(), ["cumbia-tranqui-01", "cumbia-tranqui-02", "rock-arriba-01"]);
  assert.equal(list.data.tracks.find((x: { id: string }) => x.id === "rock-arriba-01").name, "Brisa en la rambla");
  assert.deepEqual(list.data.summary["cumbia-tranqui"], { approved: 0, pending: 2, discarded: 0 });
  assert.equal(list.data.error, null);

  // Plays: a pending track's file, from its <sha256>.mp3, by its friendly id; a range too.
  const audio = await request("GET", "/api/library/cumbia-tranqui-01/audio");
  assert.equal(audio.status, 200);
  assert.equal(audio.type, "audio/mpeg");
  assert.deepEqual(audio.body, trackBytes("cumbia-tranqui-01"));
  assert.equal((await request("GET", `/api/library/${tracks[0].sha256}/audio`)).status, 404, "a hex name reaches nothing");

  // Approves: the station's row, read again from the database; the file is checked and it plays at once.
  const approved = await json("POST", "/api/library/approve", { id: "cumbia-tranqui-01" });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.status, "approved");
  assert.equal((await reopen(library)).get("cumbia-tranqui-01")?.status, "approved");
  assert.ok(library.resolve("cumbia-tranqui-01"));
  const batch = await json("POST", "/api/library/batch", { action: "approve", ids: ["cumbia-tranqui-02"] });
  assert.equal(batch.data.changed, 1);

  // Renames: the shared row's name, checked (a known artist or another track's name is refused).
  const renamed = await json("POST", "/api/library/rename", { id: "cumbia-tranqui-01", name: "Médanos al sol" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.name, "Médanos al sol");
  assert.equal((await reopen(library)).get("cumbia-tranqui-01")?.name, "Médanos al sol");
  assert.equal((await json("POST", "/api/library/rename", { id: "cumbia-tranqui-02", name: "brisa en la rambla" })).status, 400);

  // The listing after it all, and no sha256 or hex file name in any JSON response.
  const after = await json("GET", "/api/library");
  assert.deepEqual(after.data.summary["cumbia-tranqui"], { approved: 2, pending: 0, discarded: 0 });
  assert.equal(bodies.length, 6);
  for (const body of bodies) assert.doesNotMatch(body, HEX);
  for (const body of bodies) assert.doesNotMatch(body, /\.mp3|sha256/);
});
