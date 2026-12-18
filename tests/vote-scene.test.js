// The chat's live vote on screen (scene/vote.js, scene/overlay.js, scene/messages.js): bars per parameter next to
// what is on air, painted with textContent, and out of Estelita's way.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const messages = require("../scene/messages.js");

const IDS = ["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"];
const now = Date.now();
const VOTE = {
  type: "vote",
  endsAt: now + 20 * 60_000,
  closesAt: now + 15 * 60_000,
  fields: [
    { field: "music.genre", onAir: { value: "bossa", label: "bossa nova" }, values: [{ value: "cumbia", label: "cumbia", votes: 3, share: 0.75 }, { value: "jazz", label: "jazz", votes: 1, share: 0.25 }] },
    { field: "music.vibe", onAir: { value: "chill", label: "tranqui" }, values: [] },
    { field: "music.bpm", onAir: { value: "84", label: "84 bpm" }, values: [] },
    { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [{ value: "up", label: "más olas", votes: 2, share: 1 }] },
    { field: "scene.estelita", onAir: { value: "watching_sea", label: "mirando el mar" }, values: [] },
  ],
};

function world() {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(IDS);
  return { overlay: ctx.FM.overlay.create(doc), doc };
}
const texts = (node) => [node.textContent, ...node.children.flatMap((c) => (c.children ? texts(c) : [c.text]))].filter(Boolean);

test("vote panel: a row per voted parameter with what is on air and one bar per value, as text", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  const node = doc.nodes.vote;
  assert.ok(node.classList.contains("on"));
  const [head, ...rows] = node.children;
  assert.match(head.textContent, /^Votación · cierra en (15:00|14:59)$/);
  assert.equal(rows.length, 2); // genre and waves; nobody voted the rest
  const [genre, waves] = rows;
  assert.deepEqual(texts(genre.children[0]), ["Música", "ahora: bossa nova"]);
  const bars = genre.children.slice(1);
  assert.deepEqual(bars.map((b) => texts(b)), [["cumbia", "3"], ["jazz", "1"]]);
  assert.equal(bars[0].children[0].style.width, "75%");
  assert.deepEqual(texts(waves.children[0]), ["Olas", "ahora: olas 50 %"]);
  // Nothing is ever parsed as HTML.
  assert.ok(!fs.readFileSync(path.join(__dirname, "..", "scene", "vote.js"), "utf8").includes("innerHTML"));
});

test("vote panel: the headline counts down and says when the vote closed; no votes hides it", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  overlay.update(now + 16 * 60_000, []);
  assert.match(doc.nodes.vote.children[0].textContent, /^Votación cerrada · cambia en 4:0\d$/);
  overlay.vote(messages.validate({ ...VOTE, fields: VOTE.fields.map((f) => ({ ...f, values: [] })) }));
  assert.ok(!doc.nodes.vote.classList.contains("on"));
  assert.equal(doc.nodes.vote.children.length, 0);
});

test("vote panel: it fades out while it would cover Estelita", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(VOTE), now);
  Object.assign(doc.nodes.vote, { offsetLeft: 40, offsetTop: 400, offsetWidth: 300, offsetHeight: 200 });
  overlay.update(now, [{ x: 100, y: 450, w: 80, h: 60 }]);
  assert.ok(doc.nodes.vote.classList.contains("dodge"));
  overlay.update(now, [{ x: 900, y: 450, w: 80, h: 60 }]);
  assert.ok(!doc.nodes.vote.classList.contains("dodge"));
});

test("vote message: only known parameters, labels and counts get through; anything else is dropped whole", () => {
  assert.equal(messages.validate(VOTE).fields.length, 5);
  const bad = (change) => messages.validate({ ...VOTE, ...change });
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], field: "scene.time_of_day" }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], field: "scene.wind" }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x".repeat(41), votes: 1, share: 1 }] }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x", votes: 0, share: 1 }] }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [{ value: "x", label: "x", votes: 1, share: 2 }] }] }), null);
  assert.equal(bad({ fields: "x" }), null);
  assert.equal(bad({ endsAt: "soon" }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], onAir: null }] }), null);
  assert.equal(bad({ fields: [{ ...VOTE.fields[0], values: [null] }] }), null);
  // Extra keys (an author smuggled in) do not survive.
  const kept = messages.validate({ ...VOTE, fields: [{ ...VOTE.fields[0], authors: ["@a"], values: [{ ...VOTE.fields[0].values[0], author: "@a" }] }] });
  assert.ok(!JSON.stringify(kept).includes("@a"));
});

test("the scene page has the vote panel and loads its script before the overlay", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.match(html, /<div id="vote" class="vote"><\/div>/);
  assert.ok(html.indexOf('src="vote.js"') < html.indexOf('src="overlay.js"'));
});

test("the round message keeps the music's style only when its genre has it (C4)", () => {
  const round = (music) => messages.validate({ type: "round", round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { vibe: "chill", bpm: 90, ...music }, screen: "" });
  assert.equal(round({ genre: "cumbia", style: "villera" }).music.style, "villera");
  assert.ok(!("style" in round({ genre: "jazz", style: "villera" }).music));
  assert.ok(!("style" in round({ genre: "cumbia", style: "<b>x</b>" }).music));
});

// ---- the closed vote (#486): the numbered options with their live counts ----------------------------------------

const OPTIONS = [
  { n: 1, value: "cumbia", label: "Cumbia", votes: 4 },
  { n: 2, value: "rock", label: "Rock", votes: 2 },
  { n: 3, value: "pop", label: "Pop", votes: 0 },
];
const CLOSED = { ...VOTE, options: OPTIONS, fields: VOTE.fields.map((f) => (f.field === "music.genre" ? { ...f, values: [{ value: "cumbia/villera", label: "cumbia villera", votes: 3, share: 0.6 }, { value: "cumbia", label: "cumbia", votes: 1, share: 0.2 }, { value: "rock", label: "rock", votes: 2, share: 0.2 }] } : f)) };

test("C3: the overlay shows a Música row with the numbered options and their live counts, no author", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, author: "@Rogelio" })) }));
  const node = doc.nodes.vote;
  assert.ok(node.classList.contains("on"));
  const rows = node.children.slice(1);
  const music = rows.find((r) => r.className.includes("vote-options-row"));
  assert.ok(music, "the options row");
  assert.deepEqual(texts(music.children[0]), ["Música", "ahora: bossa nova"]);
  assert.equal(music.children[1].textContent, "1 Cumbia 4 · 2 Rock 2 · 3 Pop 0");
  // The genre's own bars give way to the options: one music row only.
  assert.equal(rows.filter((r) => texts(r.children[0])[0] === "Música").length, 1);
  assert.ok(!JSON.stringify(texts(node)).includes("Rogelio"));
});

test("C3: with the options and no vote yet the panel shows them from the moment the vote opens", () => {
  const { overlay, doc } = world();
  const empty = { ...VOTE, options: OPTIONS.map((o) => ({ ...o, votes: 0 })), fields: VOTE.fields.map((f) => ({ ...f, values: [] })) };
  overlay.vote(messages.validate(empty));
  assert.ok(doc.nodes.vote.classList.contains("on"));
  assert.equal(doc.nodes.vote.children[1].children[1].textContent, "1 Cumbia 0 · 2 Rock 0 · 3 Pop 0");
});

test("C3: the strip's vote line lists the numbered options with their counts and the time left", () => {
  const stripMessages = require("../scene/strip-messages.js");
  assert.equal(stripMessages.voteText(CLOSED, now + 60_000), "Votación: 1 Cumbia 4 · 2 Rock 2 · 3 Pop 0 · cierra en 14:00");
  assert.equal(stripMessages.optionsText(OPTIONS), "1 Cumbia 4 · 2 Rock 2 · 3 Pop 0");
  // No votes yet: the options still show, at 0.
  assert.match(stripMessages.voteText({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, votes: 0 })), fields: [] }, now), /^Votación: 1 Cumbia 0 · 2 Rock 0 · 3 Pop 0 · cierra en/);
});

test("C3: the vote message keeps options only as three numbered labels and counts; anything else drops them whole", () => {
  assert.deepEqual(messages.validate(CLOSED).options, OPTIONS);
  assert.equal(messages.validate(VOTE).options, null);
  assert.equal(messages.validate({ ...CLOSED, options: null }).options, null);
  const bad = (options) => messages.validate({ ...CLOSED, options });
  assert.equal(bad(OPTIONS.slice(0, 2)), null);
  assert.equal(bad([...OPTIONS, { n: 4, value: "jazz", label: "Jazz", votes: 0 }]), null);
  assert.equal(bad(OPTIONS.map((o) => ({ ...o, n: 1 }))), null);
  assert.equal(bad(OPTIONS.map((o, i) => (i ? o : { ...o, votes: -1 }))), null);
  assert.equal(bad(OPTIONS.map((o, i) => (i ? o : { ...o, label: "" }))), null);
  assert.equal(bad("1 Cumbia"), null);
  assert.ok(!JSON.stringify(messages.validate({ ...CLOSED, options: OPTIONS.map((o) => ({ ...o, author: "@a" })) })).includes("@a"));
});

// ---- #515: the panel's "ahora" and the band's "Suena:" both name the music on air -----------------------------------

test("C4: when the music on air changes, the panel's ahora and the band's Suena name it, never the planned music", () => {
  const stripMessages = require("../scene/strip-messages.js");
  const { overlay, doc } = world();
  overlay.messages(stripMessages.defaults().map((m) => (m.id === "playing" ? { ...m, everySec: 10, showSec: 5 } : { ...m, enabled: false })), now);
  // The controller still says bossa (what it planned); lofi de noche is what plays.
  overlay.playing({ genre: "lofi", vibe: "night" });
  overlay.vote(messages.validate(CLOSED), now);
  const ahora = () => texts(doc.nodes.vote).find((t) => t.startsWith("ahora: "));
  const band = (from) => {
    for (let s = 0; s < 30; s++) {
      overlay.update(from + s * 1000, []);
      const t = doc.nodes["strip-text"].textContent;
      if (doc.nodes.strip.classList.contains("on") && t.startsWith("Suena:")) return t;
    }
    return null;
  };
  assert.equal(stripMessages.playingLabel({ genre: "lofi", vibe: "night" }), "lofi de noche");
  assert.equal(ahora(), `ahora: ${stripMessages.playingLabel({ genre: "lofi", vibe: "night" })}`);
  assert.equal(band(now), `Suena: ${stripMessages.playingLabel({ genre: "lofi", vibe: "night" })}`);
  // The music changes: both follow, without a new vote message.
  overlay.playing({ genre: "cumbia", style: "villera", vibe: "chill" });
  assert.equal(ahora(), "ahora: cumbia villera tranqui");
  assert.equal(band(now + 60_000), "Suena: cumbia villera tranqui");
  assert.ok(!JSON.stringify(texts(doc.nodes.vote)).includes("bossa"));
});
