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

void withVotes;
