import test from "node:test";
import assert from "node:assert/strict";
import { summarize, BRAIN_ITEMS_MAX } from "../controller/audience.ts";
import type { ChatMessage } from "../controller/chat.ts";

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

test("groups near-identical requests with their author count", () => {
  const s = summarize([msg("@a", "más olas!!"), msg("@b", "MAS OLAS"), msg("@c", "más olaaas"), msg("@d", "cumbia")]);
  assert.deepEqual(s.audience, { authors: 4, messages: 4 });
  assert.deepEqual(s.messages, [
    { text: "más olas!!", authors: 3, sample_authors: ["@a", "@b", "@c"], reading: ["waves=up"], confidence: 1 },
    { text: "cumbia", authors: 1, sample_authors: ["@d"], reading: ["genre=cumbia", "genre_style=clasica"], confidence: 1 },
  ]);
  // without hints, only what the chat said
  assert.deepEqual(summarize([msg("@d", "cumbia")], false).messages, [{ text: "cumbia", authors: 1, sample_authors: ["@d"] }]);
});

test("keeps at most three sample authors per request", () => {
  const s = summarize(Array.from({ length: 10 }, (_, i) => msg(`@v${i}`, "cumbia")));
  assert.equal(s.messages[0].authors, 10);
  assert.deepEqual(s.messages[0].sample_authors, ["@v0", "@v1", "@v2"]);
});

test("caps what reaches the brain and never loses a question", () => {
  const many = Array.from({ length: 80 }, (_, i) => msg(`@v${i}`, `pedido raro número ${i}`));
  const s = summarize([...many, msg("@q", "¿qué música hay?"), msg("@r", "how does this work")]);
  assert.equal(s.messages.length, BRAIN_ITEMS_MAX);
  assert.ok(s.messages.some((m) => m.text === "¿qué música hay?"));
  assert.ok(s.messages.some((m) => m.text === "how does this work"));
  assert.deepEqual(s.audience, { authors: 82, messages: 82 });
});

test("the most requested come first", () => {
  const s = summarize([msg("@a", "jazz"), msg("@b", "cumbia"), msg("@c", "cumbia"), msg("@d", "jazz"), msg("@e", "cumbia")]);
  assert.deepEqual(s.messages.map((m) => [m.text, m.authors]), [["cumbia", 3], ["jazz", 2]]);
});
