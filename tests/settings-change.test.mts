// Seguridad's "Qué pasó" for a settings change (#531): every changed setting named with its old and new value in the
// admin's words, lists and maps as counts only (never a handle, channel id or text), an unlabelled path by its key
// path, the whole sentence cut at 200 characters.
import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings, DEFAULTS, type Settings, type SettingsPatch } from "../controller/settings.ts";
import { settingsChanges, settingsChangeText } from "../controller/settings-change.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function change(patch: SettingsPatch, before: Settings = clone(DEFAULTS)) {
  const after = mergeSettings(before, patch);
  return settingsChanges(patch, before, after);
}

test("the budget names its setting and both amounts", () => {
  const changes = change({ budget: { dailyUsd: 3 } });
  assert.deepEqual(changes, [{ path: "budget.dailyUsd", label: "Presupuesto por día", from: 2, to: 3 }]);
  assert.equal(settingsChangeText(changes), "Presupuesto por día: US$ 2 → US$ 3");
  assert.equal(settingsChangeText(change({ budget: { monthlyUsd: 0, stopAtMonthly: false } })), "Presupuesto por mes: US$ 30 → sin presupuesto; Apagar Claude al llegar al presupuesto: sí → no");
});

test("the vote mode in plain words", () => {
  const before = clone(DEFAULTS);
  before.vote.mode = "open";
  assert.equal(settingsChangeText(change({ vote: { mode: "closed" } }, before)), "Votación: abierta → cerrada");
});

test("a nested music field is named by its own label", () => {
  assert.equal(settingsChangeText(change({ music: { repertoire: { share: 25 } } })), "Repertorio: porcentaje de temas guardados: 0 → 25");
});

test("an unchanged value is left out, and a patch that changes nothing says nothing", () => {
  assert.deepEqual(change({ budget: { dailyUsd: 2, monthlyUsd: 40 } }).map((c) => c.path), ["budget.monthlyUsd"]);
  assert.equal(settingsChangeText(change({ budget: { dailyUsd: 2 } })), "");
});

test("lists and maps give counts only: never a handle, a channel id, a word or a message", () => {
  const changes = change({ moderation: { blockedChannels: ["UCtroll0000000000000000"], blockedChannelsSince: { UCtroll0000000000000000: 1 }, blockedAuthors: ["@troll"], blockedWords: ["feo"] } });
  const text = settingsChangeText(changes);
  assert.equal(text, "Canales bloqueados: 0 → 1; Fechas de los canales bloqueados: 0 → 1; Nombres bloqueados: 0 → 1; Palabras bloqueadas: 0 → 1");
  const stored = JSON.stringify(changes);
  for (const secret of ["troll", "UCtroll", "feo"]) assert.ok(!stored.includes(secret) && !text.includes(secret), secret);
  // The schedule's windows and the screen messages, also as counts.
  const windows = [...DEFAULTS.brain.schedule.windows, { days: [1], from: "08:00", to: "09:00" }];
  assert.equal(settingsChangeText(change({ brain: { schedule: { windows } } })), "Franjas del horario: 1 → 2");
  const messages = change({ screenMessages: { items: [] } });
  assert.match(settingsChangeText(messages), /^Mensajes en pantalla: \d+ → 0$/);
});

test("a list edited without changing its length says it changed, still by its count", () => {
  const before = clone(DEFAULTS);
  before.moderation.blockedWords = ["feo", "malo"];
  const changes = change({ moderation: { blockedWords: ["feo", "horrible"] } }, before);
  assert.equal(settingsChangeText(changes), "Palabras bloqueadas: 2, con cambios");
  assert.ok(!JSON.stringify(changes).includes("horrible"));
});

test("moderation's numbers give their old and new value, the lists beside them still counts", () => {
  const changes = change({ moderation: { blockDays: 7, strikesToBlock: 5, blockedWords: ["feo"] } });
  assert.deepEqual(changes, [
    { path: "moderation.blockDays", label: "Días de bloqueo", from: 30, to: 7 },
    { path: "moderation.strikesToBlock", label: "Faltas para bloquear", from: 3, to: 5 },
    { path: "moderation.blockedWords", label: "Palabras bloqueadas", from: 0, to: 1, count: true },
  ]);
  assert.equal(settingsChangeText(changes), "Días de bloqueo: 30 → 7; Faltas para bloquear: 3 → 5; Palabras bloqueadas: 0 → 1");
  assert.ok(!JSON.stringify(changes).includes("feo"));
  // A moderation path with no label of its own: a number reads as itself, a list or a text as a count.
  const before = clone(DEFAULTS) as Settings & { moderation: Record<string, unknown> };
  before.moderation.someList = ["@troll"];
  const after = clone(before);
  after.moderation.someList = ["@troll", "@other"];
  after.moderation.someNumber = 4;
  after.moderation.someText = "@troll";
  const unlabelled = settingsChanges({ moderation: { someList: [], someNumber: 4, someText: "" } } as SettingsPatch, before, after);
  assert.deepEqual(unlabelled.map((c) => [c.path, c.from, c.to, c.count ?? false]), [["moderation.someList", 1, 2, true], ["moderation.someNumber", null, 4, false], ["moderation.someText", 0, 1, true]]);
  assert.ok(!JSON.stringify(unlabelled).includes("troll"));
});

test("a path with no label of its own shows as its key path", () => {
  const changes = [{ path: "something.new", label: "something.new", from: 1, to: true }];
  assert.equal(settingsChangeText(changes), "something.new: 1 → sí");
  // A stored change whose label is now known reads with today's words.
  assert.equal(settingsChangeText([{ path: "blocks.blockMinutes", label: "x", from: 30, to: 45 }]), "Bloque de música (min): 30 → 45");
});

test("the whole sentence is cut at 200 characters", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ path: `a.b${i}`, label: `a.b${i}`, from: i, to: i + 1 }));
  const text = settingsChangeText(many);
  assert.equal(text.length, 200);
  assert.ok(text.endsWith("…"));
});
