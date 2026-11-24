import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { SCREEN_LIMITS, screenMessageDefaults, validateScreenMessages, type ScreenMessage } from "../controller/screen-messages.ts";

const custom = (over: Partial<ScreenMessage> = {}): ScreenMessage => ({ id: "c1", kind: "custom", enabled: true, texts: ["Gracias por escuchar"], everySec: 600, showSec: 8, ...over });
const withItem = (item: ScreenMessage) => ({ items: [...screenMessageDefaults().items, item] });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fm-sm-")), "settings.json");

test("defaults: the AI disclosure is on, every 5 minutes, and does not name the vendor", () => {
  const d = screenMessageDefaults();
  assert.deepEqual(validateScreenMessages(d), []);
  assert.deepEqual(d.items.map((m) => m.id), ["ai", "tips", "nap"]);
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
  // One line holds about 64 characters of ordinary text; a wrap at a word boundary loses up to a word (12).
  assert.ok(SCREEN_LIMITS.textMax > 90, "longer than the old single-line limit");
  assert.ok(SCREEN_LIMITS.textMax <= twoLines - 12, `${SCREEN_LIMITS.textMax} fits two lines of ${twoLines / 2}`);
  assert.ok(SCREEN_LIMITS.textMax >= twoLines - 24, "not far below what two lines hold");
  assert.equal(SCREEN_LIMITS.textMax % 10, 0, "a round number");
  const errors = (text: string) => validateScreenMessages(withItem(custom({ texts: [text] })));
  const sentence = "Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés escuchar esta noche, che";
  assert.deepEqual(errors(sentence.padEnd(SCREEN_LIMITS.textMax, ".").slice(0, SCREEN_LIMITS.textMax)), []);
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
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap", "c1"]);
  assert.equal(again[0].texts[0], "Música hecha con IA, al instante");
  assert.equal(again[0].enabled, false);
  store.update({ screenMessages: { items: edited } }); // deleting the custom one
  again = new SettingsStore({ file }).get().screenMessages.items;
  assert.deepEqual(again.map((m) => m.id), ["ai", "tips", "nap"]);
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
  assert.deepEqual(messages.validate({ type: "messages", items })?.items.map((m: ScreenMessage) => m.id), ["ai", "tips", "nap"]);
  assert.equal(messages.validate({ type: "messages", items: [{ ...items[0], everySec: 1 }] }), null);
  assert.equal(messages.validate({ type: "messages", items: [{ ...items[0], texts: ["a".repeat(SCREEN_LIMITS.textMax + 1)] }] }), null);
  assert.equal(messages.validate({ type: "messages", items: "no" }), null);
});
