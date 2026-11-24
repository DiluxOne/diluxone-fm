import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeToSchema, truncateWords } from "../controller/normalize.ts";
import { apiSchema } from "../controller/api-brain.ts";
import { understand } from "../controller/understand.ts";

const root = path.join(import.meta.dirname, "..");
const roundSchema = JSON.parse(fs.readFileSync(path.join(root, "schema/round.schema.json"), "utf8"));

test("truncateWords cuts at a word boundary within the limit, with an ellipsis, never longer", () => {
  assert.equal(truncateWords("hola", 10), "hola");
  const t = truncateWords("más olas para Estelita que corre por la orilla", 20);
  assert.ok(t.length <= 20, t);
  assert.ok(t.endsWith("…"));
  assert.ok("más olas para Estelita que corre por la orilla".startsWith(t.slice(0, -1).trimEnd()));
  // a single long word is cut hard
  const w = truncateWords("x".repeat(50), 10);
  assert.equal(w.length, 10);
});

test("groups: keeps the top 10 by votes and trims request and note to their limits", () => {
  const groups = Array.from({ length: 14 }, (_, i) => ({
    request: `pedido número ${i} con un texto bastante más largo que sesenta caracteres para probar el corte`,
    votes: i,
    applied: false,
    note: "n".repeat(10) + " " + "palabra ".repeat(30),
  }));
  const decision = { round: 1, groups, scene: {}, music: {}, screen: "ok", chat_reply: null };
  const { value, changes } = normalizeToSchema(decision, roundSchema);
  const out = value as any;
  assert.equal(out.groups.length, 10);
  assert.deepEqual(out.groups.map((g: any) => g.votes), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
  for (const g of out.groups) {
    assert.ok(g.request.length <= 60);
    assert.ok(g.note.length <= 120);
  }
  assert.ok(changes.some((c) => c.path === "/groups" && c.kind === "items"));
  assert.ok(changes.some((c) => c.path.startsWith("/groups/") && c.kind === "truncated"));
  // the input is untouched
  assert.equal(groups.length, 14);
});

test("chat_reply, screen and track_title trimmed; null stays null; nothing invented", () => {
  const decision = { round: 1, groups: [], scene: {}, music: {}, track_title: "t ".repeat(40), screen: "s ".repeat(40), chat_reply: "palabra ".repeat(40) };
  const { value, changes } = normalizeToSchema(decision, roundSchema);
  const out = value as any;
  assert.ok(out.chat_reply.length <= 200);
  assert.ok(out.screen.length <= 60);
  assert.ok(out.track_title.length <= 48);
  assert.equal(changes.length, 3);
  const none = normalizeToSchema({ round: 1, groups: [], chat_reply: null, screen: "corto" }, roundSchema);
  assert.deepEqual(none.changes, []);
  assert.equal((none.value as any).chat_reply, null);
  assert.equal((none.value as any).track_title, undefined);
});

test("on-screen picks and visits: an item whose author (or on-screen text) is too long is dropped, not cut", () => {
  const decision = {
    round: 1,
    groups: [],
    screen: "",
    chat_reply: null,
    on_screen: [
      { author: "@ana", text: "qué linda Estelita", category: "kind" },
      { author: "@bob", text: "y".repeat(130), category: "kind" }, // not the author's words if cut: dropped
      { author: "@c".repeat(40), text: "hola", category: "kind" },
      { author: "@d", text: "uno", category: "dedication" },
      { author: "@e", text: "dos", category: "dedication" },
    ],
    interactions: [{ kind: "greet", author: "@ana", name: "Rogelio de las Mercedes Fernández González de la Costa" }],
  };
  const { value, changes } = normalizeToSchema(decision, roundSchema);
  const out = value as any;
  assert.deepEqual(out.on_screen.map((o: any) => o.author), ["@ana", "@d", "@e"]);
  assert.equal(out.interactions[0].author, "@ana");
  assert.ok(changes.some((c) => c.kind === "dropped"));
});

test("apiSchema states the stripped limits in the descriptions", () => {
  const s = apiSchema(roundSchema) as any;
  assert.match(s.properties.groups.description, /at most 10 items/i);
  assert.match(s.properties.groups.items.properties.request.description, /at most 60 characters/i);
  assert.match(s.properties.screen.description, /at most 60 characters/i);
  assert.match(s.properties.music.properties.bpm.description, /from 60 to 110/i);
});

// C1: a cumbia style is read after the genre, and a style word alone asks for cumbia too.
test("cumbia styles: villera, pop, santafesina, peruana and colombiana read as genre cumbia with their style", () => {
  const cases: [string, string][] = [
    ["pongan cumbia villera", "villera"],
    ["cumbia pop", "pop"],
    ["santafesina", "santafesina"],
    ["peruana", "peruana"],
    ["colombiana", "colombiana"],
    ["una cumbia romántica porfa", "pop"],
    ["algo de cumbia santafesina de noche", "santafesina"],
    ["chicha!", "peruana"],
    ["cumbia de colombia", "colombiana"],
    ["villerita", "villera"],
  ];
  for (const [text, style] of cases) {
    const u = understand(text);
    assert.equal(u.music?.genre, "cumbia", text);
    assert.equal(u.music?.style, style, text);
    assert.ok(u.hints.includes(`genre_style=${style}`), text);
  }
  // "pop" alone stays the genre pop, with no style; "de santa fe" alone is where they write from; "chica" is no "chicha"
  assert.deepEqual(understand("pop").music, { genre: "pop" });
  assert.equal(understand("saludos de santa fe").music, undefined);
  assert.equal(understand("una chica rubia quiere jugar").music, undefined);
  // a style word that also says where someone is from votes only alone or next to music words
  for (const text of ["soy peruana", "hola, soy peruana, saludos!", "saludos, una colombiana más", "la santafesina de mi barrio", "saludos de una santafesina", "mi vieja es villera"]) {
    assert.equal(understand(text).music, undefined, text);
  }
  assert.deepEqual(understand("pongan villera").music, { genre: "cumbia", style: "villera" });
  assert.deepEqual(understand("algo de peruana porfa").music, { genre: "cumbia", style: "peruana" });
  assert.deepEqual(understand("santafesina!!").music, { genre: "cumbia", style: "santafesina" });
  assert.deepEqual(understand("hola! chicha porfa").music, { genre: "cumbia", style: "peruana" });
  // an artist profile that clearly is one style lends it
  assert.deepEqual(understand("una de damas gratis porfa").music, { genre: "cumbia", style: "villera" });
  assert.equal(understand("algo tipo los palmeras").music?.style, "santafesina");
  // a negated cumbia carries no style
  assert.equal(understand("no pongan cumbia villera").music?.style, undefined);
});

// C2: a genre with styles and no style word plays its first style.
test("a bare cumbia reads as style clasica", () => {
  assert.deepEqual(understand("cumbia").music, { genre: "cumbia", style: "clasica" });
  assert.deepEqual(understand("mandale cumbia papá").music, { genre: "cumbia", style: "clasica" });
  assert.ok(understand("cumbia").hints.includes("genre_style=clasica"));
  // an artist with no style is the genre's first style too; a genre with no styles carries none
  assert.equal(understand("una de la gilda porfa").music?.style, "clasica");
  assert.deepEqual(understand("pongan rock").music, { genre: "rock" });
});
