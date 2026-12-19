// The vote panel shows only at its moments (#515, scene/vote-panel.js): when a vote opens, for a while after a vote
// moves the count, in the last minute before it closes and when the result is decided; the rest of the time it is
// hidden and the vote lives only as the band's line in rotation (scene/ticker.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const votePanel = require("../scene/vote-panel.js");
const messages = require("../scene/messages.js");

const T0 = 1_800_000_000_000;
const OPTIONS = [
  { n: 1, value: "cumbia", label: "Cumbia", votes: 0 },
  { n: 2, value: "rock", label: "Rock", votes: 0 },
  { n: 3, value: "pop", label: "Pop", votes: 0 },
];
const FIELDS = [
  { field: "music.genre", onAir: { value: "lofi", label: "lofi" }, values: [] },
  { field: "music.vibe", onAir: { value: "chill", label: "tranqui" }, values: [] },
  { field: "music.bpm", onAir: { value: "84", label: "84 bpm" }, values: [] },
  { field: "scene.waves", onAir: { value: "0.5", label: "olas 50 %" }, values: [] },
  { field: "scene.estelita", onAir: { value: "watching_sea", label: "mirando el mar" }, values: [] },
];
// A vote that opens at T0, closes 25 minutes later and the block ends 5 minutes after that.
const OPEN = { type: "vote", endsAt: T0 + 30 * 60_000, closesAt: T0 + 25 * 60_000, fields: FIELDS, options: OPTIONS };
const withVotes = (votes) => ({ ...OPEN, options: OPTIONS.map((o, i) => ({ ...o, votes: votes[i] })) });

test("C1: an open vote with no new votes hides the panel outside its moments", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  assert.equal(panel.visible(T0 + 1000), true, "it opens on screen");
  for (let s = 120; s < 24 * 60; s += 10) assert.equal(panel.visible(T0 + s * 1000), false, `hidden at ${s} s`);
  // The same counts again (the controller's throttle resends the vote): nothing moved, still hidden.
  panel.feed(OPEN, T0 + 3 * 60_000);
  assert.equal(panel.visible(T0 + 3 * 60_000 + 1000), false);
});

test("C1: the defaults are the PRD's and every moment can be switched off", () => {
  assert.deepEqual(votePanel.defaults(), {
    open: { enabled: true, sec: 15 },
    moved: { enabled: true, sec: 20 },
    beforeClose: { enabled: true, sec: 60 },
    result: { enabled: true, sec: 15 },
  });
  const panel = votePanel.create({ ...votePanel.defaults(), open: { enabled: false, sec: 15 } });
  panel.feed(OPEN, T0);
  assert.equal(panel.visible(T0 + 1000), false);
});

function world() {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"]);
  return { overlay: ctx.FM.overlay.create(doc), doc, FM: ctx.FM };
}

test("C1: on the overlay, two minutes into a quiet vote the panel is hidden and the vote is only the band's line", () => {
  const { overlay, doc, FM } = world();
  // Only the vote line in the band's rotation, so its turn comes within the minute.
  overlay.messages(FM.stripMessages.defaults().map((m) => (m.id === "vote" ? { ...m, everySec: 20, showSec: 8 } : { ...m, enabled: false })), T0);
  overlay.vote(messages.validate(OPEN), T0);
  overlay.update(T0 + 1000, []);
  assert.ok(doc.nodes.vote.classList.contains("on"), "up while the vote opens");
  const band = [];
  for (let s = 120; s < 180; s++) {
    overlay.update(T0 + s * 1000, []);
    assert.ok(!doc.nodes.vote.classList.contains("on"), `panel hidden at ${s} s`);
    if (doc.nodes.strip.classList.contains("on")) band.push(doc.nodes["strip-text"].textContent);
  }
  assert.ok(band.some((t) => t.startsWith("Votación:")), `the band carries the vote: ${band.join(" | ")}`);
});

test("C1: the scene page loads the panel's scheduler before the overlay", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.ok(html.includes('src="vote-panel.js"'));
  assert.ok(html.indexOf('src="vote-panel.js"') < html.indexOf('src="overlay.js"'));
});

test("C2: a vote that moves the count shows the panel for 20 s, then hides it", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  const at = T0 + 5 * 60_000;
  panel.feed(withVotes([0, 1, 0]), at);
  assert.equal(panel.moment(at), "moved");
  assert.equal(panel.visible(at + 19_000), true);
  assert.equal(panel.visible(at + 20_000), false);
  // Another vote restarts it; a count that only went down (a viewer changed their mind to a value not shown) does not.
  panel.feed(withVotes([1, 1, 0]), at + 30_000);
  assert.equal(panel.visible(at + 49_000), true);
  panel.feed(withVotes([1, 0, 0]), at + 60_000);
  assert.equal(panel.visible(at + 60_000), false);
  // A field's own values move it too.
  panel.feed({ ...withVotes([1, 0, 0]), fields: FIELDS.map((f) => (f.field === "scene.waves" ? { ...f, values: [{ value: "up", label: "más olas", votes: 1, share: 1 }] } : f)) }, at + 90_000);
  assert.equal(panel.moment(at + 90_000), "moved");
});

test("C2: the last 60 s before the close show the panel, and it hides at the close", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  assert.equal(panel.visible(OPEN.closesAt - 61_000), false);
  assert.equal(panel.moment(OPEN.closesAt - 60_000), "beforeClose");
  assert.equal(panel.visible(OPEN.closesAt - 1000), true);
  assert.equal(panel.visible(OPEN.closesAt), false);
});

test("C2: a vote opening shows the panel for 15 s; a vote the scene first sees already closed does not", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  assert.equal(panel.moment(T0), "open");
  assert.equal(panel.visible(T0 + 14_000), true);
  assert.equal(panel.visible(T0 + 15_000), false);
  // The next block's vote opens.
  const next = { ...OPEN, closesAt: OPEN.closesAt + 30 * 60_000, endsAt: OPEN.endsAt + 30 * 60_000 };
  panel.feed(next, OPEN.endsAt);
  assert.equal(panel.moment(OPEN.endsAt + 1000), "open");
  const late = votePanel.create();
  late.feed(OPEN, OPEN.closesAt + 1000);
  assert.equal(late.visible(OPEN.closesAt + 2000), false);
});

test("C2: a decided result shows the panel for 15 s from the decision, then hides it", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  const decidedAt = OPEN.closesAt + 200;
  panel.feed({ ...withVotes([0, 0, 1]), decidedAt }, decidedAt + 50);
  assert.equal(panel.moment(decidedAt + 50), "result");
  assert.equal(panel.visible(decidedAt + 14_000), true);
  assert.equal(panel.visible(decidedAt + 15_000), false);
});

test("C2: each moment follows its own seconds and switch, and a new setting applies at once", () => {
  const panel = votePanel.create();
  panel.feed(OPEN, T0);
  panel.configure({ ...votePanel.defaults(), open: { enabled: true, sec: 40 }, beforeClose: { enabled: false, sec: 60 } });
  assert.equal(panel.visible(T0 + 39_000), true);
  assert.equal(panel.visible(T0 + 40_000), false);
  assert.equal(panel.visible(OPEN.closesAt - 30_000), false);
  panel.configure({ ...votePanel.defaults(), beforeClose: { enabled: true, sec: 10 } });
  assert.equal(panel.visible(OPEN.closesAt - 11_000), false);
  assert.equal(panel.visible(OPEN.closesAt - 9000), true);
  assert.deepEqual(votePanel.secRange("beforeClose"), [10, 300]);
  assert.deepEqual(votePanel.secRange("moved"), [5, 300]);
});

test("C2: on the overlay the panel comes up when a vote moves the count and goes after its moment", () => {
  const { overlay, doc } = world();
  overlay.vote(messages.validate(OPEN), T0);
  overlay.update(T0 + 120_000, []);
  assert.ok(!doc.nodes.vote.classList.contains("on"));
  overlay.vote(messages.validate(withVotes([0, 2, 0])), T0 + 121_000);
  overlay.update(T0 + 122_000, []);
  assert.ok(doc.nodes.vote.classList.contains("on"));
  overlay.update(T0 + 141_000, []);
  assert.ok(!doc.nodes.vote.classList.contains("on"));
});
