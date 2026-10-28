// The scene's live vote (scene/vote.js): bars next to what is on air, text only through textContent, and out of
// Estelita's way. The WebSocket validator (scene/messages.js) lets only counts and labels through.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const messages = require("../scene/messages.js");

const VOTE = {
  type: "vote",
  endsAt: 1_000_000 + 30 * 60_000,
  closesAt: 1_000_000 + 25 * 60_000,
  open: true,
  fields: [
    { field: "music.genre", onAir: "bossa nova", values: [{ value: "cumbia", label: "<b>cumbia</b>", votes: 3, share: 0.75 }, { value: "jazz", label: "jazz", votes: 1, share: 0.25 }] },
    { field: "scene.waves", onAir: "50%", values: [{ value: "up", label: "más olas", votes: 2, share: 1 }] },
  ],
};

function world() {
  const ctx = loadBrowser(["ticker.js", "vote.js"], {});
  const doc = fakeDocument(["vote"]);
  return { vote: ctx.FM.vote.create(doc), doc };
}

const texts = (node) => [node.textContent, ...node.children.flatMap((c) => (c.children ? texts(c) : []))].filter(Boolean);

test("C1: the vote panel draws one row per parameter with what is on air and a bar per value", () => {
  const { vote, doc } = world();
  vote.render(VOTE, 1_000_000);
  const panel = doc.nodes.vote;
  assert.ok(panel.classList.contains("on"));
  const rows = panel.children.filter((c) => c.className === "vote-row");
  assert.equal(rows.length, 2);
  const all = texts(panel);
  assert.ok(all.includes("Género"));
  assert.ok(all.includes("ahora: bossa nova"));
  assert.ok(all.includes("<b>cumbia</b>"), "labels go in as plain text");
  assert.ok(all.includes("3"));
  assert.ok(all.includes("votación abierta · cierra en 25:00"));
  const bar = rows[0].children[1].children[1];
  assert.equal(bar.style.width, "75%");
  // the same message again does nothing; a closed vote says so
  vote.render(VOTE, 1_000_000);
  vote.render({ ...VOTE, open: false }, 1_000_000);
  assert.ok(texts(panel).includes("votación cerrada · ya viene la próxima música"));
  // no votes: the panel goes away
  vote.render({ ...VOTE, fields: [] }, 1_000_000);
  assert.ok(!panel.classList.contains("on"));
});

test("C1: the vote panel fades while it would cover Estelita", () => {
  const { vote, doc } = world();
  const panel = doc.nodes.vote;
  Object.assign(panel, { offsetLeft: 40, offsetTop: 500, offsetWidth: 250, offsetHeight: 120 });
  vote.render(VOTE, 1_000_000);
  vote.update([{ x: 200, y: 560, w: 100, h: 100 }]);
  assert.ok(panel.classList.contains("dodge"));
  vote.update([{ x: 900, y: 560, w: 100, h: 100 }]);
  assert.ok(!panel.classList.contains("dodge"));
});

test("C1: the scene takes a vote message with counts and labels only; authors and wind are dropped", () => {
  const ok = messages.validate({ ...VOTE, fields: [{ ...VOTE.fields[0], values: [{ ...VOTE.fields[0].values[0], author: "@x" }] }] });
  assert.ok(ok);
  assert.doesNotMatch(JSON.stringify(ok), /@x/);
  assert.equal(messages.validate({ ...VOTE, fields: [{ field: "scene.wind", onAir: "x", values: [] }] }), null);
  assert.equal(messages.validate({ ...VOTE, fields: [{ ...VOTE.fields[0], values: [{ value: "a", label: "a", votes: 1, share: 2 }] }] }), null);
  assert.equal(messages.validate({ ...VOTE, open: "yes" }), null);
  assert.equal(messages.validate({ ...VOTE, endsAt: -1 }), null);
  assert.equal(messages.validate({ ...VOTE, fields: "x" }), null);
  assert.equal(messages.validate({ ...VOTE, fields: [1] }), null);
  assert.equal(messages.validate({ ...VOTE, fields: [{ ...VOTE.fields[0], values: [1] }] }), null);
});
