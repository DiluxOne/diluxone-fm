// The music's creative controls and the composer model, set in Administración (production) and saved in
// settings.json: the next composed track uses them, every change is audited, and a bad value changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { createAccessVerifier } from "../controller/access.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import type { BrainConfig } from "../controller/brain.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { claudeComposer } from "../controller/composer.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { ENGINE_DEFAULTS } from "../controller/engine-settings.ts";
import { MUSIC_DEFAULTS, musicFromSettings } from "../controller/music-settings.ts";
import { UsageLog } from "../controller/usage.ts";
import { openTestStorage } from "./helpers/pg.mts";

const ROOT = path.join(import.meta.dirname, "..");
const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
const NOW = Date.parse("2026-11-24T21:00:00-03:00");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "music-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign() {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

async function production() {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch, now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const headers = { "cf-access-jwt-assertion": sign(), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
  const request = (method: string, url: string, body?: unknown) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  const post = (body: unknown) => request("POST", "/api/settings", body);
  const get = async (url: string) => JSON.parse((await request("GET", url)).body);
  // A tick lets an audit written on the response's "finish" land before the page is read.
  const audits = async () => {
    await new Promise((r) => setImmediate(r));
    return (await storage.auditPage({ action: "settings.update" }, NOW)).items;
  };
  const close = async () => {
    control.close();
    controller.close();
    await controller.flushRecords();
    await storage.close();
  };
  return { storage, controller, post, get, audits, close };
}

test("C1: an admin's music settings are saved, audited with who, and the next composed track uses them", async () => {
  const p = await production();
  try {
    // A settings file without the section composes as before.
    assert.deepEqual(musicFromSettings(p.controller.store.get().music), MUSIC_DEFAULTS);

    const music = { creativity: 0.8, repetition: 0.3, complexity: 0.9, model: "sonnet" };
    const saved = await p.post({ music });
    assert.equal(saved.status, 200, saved.body);
    assert.deepEqual(JSON.parse(saved.body).settings.music, { ...music, repertoire: MUSIC_DEFAULTS.repertoire });

    // As control.ts wires it: read on every call, so no restart is needed.
    const settings = () => musicFromSettings(p.controller.store.get().music);
    assert.deepEqual(settings(), { ...MUSIC_DEFAULTS, ...music });

    // The composer's engine config asks for Sonnet, and the track's controls are the saved ones.
    const configs: BrainConfig[] = [];
    const inputs: any[] = [];
    const composer = claudeComposer(ROOT, settings, () => ({ ...ENGINE_DEFAULTS, engine: "api", billing: "api" }), "production", undefined, {
      env: { ANTHROPIC_API_KEY: "test-key" },
      make: (c) => (configs.push(c), async (input: any) => (inputs.push(input), { ok: false as const, error: "fake", usageLimit: false, durationMs: 0 })),
    });
    await composer.compose({ genre: "jazz", vibe: "night", bpm: 80 });
    assert.equal(configs.at(-1)!.model, "sonnet");
    assert.equal(inputs[0].controls.creativity, 0.8);
    assert.equal(inputs[0].controls.repetition, 0.3);
    assert.equal(inputs[0].controls.complexity, 0.9);

    const audit = (await p.audits())[0];
    assert.equal(audit.actor, "dilo@example.com");
    assert.deepEqual(audit.details.changed.music, music);

    // The repertoire (#333): a partial change saved through the same route, audited with its details, read live.
    const rep = await p.post({ music: { repertoire: { mode: "unavailable", windowHours: 8 } } });
    assert.equal(rep.status, 200, rep.body);
    assert.deepEqual(settings().repertoire, { mode: "unavailable", share: 0, minRating: 4, windowHours: 8 });
    assert.deepEqual((await p.audits())[0].details.changed.music.repertoire, { mode: "unavailable", windowHours: 8 });
    const bad = await p.post({ music: { repertoire: { mode: "always" } } });
    assert.equal(bad.status, 400);
    assert.match(JSON.parse(bad.body).error, /music\.repertoire\.mode/);
  } finally {
    await p.close();
  }
});

test("C2: an invalid music value is refused with 400, and neither the settings nor the audit change", async () => {
  const p = await production();
  try {
    const before = p.controller.store.get();
    const audited = (await p.audits()).length;
    for (const music of [{ creativity: 2 }, { model: "opus" }, { complexity: "high" }, { creativity: 0.9, model: "opus" }]) {
      const r = await p.post({ music });
      assert.equal(r.status, 400, JSON.stringify(music));
      assert.match(JSON.parse(r.body).error, /music\./);
    }
    assert.deepEqual(p.controller.store.get(), before);
    assert.equal((await p.audits()).length, audited);
    assert.deepEqual(musicFromSettings(p.controller.store.get().music), MUSIC_DEFAULTS);
  } finally {
    await p.close();
  }
});

test("C3: the state's usage carries today's composer calls (count and cost) for Inicio's average per track", async () => {
  const p = await production();
  try {
    // A model with no price keeps its recorded cost, as in the Costs view (callCost).
    const call = (at: number, kind: string, costUsd: number, more: Record<string, unknown> = {}) =>
      p.storage.recordCall({ at, kind, model: "no-price-model", engine: "api", billing: "api", durationMs: 9000, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd, ok: true, usageLimit: false, ...more } as any);
    const now = Date.now();
    assert.deepEqual(await p.storage.composerToday(now), { tracks: 0, costUsd: 0 });
    for (const cost of [0.01, 0.012, 0.008]) await call(now, "composer", cost);
    await call(now, "round", 0.5); // a round is not a track
    await call(now - 86_400_000 * 2, "composer", 1); // nor is a track of another day
    await call(now, "composer", 0, { ok: false }); // nor is a failed call (the generator wrote that sheet)
    const today = await p.storage.composerToday(now);
    assert.equal(today.tracks, 3);
    assert.ok(Math.abs(today.costUsd - 0.03) < 1e-9);
    // Served with the daily summary, which Inicio reads.
    const usage = await p.get("/api/usage");
    assert.equal(usage.composerToday.tracks, 3);
    assert.ok(Math.abs(usage.composerToday.costUsd - 0.03) < 1e-9);
  } finally {
    await p.close();
  }
});

test("C3: the composer's cost today is the Costs view's figure (callCost reprices from the pricing table)", async () => {
  const { callCost } = await import("../controller/costs.ts");
  const p = await production();
  try {
    const now = Date.now();
    const row = { at: now, kind: "composer", model: "claude-sonnet-5-5", engine: "api", billing: "api", durationMs: 9000, inputTokens: 20_000, outputTokens: 4_000, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 9, ok: true, usageLimit: false };
    await p.storage.recordCall(row as any);
    const today = await p.storage.composerToday(now);
    assert.equal(today.tracks, 1);
    assert.notEqual(callCost(row as any), 9); // the model has a price, so the recorded figure is not the one shown
    assert.ok(Math.abs(today.costUsd - callCost(row as any)) < 1e-9);
  } finally {
    await p.close();
  }
});

// Development (the maintainer's option A): the Laboratorio's music settings start from the saved Administración
// section and are re-based when it changes; the Música tab may still override them for the session.
test("development: the Laboratorio's music re-bases on a saved music change and keeps its own overrides otherwise", async () => {
  const { rebaseMusic } = await import("../controller/music-settings.ts");
  const saved = { creativity: 0.7, repetition: 0.4, complexity: 0.6, model: "sonnet" as const };
  const start = musicFromSettings(saved);
  // The Música tab overrides the creativity and a switch Administración does not tune.
  const lab = { ...start, creativity: 0.2, surprises: !start.surprises };
  // Another settings change (the music section the same) keeps the session's overrides.
  assert.deepEqual(rebaseMusic(lab, saved, { ...saved }), lab);
  // A saved music change re-bases the admin keys and keeps the Laboratorio's other switches.
  const next = { ...saved, creativity: 0.9, model: "haiku" as const };
  const rebased = rebaseMusic(lab, saved, next);
  assert.equal(rebased.creativity, 0.9);
  assert.equal(rebased.model, "haiku");
  assert.equal(rebased.repetition, 0.4);
  assert.equal(rebased.surprises, lab.surprises);
  // A file with no music section loads as the defaults.
  const { ADMIN_MUSIC_DEFAULTS } = await import("../controller/music-settings.ts");
  assert.deepEqual(rebaseMusic(lab, saved, undefined), { ...lab, ...ADMIN_MUSIC_DEFAULTS });
  // The repertoire is an object: compared by value, a copy changes nothing and a new mode re-bases (#333).
  const withRep = { ...saved, repertoire: { mode: "off" as const, share: 0, minRating: 4, windowHours: 6 } };
  assert.deepEqual(rebaseMusic(lab, withRep, { ...withRep, repertoire: { ...withRep.repertoire } }), lab);
  assert.equal(rebaseMusic(lab, withRep, { ...withRep, repertoire: { ...withRep.repertoire, mode: "unavailable" } }).repertoire.mode, "unavailable");
});
