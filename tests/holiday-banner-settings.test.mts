// The holiday banner's setting (#691): `holidayBanner` in the station's settings, saved with POST /api/settings. What is
// refused and in which words, and how Seguridad names a change.
import test from "node:test";
import assert from "node:assert/strict";
import messages from "../scene/messages.js";
import rules from "../scene/holiday-banner.js";
import { settingsChangeText } from "../controller/settings-change.ts";
import { ADMIN_NOW, adminServer } from "./helpers/admin-server.mts";

const SAVED = { enabled: true, texts: ["¡Feliz 2027!", "¡Feliz Año Nuevo!"], color: "celeste", from: "2027-01-01", to: "2027-01-03" };

// Each bad value as it is saved over SAVED, and the sentence it answers.
const REFUSED: [string, unknown, string][] = [
  ["a link", { texts: ["¡Feliz 2027!", "Mirá www.example.com"] }, "el texto 2 tiene un enlace"],
  ["an artist's name", { texts: ["Feliz año con Amar Azul"] }, "el texto 1 nombra a Amar Azul, y en pantalla no se nombran artistas"],
  ["a promotion", { texts: ["Suscribite al canal"] }, "el texto 1 promociona el canal o pide suscribirse, likes o que lo sigan"],
  ["41 characters", { texts: ["¡Feliz 2027!", "a".repeat(41)] }, "el texto 2 tiene 41 caracteres, el máximo es 40"],
  ["six texts", { texts: ["a", "b", "c", "d", "e", "f"] }, "hay 6 textos, el máximo es 5"],
  ["no text with the banner on", { texts: [] }, "para prenderlo falta al menos un texto"],
  ["a color outside the four", { color: "violeta" }, "el color tiene que ser dorado, celeste, rosa o verde"],
  ["a last day before the first", { from: "2027-01-03", to: "2027-01-01" }, "el último día es anterior al primero"],
  ["no first day with the banner on", { from: "" }, "para prenderlo falta el primer día"],
  ["no last day with the banner on", { to: "" }, "para prenderlo falta el último día"],
  ["a first day that does not exist", { from: "2026-02-30" }, "el primer día no es una fecha que exista"],
  ["a last day that is not a date", { to: 20270103 }, "el último día no es una fecha que exista"],
  ["an empty text", { texts: ["   "] }, "el texto 1 está vacío"],
  ["a text that is not one", { texts: [2027] }, "el texto 1 no es un texto"],
  ["a space at the end", { texts: ["¡Feliz 2027! "] }, "el texto 1 tiene saltos de línea o espacios en las puntas"],
  ["a line break", { texts: ["¡Feliz\n2027!"] }, "el texto 1 tiene saltos de línea o espacios en las puntas"],
  ["texts that are not a list", { texts: "¡Feliz 2027!" }, "los textos tienen que ser una lista"],
  ["neither on nor off", { enabled: "sí" }, "falta decir si está prendido o apagado"],
  ["an unknown key", { speed: 80 }, "llegó un dato que el cartel no tiene"],
  ["null", null, "llegó vacío o con otra forma"],
  ["a list", ["¡Feliz 2027!"], "llegó vacío o con otra forma"],
];

test("C6: each bad banner answers 400 saying what is wrong in Spanish, and nothing changes", async (t) => {
  const server = await adminServer();
  t.after(() => server.close());
  const rev = server.settings.rev();
  const first = await server.post({ holidayBanner: SAVED, rev });
  assert.equal(first.status, 200, first.body);
  assert.deepEqual(server.settings.get().holidayBanner, SAVED);
  const before = server.settings.get();
  for (const [name, value, sentence] of REFUSED) {
    const answer = await server.post({ holidayBanner: value, rev: rev + 1 });
    assert.equal(answer.status, 400, `${name}: ${answer.body}`);
    assert.equal(answer.json.error, `Cartel de fiesta: ${sentence}`, name);
    assert.deepEqual(server.settings.get(), before, `${name}: nothing changed`);
    assert.equal(server.settings.rev(), rev + 1, `${name}: same revision`);
  }
  // Off, the texts, the color and the order of the days are checked just the same.
  const off = await server.post({ holidayBanner: { enabled: false, texts: ["Mirá www.example.com"], from: "2027-01-03", to: "2027-01-01" }, rev: rev + 1 });
  assert.equal(off.status, 400);
  assert.equal(off.json.error, "Cartel de fiesta: el texto 1 tiene un enlace; Cartel de fiesta: el último día es anterior al primero");
  assert.deepEqual(server.settings.get(), before);
});

test("C6: a problem the screen's checks may name later still gets a Spanish sentence", async () => {
  const { textProblemInSpanish } = await import("../controller/holiday-banner.ts");
  assert.equal(textProblemInSpanish("is too loud"), "dice algo que no puede salir en pantalla");
});

test("C6: the bounds are accepted, a change keeps what it does not send, and the scene takes every accepted banner", async (t) => {
  const server = await adminServer();
  t.after(() => server.close());
  const accepted: [string, unknown, unknown][] = [
    ["40 characters, 5 texts, one day", { enabled: true, texts: ["a".repeat(40), "b", "c", "d", "e"], color: "verde", from: "2027-01-01", to: "2027-01-01" }, { enabled: true, texts: ["a".repeat(40), "b", "c", "d", "e"], color: "verde", from: "2027-01-01", to: "2027-01-01" }],
    ["only the color", { color: "rosa" }, { enabled: true, texts: ["a".repeat(40), "b", "c", "d", "e"], color: "rosa", from: "2027-01-01", to: "2027-01-01" }],
    ["the texts replaced whole", { texts: ["¡Feliz 2027!"] }, { enabled: true, texts: ["¡Feliz 2027!"], color: "rosa", from: "2027-01-01", to: "2027-01-01" }],
    ["off with everything empty", { enabled: false, texts: [], from: "", to: "" }, { enabled: false, texts: [], color: "rosa", from: "", to: "" }],
    ["off with only a last day", { to: "2027-01-03" }, { enabled: false, texts: [], color: "rosa", from: "", to: "2027-01-03" }],
  ];
  for (const [name, patch, expected] of accepted) {
    const answer = await server.post({ holidayBanner: patch, rev: server.settings.rev() });
    assert.equal(answer.status, 200, `${name}: ${answer.body}`);
    const saved = server.settings.get().holidayBanner;
    assert.deepEqual(saved, expected, name);
    assert.deepEqual(messages.validate({ type: "banner", ...saved }), { type: "banner", ...saved }, `${name}: the scene takes it`);
  }
  for (const color of rules.COLORS) assert.equal((await server.post({ holidayBanner: { color }, rev: server.settings.rev() })).status, 200, color);
});

test("C6: Seguridad names what changed in the banner, the texts only as a count", async (t) => {
  const server = await adminServer();
  t.after(() => server.close());
  assert.equal((await server.post({ holidayBanner: SAVED, rev: server.settings.rev() })).status, 200);
  const event = (await server.storage.security.page({ type: "admin_settings" }, ADMIN_NOW)).items[0] as any;
  const text = settingsChangeText(event.details.changes);
  assert.equal(text, "Cartel de fiesta: apagado → prendido; Textos del cartel: 0 → 2; Color del cartel: dorado → celeste; Primer día del cartel: sin fecha → 2027-01-01; Último día del cartel: sin fecha → 2027-01-03");
  assert.ok(!JSON.stringify(event.details).includes("Feliz"), "never a text");
});
