// "Qué música suena" changes live (#569, C6): the change goes through the settings route (validated, audited with who
// made it), the track on air is replaced at once with the existing crossfade (at most 8 s for the switch, so it ends
// within 10 s), and the status says the source and the title on air: "library" or "composed".
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import { createAccessVerifier } from "../controller/access.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { startControlServer } from "../controller/control-server.ts";
import { SettingsStore } from "../controller/settings.ts";
import { UsageLog } from "../controller/usage.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { sourceRadio } from "./helpers/music-source-radio.mts";
import { withRev } from "./helpers/settings-rev.mts";

const require = createRequire(import.meta.url);
const sheets = require("../scene/sheet.js");
const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.now();
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "source-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign() {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

async function admin(t: { after: (fn: () => void) => void }, settings?: SettingsStore) {
  const radio = await sourceRadio(t, settings ? { settings } : {});
  const storage = await openTestStorage();
  const fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch, now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller: radio.controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  t.after(() => control.close());
  const port = (control.server.address() as { port: number }).port;
  const headers = { "cf-access-jwt-assertion": sign(), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
  const request = (method: string, url: string, body?: unknown) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(body === undefined ? undefined : JSON.stringify(withRev(method, url, body, radio.controller.store)));
    });
  const status = async () => JSON.parse((await request("GET", "/api/config")).body).health.musicSource;
  const audits = async () => (await storage.auditPage({ action: "settings.update" }, NOW + 60_000)).items;
  return { ...radio, request, status, audits };
}

test("C6: a bad source is refused with 400 and changes nothing; a good one is saved and audited with who made it", async (t) => {
  const p = await admin(t);
  const bad = await p.request("POST", "/api/settings", { library: { source: "radio" } });
  assert.equal(bad.status, 400);
  assert.match(bad.body, /library\.source/);
  assert.equal(p.settings.get().library.source, "library");
  assert.equal((await p.audits()).length, 0);
  const ok = await p.request("POST", "/api/settings", { library: { source: "live" } });
  assert.equal(ok.status, 200);
  assert.equal(p.settings.get().library.source, "live");
  const audit = (await p.audits())[0];
  assert.equal(audit.actor, "dilo@example.com");
  assert.deepEqual(audit.details.changed.library, { source: "live" });
});

test("C6: from library to live and back, the track on air is replaced within 10 s and the status follows", async (t) => {
  const p = await admin(t);
  const first = await p.status();
  assert.equal(first.setting, "library");
  assert.equal(first.playing, "library");
  assert.equal(first.title, p.of("library_track").at(-1).title, "the title on air");
  assert.equal(first.reason, null);

  // To live: a composed sheet from the generator (never Claude: a switch costs nothing) replaces the library track.
  const sheetsBefore = p.of("track_sheet").length;
  await p.request("POST", "/api/settings", { library: { source: "live" } });
  await p.clock.advance(1_000);
  assert.equal(p.of("track_sheet").length, sheetsBefore + 1, "a composed track went to the scene within 10 s");
  assert.equal(p.calls.at(-1)?.claude, false, "the generator wrote it");
  const live = await p.status();
  assert.deepEqual([live.setting, live.playing, live.reason], ["live", "composed", null]);
  assert.equal(live.title, p.of("track").at(-1).title);
  assert.equal(live.title, p.of("track_sheet").at(-1).sheet.title);

  // Back to library: a library track at once, its crossfade at most 8 s, so the switch ends within 10 s.
  const libraryBefore = p.of("library_track").length;
  await p.request("POST", "/api/settings", { library: { source: "library" } });
  await p.clock.advance(1_000);
  assert.equal(p.of("library_track").length, libraryBefore + 1);
  assert.ok(p.of("library_track").at(-1).crossfadeSeconds <= 8);
  const back = await p.status();
  assert.deepEqual([back.setting, back.playing, back.title], ["library", "library", p.of("library_track").at(-1).title]);
});

test("C6: a long crossfade setting is cut to 8 s for the switch, and the next tracks keep it", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, library: { source: "live", crossfadeSeconds: 15 } } });
  const p = await admin(t, settings);
  assert.equal(p.of("library_track").length, 0);
  await p.request("POST", "/api/settings", { library: { source: "library" } });
  await p.clock.advance(1_000);
  const switched = p.of("library_track").at(-1);
  assert.equal(switched.crossfadeSeconds, 8);
  await p.clock.advance(200_000); // the next library track
  assert.equal(p.of("library_track").at(-1).crossfadeSeconds, 15);
});

test("C6: the scene's library voice gives way to a composed sheet within 8 s, whatever its crossfade", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { FM, withTone } = require("./helpers/music-sandbox.js");
  const stub = withTone();
  const self = globalThis as any;
  const savedAudio = self.self.Audio;
  self.self.Audio = class {
    src = "";
    crossOrigin: string | null = null;
    paused = true;
    constructor(src: string) {
      this.src = src;
    }
    addEventListener() {}
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute() {}
  };
  stub.Tone.getContext().createMediaElementSource = () => ({ connect() {}, disconnect() {} });
  try {
    const music = FM.music.create();
    await music.start();
    music.set({ genre: "pop", vibe: "upbeat", bpm: 100 });
    music.playLibrary({ id: "pop-arriba-01", title: "Pop arriba", gainDb: 0, crossfadeSeconds: 15, url: "http://127.0.0.1:8081/library/pop-arriba-01" });
    await new Promise((r) => setImmediate(r));
    const voice = stub.nodes.filter((n: any) => n.type === "Gain" && n.args[0] === 0 && n.connected.some((c: any) => c.type === "Meter")).at(-1);
    music.playSheet(sheets.generate({ genre: "pop", vibe: "upbeat", bpm: 100, minutes: 2, seed: 9 }));
    const out = voice.params.gain.events.filter((e: any[]) => e[0] === "linearRampTo").at(-1);
    assert.equal(out[1], 0, "the library voice fades out");
    assert.ok(out[2] <= 8, `over ${out[2]} s`);
  } finally {
    self.self.Audio = savedAudio;
  }
});
