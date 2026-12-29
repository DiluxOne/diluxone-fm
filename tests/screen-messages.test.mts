import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { SCREEN_LIMITS, screenMessageDefaults, shortenScreenText, validateScreenMessages, withBuiltIns, withoutRetired, type ScreenMessage } from "../controller/screen-messages.ts";
import { withRev } from "./helpers/settings-rev.mts";

const custom = (over: Partial<ScreenMessage> = {}): ScreenMessage => ({ id: "c1", kind: "custom", enabled: true, texts: ["Gracias por escuchar"], everySec: 600, showSec: 8, ...over });
const withItem = (item: ScreenMessage) => ({ items: [...screenMessageDefaults().items, item] });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-sm-")), "settings.json");

test("defaults: the AI disclosure is on, every 5 minutes, and does not name the vendor", () => {
  const d = screenMessageDefaults();
  assert.deepEqual(validateScreenMessages(d), []);
  assert.deepEqual(d.items.map((m) => m.id), ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"]);
  const ai = d.items[0];
  assert.equal(ai.texts[0], "Esta música es creada con inteligencia artificial en tiempo real");
  assert.equal(ai.enabled, true);
  assert.equal(ai.everySec, 300);
  assert.ok(!/anthropic|claude/i.test(ai.texts[0]));
  assert.ok(d.items[1].texts.length > 12, "the help tips are all there");
});

test("texts get the screen-text checks: no links, no promotion, no artists", () => {
  const bad = (text: string, reason: RegExp) => {
    const errors = validateScreenMessages(withItem(custom({ texts: [text] })));
    assert.ok(errors.some((e) => reason.test(e)), `${text}: ${errors.join("; ")}`);
  };
  bad("Mirá https://example.com", /link/);
  bad("Más en diluxone.com", /link/);
  bad("Suscribite al canal y dejá tu like", /promotes/);
  bad("Hoy suena Soda Stereo", /names/);
  assert.deepEqual(validateScreenMessages(withItem(custom({ texts: ["Gracias por escuchar"] }))), []);
});

test("text shape: length limit, no empty text, no line breaks, one text except for the tips", () => {
  const errors = (over: Partial<ScreenMessage>) => validateScreenMessages(withItem(custom(over)));
  assert.ok(errors({ texts: ["a".repeat(SCREEN_LIMITS.textMax + 1)] }).some((e) => /at most/.test(e)));
  assert.deepEqual(errors({ texts: ["a".repeat(SCREEN_LIMITS.textMax)] }), []);
  assert.ok(errors({ texts: [""] }).length);
  assert.ok(errors({ texts: ["   "] }).length);
  assert.ok(errors({ texts: ["dos\nlíneas"] }).length);
  assert.ok(errors({ texts: [" con espacios "] }).length);
  assert.ok(errors({ texts: ["uno", "dos"] }).some((e) => /one text/.test(e)));
  assert.ok(errors({ texts: [] }).length);
});

test("C2: a custom text is limited to what the band shows in two lines at its largest size, and that length is accepted", async () => {
  const { strip } = (await import("./helpers/strip-layout.js")).default;
  const { twoLines } = strip("xlarge");
  // The maintainer set the limit at 90 (#373) and kept it for #564's band, where two lines of ordinary text at its
  // largest size, 32px, hold about 100 characters (e2e/strip.spec.ts renders the worst cases).
  assert.equal(SCREEN_LIMITS.textMax, 90);
  assert.ok(SCREEN_LIMITS.textMax <= twoLines, `${SCREEN_LIMITS.textMax} fits two lines of ${twoLines}`);
  assert.equal(SCREEN_LIMITS.textMax % 10, 0, "a round number");
  const errors = (text: string) => validateScreenMessages(withItem(custom({ texts: [text] })));
  const sentence = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar esta noche, che";
  assert.deepEqual(errors(sentence.slice(0, SCREEN_LIMITS.textMax).trimEnd().padEnd(SCREEN_LIMITS.textMax, ".")), []);
  assert.ok(errors("a".repeat(SCREEN_LIMITS.textMax + 1)).some((e) => new RegExp(`at most ${SCREEN_LIMITS.textMax}`).test(e)));
});

test("timing: how often and how long, in whole seconds within range", () => {
  const errors = (over: Partial<ScreenMessage>) => validateScreenMessages(withItem(custom(over)));
  assert.deepEqual(errors({ everySec: 10, showSec: 3 }), []);
  assert.deepEqual(errors({ everySec: 86_400, showSec: 120 }), []);
  for (const bad of [{ everySec: 9 }, { everySec: 86_401 }, { everySec: 12.5 }, { showSec: 2 }, { showSec: 121 }, { showSec: "8" as any }, { enabled: "yes" as any }]) {
    assert.ok(errors(bad).length, JSON.stringify(bad));
  }
});

test("ids and built-ins: unique ids, built-ins keep their id and cannot be removed", () => {
  const d = screenMessageDefaults();
  assert.ok(validateScreenMessages({ items: [...d.items, custom({ id: "ai" })] }).length, "reserved id");
  assert.ok(validateScreenMessages({ items: [...d.items, custom(), custom()] }).some((e) => /repeated/.test(e)));
  assert.ok(validateScreenMessages(withItem(custom({ id: "Bad Id" }))).length);
  assert.ok(validateScreenMessages({ items: d.items.filter((m) => m.id !== "ai") }).some((e) => /cannot be removed/.test(e)));
  assert.ok(validateScreenMessages({ items: d.items.map((m) => (m.id === "nap" ? { ...m, id: "nap2" } : m)) }).length);
  assert.ok(validateScreenMessages({ items: Array.from({ length: SCREEN_LIMITS.itemsMax + 1 }, (_, i) => custom({ id: `c${i}` })) }).length);
  assert.ok(validateScreenMessages(null).length);
  // The tips rotate through up to textsMax lines.
  const tips = (n: number) => ({ items: d.items.map((m) => (m.id === "tips" ? { ...m, texts: Array.from({ length: n }, (_, i) => `Pedí en el chat: «que duerma ${i}»`) } : m)) });
  assert.deepEqual(validateScreenMessages(tips(SCREEN_LIMITS.textsMax)), []);
  assert.ok(validateScreenMessages(tips(SCREEN_LIMITS.textsMax + 1)).length);
});

test("the settings carry the section, and a settings file from before it gets the defaults", () => {
  assert.equal(validateSettings(DEFAULTS).ok, true);
  assert.deepEqual(DEFAULTS.screenMessages, screenMessageDefaults());
  const file = tmp();
  const { screenMessages: _gone, ...older } = JSON.parse(JSON.stringify(DEFAULTS));
  fs.writeFileSync(file, JSON.stringify(older));
  assert.deepEqual(new SettingsStore({ file }).get().screenMessages, screenMessageDefaults());
  assert.equal(validateSettings({ ...DEFAULTS, screenMessages: { items: [] } }).ok, false);
});

test("the store: edits, adds and deletes persist, announce the change and survive a restart", () => {
  const file = tmp();
  const store = new SettingsStore({ file });
  let changes = 0;
  store.on("change", () => changes++);
  const edited = screenMessageDefaults().items.map((m) => (m.id === "ai" ? { ...m, texts: ["Música hecha con IA, al instante"], everySec: 120, enabled: false } : m));
  store.update({ screenMessages: { items: [...edited, custom()] } });
  assert.equal(changes, 1);
  let again = new SettingsStore({ file }).get().screenMessages.items;
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply", "c1"]);
  assert.equal(again[0].texts[0], "Música hecha con IA, al instante");
  assert.equal(again[0].enabled, false);
  store.update({ screenMessages: { items: edited } }); // deleting the custom one
  again = new SettingsStore({ file }).get().screenMessages.items;
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"]);
  // Reset to the defaults.
  store.update({ screenMessages: screenMessageDefaults() });
  assert.deepEqual(store.get().screenMessages, screenMessageDefaults());
  assert.equal(changes, 3);
});

test("the store refuses a bad list and keeps the old one", () => {
  const store = new SettingsStore({});
  let changes = 0;
  store.on("change", () => changes++);
  assert.throws(() => store.update({ screenMessages: withItem(custom({ texts: ["Seguinos en https://youtube.com/x"] })) }), /link/);
  assert.equal(changes, 0);
  assert.deepEqual(store.get().screenMessages, screenMessageDefaults());
  // Other sections are untouched by a merge of this one.
  assert.deepEqual(mergeSettings(DEFAULTS, { rounds: { repliesPerDay: 5 } }).screenMessages, DEFAULTS.screenMessages);
});

test("the scene accepts the controller's list and drops a malformed one whole", async () => {
  const { default: messages } = await import("../scene/messages.js");
  const items = screenMessageDefaults().items;
  assert.deepEqual(messages.validate({ type: "messages", items })?.items.map((m: ScreenMessage) => m.id), ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"]);
  assert.equal(messages.validate({ type: "messages", items: [{ ...items[0], everySec: 1 }] }), null);
  assert.equal(messages.validate({ type: "messages", items: [{ ...items[0], texts: ["a".repeat(SCREEN_LIMITS.textMax + 1)] }] }), null);
  assert.equal(messages.validate({ type: "messages", items: "no" }), null);
});

// #373: the limit went from 110 to 90 characters. A text saved under the old limit is shortened on load, at a word
// boundary and with no ellipsis, so the settings file still loads; the change is recorded in the settings audit.
test("C1: a text over the limit is shortened at a word boundary, with no ellipsis", () => {
  const max = SCREEN_LIMITS.textMax;
  const long = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar esta noche";
  assert.ok(long.length > max);
  const short = shortenScreenText(long);
  assert.ok(short.length <= max, `${short.length}`);
  assert.ok(long.startsWith(short), "a prefix of the saved text");
  assert.equal(long[short.length], " ", "cut where a word ends");
  assert.ok(!/[…]|\.\.\.$/.test(short), "no ellipsis");
  assert.ok(!/[\s,;:·–-]$/.test(short), "no dangling separator");
  assert.equal(short, "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés");
  // A text within the limit is left alone, and one long word is cut at the limit.
  assert.equal(shortenScreenText("Gracias por escuchar"), "Gracias por escuchar");
  assert.equal(shortenScreenText("a".repeat(max)), "a".repeat(max));
  assert.equal(shortenScreenText("Saludos".padEnd(max + 20, "o")), "Saludos".padEnd(max, "o"));
});

test("C1: a settings file with a text saved under the old 110-character limit still loads, shortened and audited", () => {
  const file = tmp();
  const old = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar esta noche";
  const items = screenMessageDefaults().items.map((m) => (m.id === "ai" ? { ...m, texts: [`${old} ok`.slice(0, 110)] } : m));
  const saved = { ...JSON.parse(JSON.stringify(DEFAULTS)), rounds: { ...DEFAULTS.rounds, repliesPerDay: 7 }, screenMessages: { items: [...items, custom({ texts: [old] })] } };
  fs.writeFileSync(file, JSON.stringify(saved));
  const store = new SettingsStore({ file });
  const got = store.get();
  assert.equal(got.rounds.repliesPerDay, 7, "the rest of the file is kept");
  assert.equal(got.screenMessages.items[0].texts[0], shortenScreenText(`${old} ok`.slice(0, 110)));
  assert.equal(got.screenMessages.items.find((m) => m.id === "c1")?.texts[0], shortenScreenText(old));
  assert.ok(got.screenMessages.items.flatMap((m) => m.texts).every((t) => t.length <= SCREEN_LIMITS.textMax));
  // Written back, so the next start finds nothing to shorten.
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).screenMessages, got.screenMessages);
  assert.deepEqual(new SettingsStore({ file }).loadAudit(), []);
  // The audit entries, one per shortened text, with what it was and what it is.
  const audit = store.loadAudit();
  assert.equal(audit.length, 2);
  assert.deepEqual(audit.map((a) => [a.actor, a.action, a.target]), [
    ["system", "settings.shorten", "screenMessages"],
    ["system", "settings.shorten", "screenMessages"],
  ]);
  assert.deepEqual(audit[1].details, { id: "c1", index: 0, max: SCREEN_LIMITS.textMax, from: old, to: shortenScreenText(old) });
  // A file with nothing over the limit audits nothing.
  assert.deepEqual(new SettingsStore({}).loadAudit(), []);
});

// #437: the weather is a fixed line under the live pill, no longer a strip message (#435's weather kind is retired).
const WEATHER = { id: "weather", kind: "weather", enabled: true, texts: [], everySec: 240, showSec: 8 };

test("C5 (#437): the strip has no weather message, and a list that still sends one is refused", () => {
  assert.ok(!screenMessageDefaults().items.some((m) => m.id === "weather" || (m.kind as string) === "weather"));
  const errors = validateScreenMessages(withItem(WEATHER as any));
  assert.ok(errors.some((e) => /kind: ai, tips, nap, .* or custom/.test(e)), errors.join("; "));
  const store = new SettingsStore({});
  assert.throws(() => store.update({ screenMessages: withItem(WEATHER as any) }), /kind/);
  assert.deepEqual(store.get().screenMessages, screenMessageDefaults());
  // The id is no longer reserved: a custom message may take it.
  assert.deepEqual(validateScreenMessages(withItem(custom({ id: "weather" }))), []);
});

test("C5 (#437): withoutRetired drops only the weather kind's items, and leaves anything else as it is", () => {
  const items = [...screenMessageDefaults().items, WEATHER, custom({ id: "weather-2" })];
  const out = withoutRetired({ items });
  assert.deepEqual(out.dropped, ["weather"]);
  assert.deepEqual(out.value.items.map((m: ScreenMessage) => m.id), [...screenMessageDefaults().items.map((m) => m.id), "weather-2"]);
  assert.equal(items.length, screenMessageDefaults().items.length + 2, "the input is not changed");
  const kept = withItem(custom({ id: "weather" }));
  assert.deepEqual(withoutRetired(kept), { value: kept, dropped: [] }, "a custom item named weather stays");
  for (const odd of [undefined, null, {}, { items: "no" }]) assert.deepEqual(withoutRetired(odd), { value: odd, dropped: [] });
});

test("withBuiltIns: a list missing a built-in item gets it from the defaults, after its own", () => {
  const d = screenMessageDefaults().items;
  const older = { items: [d[0], d[1], custom()] };
  const out = withBuiltIns(older);
  const rest = ["nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"];
  assert.deepEqual(out.added, rest);
  assert.deepEqual(out.value.items.map((m: ScreenMessage) => m.id), ["ai", "tips", "c1", ...rest]);
  assert.deepEqual(withBuiltIns({ items: d }), { value: { items: d }, added: [] });
  assert.deepEqual(withBuiltIns(undefined), { value: undefined, added: [] });
});

test("withBuiltIns: a list full before #443's six activity kinds still loads with them added", () => {
  const d = screenMessageDefaults().items;
  // The old limit was 30 items with three built-in ones: 27 custom messages fit.
  const older = { items: [...d.slice(0, 3), ...Array.from({ length: 27 }, (_, i) => custom({ id: `c${i}` }))] };
  const out = withBuiltIns(older);
  assert.equal(out.added.length, 7, "#443's six activity kinds and #530's invitations");
  assert.deepEqual(validateScreenMessages(out.value), []);
  assert.ok(SCREEN_LIMITS.itemsMax >= d.length + 27, "the room for custom messages did not shrink");
});

// ---- #443 C7: an activity kind switched off in Mensajes en pantalla stops showing live, and the change is audited --

const ACTIVITY = ["playing", "vote", "howto", "greetings", "visits", "reply"];
const offOnly = (kind: string) => screenMessageDefaults().items.map((m) => (m.kind === kind ? { ...m, enabled: false } : m));

test("C7: every activity kind is a built-in item that can be switched off and timed, and only howto keeps texts", () => {
  const d = screenMessageDefaults().items;
  for (const kind of ACTIVITY) {
    const item = d.find((m) => m.kind === kind)!;
    assert.ok(item, kind);
    assert.equal(item.enabled, true, `${kind} is on by default`);
    assert.deepEqual(validateScreenMessages({ items: offOnly(kind) }), [], `${kind} off is valid`);
    assert.ok(validateScreenMessages({ items: d.filter((m) => m.kind !== kind) }).some((e) => /cannot be removed/.test(e)), `${kind} cannot be removed`);
    if (kind === "howto") assert.ok(item.texts.length > 1);
    else assert.ok(validateScreenMessages({ items: d.map((m) => (m.kind === kind ? { ...m, texts: ["un texto"] } : m)) }).some((e) => /texts: no text/.test(e)), `${kind} takes no text`);
  }
  // A greeting bubble stays at least 8 seconds at any setting (C3).
  assert.ok(validateScreenMessages({ items: d.map((m) => (m.kind === "greetings" ? { ...m, showSec: 7 } : m)) }).some((e) => /showSec/.test(e)));
  // The how-to texts pass the screen line's checks like any custom text.
  assert.ok(validateScreenMessages({ items: d.map((m) => (m.kind === "howto" ? { ...m, texts: ["Seguinos en www.ejemplo.com"] } : m)) }).length);
});

test("C7: a kind switched off stops showing on the strip at once, and never comes back while it is off", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const ticker = require("../scene/ticker.js");
  const T0 = 1_000_000;
  const vote = { closesAt: T0 + 3_600_000, endsAt: T0 + 3_700_000, fields: [{ field: "music.genre", values: [{ value: "cumbia", label: "cumbia", votes: 4 }] }] };
  for (const kind of ["playing", "vote", "howto", "visits", "reply"]) {
    const strip = ticker.createStrip({ start: T0 });
    strip.setMessages(screenMessageDefaults().items, T0);
    strip.playing("Suena: cumbia tranqui");
    strip.vote((now: number) => `Votación: cumbia 4 · cierra en ${Math.round((vote.closesAt - now) / 1000)}`, T0);
    const which = (c: any) => (c ? (c.kind === "tip" ? c.id : c.kind === "visit" ? "visits" : c.kind) : null);
    // On: it shows within a few minutes.
    let t = T0;
    let seen = false;
    for (; t < T0 + 300_000 && !seen; t += 1000) {
      if (kind === "visits" && t === T0 + 60_000) strip.visit("Estelita saluda al chat", t);
      if (kind === "reply" && t === T0 + 60_000) strip.reply(t);
      seen = which(strip.current(t)) === kind;
    }
    assert.ok(seen, `${kind} shows while on`);
    // Switched off while on screen: it goes now, and nothing of it shows for ten minutes.
    strip.setMessages(offOnly(kind), t);
    assert.notEqual(which(strip.current(t)), kind, `${kind} leaves at once`);
    for (let s = t; s < t + 600_000; s += 1000) {
      if (s % 60_000 === 0) (kind === "visits" ? strip.visit("Estelita saluda al chat", s) : kind === "reply" ? strip.reply(s) : null);
      assert.notEqual(which(strip.current(s)), kind, `${kind} at ${s - t} ms`);
    }
  }
});

test("C7: greetings switched off take the bubbles off at once and show no new one; on again, they come back", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const ticker = require("../scene/ticker.js");
  const T0 = 1_000_000;
  const g = ticker.createGreetings({ start: T0 });
  g.configure(screenMessageDefaults().items.find((m) => m.kind === "greetings"));
  g.feed([{ author: "@ana", text: "hola Estelita" }], T0);
  assert.equal(g.visible(T0).bubbles.length, 1);
  g.configure(offOnly("greetings").find((m) => m.kind === "greetings"));
  assert.equal(g.visible(T0 + 100).bubbles.length, 0);
  g.feed([{ author: "@leo", text: "buenas" }], T0 + 200);
  assert.equal(g.visible(T0 + 3000).bubbles.length, 0);
  g.configure(screenMessageDefaults().items.find((m) => m.kind === "greetings"));
  g.feed([{ author: "@leo", text: "buenas de nuevo" }], T0 + 4000);
  assert.equal(g.visible(T0 + 4000).bubbles.length, 1);
});

test("C7: through Administración's settings route, switching a kind off is audited with who did it and reaches the scene live", async () => {
  const crypto = await import("node:crypto");
  const http = await import("node:http");
  const { WebSocket } = await import("ws");
  const { createAccessVerifier } = await import("../controller/access.ts");
  const { createAdminGuard } = await import("../controller/admin-guard.ts");
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startControlServer } = await import("../controller/control-server.ts");
  const { startController } = await import("../controller/controller.ts");
  const { openTestStorage } = await import("./helpers/pg.mts");
  const { UsageLog } = await import("../controller/usage.ts");
  const TEAM = "diluxone.cloudflareaccess.com";
  const AUD = "a1b2c3d4e5f6";
  const NOW = Date.parse("2026-12-14T21:00:00-03:00");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "sm-key", alg: "RS256", use: "sig" };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const h = b64({ alg: "RS256", kid: "sm-key", typ: "JWT" });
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
      req.end(JSON.stringify(withRev("POST", "/api/settings", body, controller.store)));
    });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  try {
    const got: any[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data))));
    await new Promise((r) => ws.once("open", r));
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(got.some((m) => m.type === "messages" && m.items.find((i: ScreenMessage) => i.kind === "howto")?.enabled), "the scene starts with how-to on");
    got.length = 0;
    const saved = await post({ screenMessages: { items: offOnly("howto") } });
    assert.equal(saved.status, 200, saved.body);
    await new Promise((r) => setTimeout(r, 80));
    // Live: the scene gets the new list without a restart.
    const sent = got.filter((m) => m.type === "messages");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].items.find((i: ScreenMessage) => i.kind === "howto").enabled, false);
    assert.equal(controller.store.get().screenMessages.items.find((i) => i.kind === "howto")?.enabled, false);
    // Audited, with who made it and what changed.
    const audit = (await storage.auditPage({ action: "settings.update" }, NOW)).items;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, "dilo@example.com");
    assert.equal(audit[0].target, "screenMessages");
    assert.equal(audit[0].details.changed.screenMessages.items.find((i: ScreenMessage) => i.kind === "howto").enabled, false);
  } finally {
    ws.close();
    control.close();
    controller.close();
  }
});

// #530 C4: the invitations to greet are checked like every strip text, and their own timing has its ranges.
test("C4 (#530): an invitation with a link or its timing out of range is refused with the reason", () => {
  const d = screenMessageDefaults().items;
  const withInvite = (over: Partial<ScreenMessage>) => ({ items: d.map((m) => (m.kind === "invite" ? { ...m, ...over } : m)) });
  const reasons = (over: Partial<ScreenMessage>) => validateScreenMessages(withInvite(over)).join("; ");
  assert.deepEqual(validateScreenMessages({ items: d }), [], "the defaults are valid");
  assert.match(reasons({ texts: ["Mandá tus saludos en www.ejemplo.com"] }), /items\[\d+\]\.texts\[0\]: .*link/);
  assert.match(reasons({ texts: ["Saludá a Estelita", "Seguinos en https://youtube.com/x"] }), /texts\[1\]: .*link/);
  assert.match(reasons({ texts: [] }), /texts: 1 to 60 texts/);
  assert.match(reasons({ firstSec: 5 }), /firstSec: whole seconds from 10 to 3600/);
  assert.match(reasons({ firstSec: 3601 }), /firstSec/);
  assert.match(reasons({ quietSec: -1 }), /quietSec: whole seconds from 0 to 3600/);
  assert.match(reasons({ quietSec: 4000 }), /quietSec/);
  assert.match(reasons({ quietSec: 1.5 }), /quietSec/);
  assert.match(reasons({ firstSec: undefined }), /firstSec/);
  assert.match(reasons({ everySec: 5 }), /everySec: whole seconds from 10/);
  assert.deepEqual(validateScreenMessages(withInvite({ texts: ["Saludá a Estelita"], firstSec: 10, quietSec: 0, everySec: 60, showSec: 10 })), []);
  // Only the invitations carry that timing.
  assert.match(validateScreenMessages({ items: d.map((m) => (m.kind === "ai" ? { ...m, firstSec: 30 } : m)) }).join("; "), /firstSec: only the invite message has it/);

  // Through the store: refused with the reason, the stored list kept.
  const store = new SettingsStore({});
  assert.throws(() => store.update({ screenMessages: withInvite({ texts: ["Visitá www.ejemplo.com"] }) }), /link/);
  assert.throws(() => store.update({ screenMessages: withInvite({ quietSec: 99_999 }) }), /quietSec/);
  assert.deepEqual(store.get().screenMessages, screenMessageDefaults());
});

// #515 C7: the scene gets the vote panel's moments and the band's order in the same `messages` message, validated whole.
test("#515 C7: the messages scene message carries the panel's moments and the band's order, whole and valid or dropped", async () => {
  const messages = (await import("../scene/messages.js")).default;
  const d = screenMessageDefaults();
  const ok = messages.validate({ type: "messages", items: d.items, panel: { ...d.panel, moved: { enabled: false, sec: 45 } }, order: ["vote", "howto", "playing"] });
  assert.deepEqual(ok.panel.moved, { enabled: false, sec: 45 });
  assert.deepEqual(ok.order, ["vote", "howto", "playing"]);
  // An older controller sends neither: the scene keeps its defaults.
  assert.equal(messages.validate({ type: "messages", items: d.items }).panel, undefined);
  for (const bad of [
    { panel: { ...d.panel, moved: { enabled: true, sec: 4 } } },
    { panel: { ...d.panel, beforeClose: { enabled: true, sec: 9 } } },
    { panel: { open: d.panel.open } },
    { panel: { ...d.panel, extra: d.panel.open } },
    { panel: { ...d.panel, result: { enabled: "yes", sec: 15 } } },
    { order: ["vote", "playing"] },
    { order: ["vote", "vote", "howto"] },
  ]) assert.equal(messages.validate({ type: "messages", items: d.items, ...bad }), null, JSON.stringify(bad));
});

// #515 C7: the scene applies a new moment, the vote line's frequency and a band line's duration at once.
test("#515 C7: the overlay uses a moment's new seconds and the band's new order without a restart", async () => {
  const { loadBrowser } = (await import("./helpers/browser-module.js")).default;
  const { fakeDocument } = (await import("./helpers/fake-dom.js")).default;
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], { requestAnimationFrame: () => {}, setTimeout: () => {} });
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"]);
  const overlay = ctx.FM.overlay.create(doc);
  const T0 = 1_800_000_000_000;
  const options = [1, 2, 3].map((n) => ({ n, value: ["cumbia", "rock", "pop"][n - 1], label: ["Cumbia", "Rock", "Pop"][n - 1], votes: 0 }));
  const vote = (votes: number) => ({ type: "vote", endsAt: T0 + 30 * 60_000, closesAt: T0 + 25 * 60_000, fields: [{ field: "music.genre", onAir: { value: "lofi", label: "lofi" }, values: [] }], options: options.map((o, i) => (i ? o : { ...o, votes })), result: null, decidedAt: null });
  const d = screenMessageDefaults();
  overlay.messages(d.items, T0, { panel: { ...d.panel, open: { enabled: false, sec: 15 }, moved: { enabled: true, sec: 45 } }, order: d.order });
  overlay.vote(vote(0), T0);
  assert.ok(!doc.nodes.vote.classList.contains("on"), "the open moment is off");
  overlay.vote(vote(1), T0 + 60_000);
  overlay.update(T0 + 60_000 + 40_000, []);
  assert.ok(doc.nodes.vote.classList.contains("on"), "up 40 s after a vote: the moment's 45 s, not the default 20");
  overlay.update(T0 + 60_000 + 46_000, []);
  assert.ok(!doc.nodes.vote.classList.contains("on"));
});

// #564 C4: the band's size is a setting of Mensajes en pantalla, one of normal (24 px), large (28 px, the default) and
// extra large (32 px): validated against that closed list, filled with the default for a file saved before it, saved
// (and so audited) through the settings route, and sent to the scene in the `messages` message, which applies it live.
test("#564 C4: the band's size is normal, large or xlarge, large by default, and anything else is refused", () => {
  const d = screenMessageDefaults();
  assert.equal(d.size, "large");
  for (const size of ["normal", "large", "xlarge"]) assert.deepEqual(validateScreenMessages({ ...d, size }), [], size);
  for (const size of ["huge", "Large", "", 28, null, ["large"]]) {
    assert.ok(validateScreenMessages({ ...d, size }).some((e) => /screenMessages\.size: normal, large or xlarge/.test(e)), JSON.stringify(size));
  }
  // Through the settings: an unknown size is refused whole, the file left as it was.
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { screenMessages: { size: "huge" } } as any)).ok, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { screenMessages: { size: "xlarge" } } as any)).ok, true);
});

test("#564 C4: a settings file saved before the band's size loads with large, and is saved once with it", () => {
  const file = tmp();
  const saved = JSON.parse(JSON.stringify(DEFAULTS));
  delete saved.screenMessages.size;
  fs.writeFileSync(file, JSON.stringify(saved));
  const logs: string[] = [];
  const store = new SettingsStore({ file, log: (l: string) => logs.push(l) });
  assert.equal(store.get().screenMessages.size, "large");
  assert.ok(logs.some((l) => /size added from the defaults/.test(l)), logs.join("\n"));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).screenMessages.size, "large", "saved with it");
  // An admin's change applies and stays.
  assert.equal(store.update({ screenMessages: { size: "normal" } } as any).screenMessages.size, "normal");
  assert.equal(new SettingsStore({ file }).get().screenMessages.size, "normal");
});

test("#564 C4: the scene gets the size in the messages message and applies it to the band live", async () => {
  const messages = (await import("../scene/messages.js")).default;
  const d = screenMessageDefaults();
  assert.equal(messages.validate({ type: "messages", items: d.items, size: "xlarge" }).size, "xlarge");
  // An unknown size is ignored (the band keeps its own), an older controller sends none.
  for (const size of ["huge", 32, null]) {
    const m = messages.validate({ type: "messages", items: d.items, size });
    assert.ok(m, JSON.stringify(size));
    assert.equal(m.size, undefined);
  }
  const { loadBrowser } = (await import("./helpers/browser-module.js")).default;
  const { fakeDocument } = (await import("./helpers/fake-dom.js")).default;
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], { requestAnimationFrame: () => {}, setTimeout: () => {} });
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"]);
  const overlay = ctx.FM.overlay.create(doc);
  const band = doc.nodes.strip.classList;
  assert.ok(band.contains("size-large"), "the default before the controller says");
  overlay.messages(d.items, Date.now(), { size: "xlarge" });
  assert.ok(band.contains("size-xlarge") && !band.contains("size-large"));
  overlay.messages(d.items, Date.now(), { size: "normal" });
  assert.ok(band.contains("size-normal") && !band.contains("size-xlarge"));
  overlay.messages(d.items, Date.now(), { size: "huge" });
  assert.ok(band.contains("size-normal"), "an unknown size is ignored");
  // A kind change keeps the size.
  overlay.playing({ genre: "reggae", vibe: "upbeat" });
  overlay.update(Date.now() + 1000, []);
  assert.ok(band.contains("size-normal"));
});

test("#564 C4: the controller sends the size with the messages, on hello and on a change", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "controller", "controller.ts"), "utf8");
  const sends = src.match(/type: "messages"[^\n]*/g) || [];
  assert.equal(sends.length, 2, "on hello and on change");
  for (const line of sends) assert.match(line, /size: [\w.]+screenMessages\.size/);
});
