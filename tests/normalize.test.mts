import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeToSchema, truncateWords } from "../controller/normalize.ts";
import { apiSchema } from "../controller/api-brain.ts";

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
