// The vote announcements' settings (#518): each kind on or off, the reminder's minutes and the templates, validated
// with their reasons, audited through Administración's settings route and followed by the next announcement.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ANNOUNCEMENT_DEFAULTS, validateAnnouncements } from "../controller/announcements.ts";
import { BOT_PREFIX } from "../controller/chat.ts";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { radioWith } from "./helpers/vote-radio.mts";

const MIN = 60_000;
const START = Date.UTC(2026, 11, 18, 3, 13); // 00:13 in Argentina
const withAnnouncements = (patch: Record<string, unknown>) => validateSettings(mergeSettings(DEFAULTS, { announcements: patch } as any));
const errorsOf = (patch: Record<string, unknown>) => {
  const check = withAnnouncements(patch);
  return check.ok ? [] : check.errors;
};

test("C5: the defaults are valid and on, and a settings file without announcements loads them", () => {
  assert.deepEqual(validateAnnouncements(ANNOUNCEMENT_DEFAULTS), []);
  assert.deepEqual(DEFAULTS.announcements, ANNOUNCEMENT_DEFAULTS);
  for (const kind of ["opening", "reminder", "result"] as const) assert.equal(DEFAULTS.announcements[kind].enabled, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-announcements-"));
  try {
    const file = path.join(dir, "settings.json");
    const { announcements: _, ...older } = JSON.parse(JSON.stringify(DEFAULTS));
    fs.writeFileSync(file, JSON.stringify(older));
    assert.deepEqual(new SettingsStore({ file }).get().announcements, ANNOUNCEMENT_DEFAULTS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("C5: a template with a link, an artist or promotion is refused with its reason", () => {
  assert.match(errorsOf({ opening: { text: "Votá en www.ejemplo.com: {opciones}" } }).join("; "), /announcements\.opening\.text: contains a link/);
  assert.match(errorsOf({ result: { text: "Ganó {genero}, como Soda Stereo" } }).join("; "), /announcements\.result\.text: names /);
  assert.match(errorsOf({ reminder: { text: "Faltan {faltan} min, suscribite al canal" } }).join("; "), /announcements\.reminder\.text: promotes/);
  assert.match(errorsOf({ result: { tieText: "Empate: mirá dilofm punto com" } }).join("; "), /announcements\.result\.tieText: contains a link/);
});

test("C5: a template may use only its kind's placeholders, on one line, within the chat's length; the minutes stay in range", () => {
  assert.match(errorsOf({ opening: { text: "Votá {genero}" } }).join(";"), /announcements\.opening\.text: unknown placeholder \{genero\}/);
  assert.match(errorsOf({ opening: { text: "Votá\n{opciones}" } }).join(";"), /one line/);
  assert.match(errorsOf({ opening: { text: "" } }).join(";"), /announcements\.opening\.text: a text/);
  assert.match(errorsOf({ opening: { text: "Votá {opciones} }" } }).join(";"), /brace/);
  assert.match(errorsOf({ reminder: { text: `${"a".repeat(100)} {conteo} {opciones}` } }).join(";"), /too long/);
  assert.match(errorsOf({ reminder: { everyMinutes: 3 } }).join(";"), /announcements\.reminder\.everyMinutes: 0 \(never\) or whole minutes from 5 to 120/);
  assert.match(errorsOf({ reminder: { lastCallMinutes: -1 } }).join(";"), /announcements\.reminder\.lastCallMinutes/);
  assert.match(errorsOf({ result: { enabled: "yes" } }).join(";"), /announcements\.result\.enabled: true or false/);
  assert.deepEqual(errorsOf({ reminder: { everyMinutes: 0, lastCallMinutes: 0 } }), []);
  // Unknown keys are left behind by the merge, never stored.
  const merged = mergeSettings(DEFAULTS, { announcements: { opening: { text: "Votá {opciones}", extra: "x" } } } as any);
  assert.deepEqual(Object.keys(merged.announcements.opening).sort(), ["enabled", "text"]);
  assert.equal(validateAnnouncements(null)[0], "announcements: an object");
  assert.deepEqual(validateAnnouncements({ opening: 1, reminder: {}, result: [] }).slice(0, 1), ["announcements.opening: an object"]);
});

test("C5: the next announcement follows a change: a kind off, the reminder's minutes and an edited template", async (t) => {
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 }, announcements: { reminder: { everyMinutes: 10, lastCallMinutes: 0 } } } });
  const lines: string[] = [];
  const { chat, clock } = await radioWith(t, ["cumbia", "rock", "pop"], settings, { start: START, onReply: (text) => lines.push(text) });
  settings.update({ announcements: { reminder: { everyMinutes: 6 }, result: { enabled: false }, opening: { text: "¡A votar! {opciones}" } } });
  await clock.advance(13 * MIN);
  // Reminders every 6 minutes from the opening: at 6 and 12, not at 10.
  assert.deepEqual(lines.filter((l) => l.includes("Faltan")).map((l) => l.slice(BOT_PREFIX.length, BOT_PREFIX.length + 13)), ["Faltan 19 min", "Faltan 13 min"]);
  chat.post("@ana", "3"); // a vote, so the close has a result to tell
  await clock.advance(13 * MIN); // the close at 25 min: no result, and the next opening with the new text
  assert.ok(!lines.some((l) => l.includes("Ganó")), "the result is off");
  assert.equal(lines.at(-1), `${BOT_PREFIX}¡A votar! 1 Cumbia, 2 Rock o 3 Pop`);
  settings.update({ announcements: { reminder: { enabled: false } } });
  const before = lines.length;
  await clock.advance(20 * MIN);
  assert.equal(lines.length, before, "reminders off: none goes");
});

test("C5: through Administración's settings route a change is audited with who made it, and a refused template answers its reason", async () => {
  const crypto = await import("node:crypto");
  const http = await import("node:http");
  const { createAccessVerifier } = await import("../controller/access.ts");
  const { createAdminGuard } = await import("../controller/admin-guard.ts");
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startControlServer } = await import("../controller/control-server.ts");
  const { startController } = await import("../controller/controller.ts");
  const { openTestStorage } = await import("./helpers/pg.mts");
  const { withRev } = await import("./helpers/settings-rev.mts");
  const { UsageLog } = await import("../controller/usage.ts");
  const TEAM = "diluxone.cloudflareaccess.com";
  const AUD = "a1b2c3d4e5f6";
  const NOW = Date.parse("2026-12-18T00:13:00-03:00");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "an-key", alg: "RS256", use: "sig" };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const h = b64({ alg: "RS256", kid: "an-key", typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email: "dilo@example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 3600 });
  const jwt = `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;

  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }), now: () => NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const headers = { "cf-access-jwt-assertion": jwt, "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
  const post = (body: unknown) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: "/api/settings", method: "POST", headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(withRev("POST", "/api/settings", JSON.stringify(body), controller.store));
    });
  try {
    const refused = await post({ announcements: { opening: { text: "Votá en https://ejemplo.com {opciones}" } } });
    assert.equal(refused.status, 400);
    assert.match(JSON.parse(refused.body).error, /announcements\.opening\.text: contains a link/);
    assert.equal(controller.store.get().announcements.opening.text, ANNOUNCEMENT_DEFAULTS.opening.text, "nothing changed");
    const saved = await post({ announcements: { reminder: { everyMinutes: 15 }, result: { enabled: false } } });
    assert.equal(saved.status, 200, saved.body);
    assert.equal(controller.store.get().announcements.reminder.everyMinutes, 15);
    assert.equal(controller.store.get().announcements.result.enabled, false);
    const audit = (await storage.auditPage({ action: "settings.update" }, NOW)).items;
    assert.equal(audit.length, 1, "only the change that went through");
    assert.equal(audit[0].actor, "dilo@example.com");
    assert.equal(audit[0].target, "announcements");
    assert.deepEqual(audit[0].details.changed.announcements, { reminder: { everyMinutes: 15 }, result: { enabled: false } });
  } finally {
    control.close();
    controller.close();
  }
});
