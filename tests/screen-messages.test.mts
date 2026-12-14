import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { SCREEN_LIMITS, screenMessageDefaults, shortenScreenText, validateScreenMessages, type ScreenMessage } from "../controller/screen-messages.ts";

const custom = (over: Partial<ScreenMessage> = {}): ScreenMessage => ({ id: "c1", kind: "custom", enabled: true, texts: ["Gracias por escuchar"], everySec: 600, showSec: 8, ...over });
const withItem = (item: ScreenMessage) => ({ items: [...screenMessageDefaults().items, item] });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-sm-")), "settings.json");

test("defaults: the AI disclosure is on, every 5 minutes, and does not name the vendor", () => {
  const d = screenMessageDefaults();
  assert.deepEqual(validateScreenMessages(d), []);
  assert.deepEqual(d.items.map((m) => m.id), ["ai", "tips", "nap", "weather", "playing", "vote", "howto", "greetings", "visits", "reply"]);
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

test("C2: a custom text is limited to what the strip shows in two lines, and that length is accepted", async () => {
  const { strip } = (await import("./helpers/strip-layout.js")).default;
  const { twoLines } = strip();
  // At #373's 24px one line holds about 49 characters of ordinary text; a wrap at a word boundary loses some of the
  // second line (e2e/strip.spec.ts renders the worst cases). The maintainer set the limit at 90 (#373).
  assert.equal(SCREEN_LIMITS.textMax, 90);
  assert.ok(SCREEN_LIMITS.textMax <= twoLines - 8, `${SCREEN_LIMITS.textMax} fits two lines of ${twoLines / 2}`);
  assert.ok(SCREEN_LIMITS.textMax >= twoLines - 24, "not far below what two lines hold");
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
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap", "weather", "playing", "vote", "howto", "greetings", "visits", "reply", "c1"]);
  assert.equal(again[0].texts[0], "Música hecha con IA, al instante");
  assert.equal(again[0].enabled, false);
  store.update({ screenMessages: { items: edited } }); // deleting the custom one
  again = new SettingsStore({ file }).get().screenMessages.items;
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap", "weather", "playing", "vote", "howto", "greetings", "visits", "reply"]);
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
  assert.deepEqual(messages.validate({ type: "messages", items })?.items.map((m: ScreenMessage) => m.id), ["ai", "tips", "nap", "weather", "playing", "vote", "howto", "greetings", "visits", "reply"]);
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

// #435: the weather is a built-in strip message. Its text comes from the reading, so the settings never store one.
test("C4 (#435): the weather item is a default, on, every 4 minutes for 8 seconds, with no text", () => {
  const weather = screenMessageDefaults().items.find((m) => m.id === "weather");
  assert.deepEqual(weather, { id: "weather", kind: "weather", enabled: true, texts: [], everySec: 240, showSec: 8 });
  assert.equal(validateSettings(DEFAULTS).ok, true);
});

test("C4 (#435): the weather item takes no text, keeps its id, checks its times and cannot be removed", () => {
  const d = screenMessageDefaults().items;
  const withWeather = (over: Partial<ScreenMessage>) => ({ items: d.map((m) => (m.id === "weather" ? { ...m, ...over } : m)) });
  assert.deepEqual(validateScreenMessages(withWeather({ enabled: false, everySec: 600, showSec: 12 })), []);
  assert.ok(validateScreenMessages(withWeather({ texts: ["20 °C · Clima: Open-Meteo.com"] })).some((e) => /texts: no text/.test(e)));
  assert.ok(validateScreenMessages(withWeather({ texts: "no" as any })).length);
  assert.ok(validateScreenMessages(withWeather({ everySec: 9 })).length);
  assert.ok(validateScreenMessages(withWeather({ showSec: 121 })).length);
  assert.ok(validateScreenMessages(withWeather({ id: "clima" })).length, "it keeps its id");
  assert.ok(validateScreenMessages({ items: d.filter((m) => m.id !== "weather") }).some((e) => /the weather message cannot be removed/.test(e)));
  assert.ok(validateScreenMessages(withItem(custom({ id: "weather" }))).length, "a custom message cannot take its id");
});

test("C4 (#435): a settings file saved before the weather item still loads, with the item added after its own and saved", () => {
  const file = tmp();
  const older = JSON.parse(JSON.stringify(DEFAULTS));
  older.screenMessages.items = older.screenMessages.items.filter((m: ScreenMessage) => m.id !== "weather");
  older.screenMessages.items[0].texts = ["Música hecha con IA, al instante"];
  older.screenMessages.items.push(custom());
  fs.writeFileSync(file, JSON.stringify(older));
  const logs: string[] = [];
  const items = new SettingsStore({ file, log: (l: string) => logs.push(l) }).get().screenMessages.items;
  assert.deepEqual(items.map((m) => m.id), ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "visits", "reply", "c1", "weather"]);
  assert.equal(items[0].texts[0], "Música hecha con IA, al instante", "the admin's other settings stay");
  assert.deepEqual(items.at(-1), screenMessageDefaults().items.find((m) => m.id === "weather"));
  assert.ok(logs.some((l) => /screen message\(s\) added: weather/.test(l)), logs.join("\n"));
  assert.ok(!logs.some((l) => /ignored/.test(l)), logs.join("\n"));
  const onDisk = JSON.parse(fs.readFileSync(file, "utf8")).screenMessages.items.map((m: ScreenMessage) => m.id);
  assert.deepEqual(onDisk, ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "visits", "reply", "c1", "weather"], "saved once with the item");
});
