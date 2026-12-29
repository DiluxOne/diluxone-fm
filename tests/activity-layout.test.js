// #443 C6: every activity line is at a bottom corner or in the strip, never in the middle third of the frame, and it
// fades while it would cover Estelita. The middle third is read as the band of rows y 240 to 480 of 720, plus the
// columns x 427 to 853 for anything outside the strip (the strip itself reaches x 853, the left two thirds).
const test = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, RIGHT_MAX, SAFE, SIZES, rule, px, strip, band } = require("./helpers/strip-layout");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");
const stripMessages = require("../scene/strip-messages.js");
const ticker = require("../scene/ticker.js");

const BAND = { top: FRAME.height / 3, bottom: (FRAME.height * 2) / 3 }; // 240..480
const COLUMNS = { left: Math.floor(FRAME.width / 3), right: RIGHT_MAX }; // 427..853

test("C6: the band sits at the bottom left, within the left two thirds and below the middle band, even lifted", () => {
  const s = strip();
  assert.equal(s.left, SAFE);
  assert.ok(s.right <= RIGHT_MAX, `right edge ${s.right}`);
  // #515, #564: lifted over the vote panel while it is up; a text that wraps to two still stays below, at every size.
  for (const size of Object.keys(SIZES)) {
    const top = band(size, 2).liftedTop;
    assert.ok(top >= BAND.bottom, `${size}: the band's top at y ${top}`);
  }
});

test("C6: every activity line fits the band in two lines at its largest size", () => {
  const { twoLines } = strip("xlarge");
  const vote = { closesAt: 200_000, endsAt: 500_000, fields: [{ field: "music.genre", values: [{ label: "cumbia santafesina", votes: 120 }, { label: "electrónica", votes: 99 }, { label: "chacarera", votes: 88 }] }] };
  const lines = [
    ...stripMessages.HOWTO,
    stripMessages.REPLY_TEXT,
    stripMessages.voteText(vote, 0),
    stripMessages.playingText({ genre: "cumbia", style: "santafesina", vibe: "night" }),
  ];
  for (const line of lines) {
    assert.ok(line && line.length <= twoLines, `"${line}" (${line && line.length}) > ${twoLines}`);
    assert.ok(line.length <= stripMessages.LIMITS.textMax);
  }
  for (const line of stripMessages.HOWTO) assert.ok(line.length <= twoLines, `how-to "${line}" takes two lines at most`);
});

test("C6: the greeting bubbles sit at the bottom right, outside the middle columns and below the middle band", () => {
  const g = rule(".greetings");
  assert.equal(g.right, "var(--safe)");
  assert.equal(g.top, undefined);
  assert.equal(g.left, undefined);
  const left = FRAME.width - px(g.right) - px(g.width);
  assert.ok(left >= COLUMNS.right, `the bubbles start at x ${left}`);
  // However many bubbles and however long, the box never grows into the middle band: it is capped and clips.
  assert.ok(g["max-height"], "the bubbles' box has a height cap");
  const top = FRAME.height - px(g.bottom) - px(g["max-height"]);
  assert.ok(top >= BAND.bottom, `the bubbles' top at y ${top}`);
  assert.equal(g.overflow, "hidden");
});

test("C6: the strip and the bubbles fade out while they overlap Estelita, the same in every activity kind", () => {
  const IDS = ["live", "weather-line", "clock", "strip", "strip-text", "greetings", "panel"];
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(IDS);
  const overlay = ctx.FM.overlay.create(doc);
  // At 1280×720: the strip at the bottom left, the bubbles at the bottom right.
  Object.assign(doc.nodes.strip, { offsetLeft: 48, offsetTop: 599, offsetWidth: 700, offsetHeight: 81 });
  Object.assign(doc.nodes.greetings, { offsetLeft: 892, offsetTop: 560, offsetWidth: 340, offsetHeight: 120 });
  const estelitaLeft = { x: 300, y: 560, w: 160, h: 120 };
  const estelitaRight = { x: 1000, y: 560, w: 160, h: 120 };
  const away = { x: 560, y: 380, w: 160, h: 120 };
  const now = Date.now();
  overlay.messages(JSON.parse(JSON.stringify(stripMessages.defaults())));
  overlay.playing({ genre: "cumbia", vibe: "chill" });
  overlay.greetings(Array.from({ length: 8 }, (_, i) => ({ author: `@v${i}`, text: `hola ${i}` })));
  const moments = [
    ["reply", () => overlay.reply()],
    ["visit", () => overlay.visit("Estelita saluda a todo el chat")],
    ["playing", () => overlay.screen("")],
  ];
  let t = now;
  for (const [kind, start] of moments) {
    // #636: a line hidden over Estelita leaves its place, and the next one comes after a short gap.
    t += 1000;
    start();
    overlay.update(t, [estelitaLeft]);
    assert.ok(doc.nodes.strip.classList.contains("on"), `${kind}: the strip shows`);
    assert.ok(doc.nodes.strip.classList.contains("dodge"), `${kind}: the strip fades over Estelita`);
    t += 50;
    overlay.update(t, [away]);
    assert.ok(!doc.nodes.strip.classList.contains("dodge"), `${kind}: back when she moves`);
  }
  // The bubbles (the crowd's summary first) fade the same way.
  overlay.update((t += 50), [estelitaRight]);
  assert.ok(doc.nodes.greetings.children.some((b) => b.classList.contains("summary")));
  assert.ok(doc.nodes.greetings.classList.contains("dodge"));
  overlay.update((t += 50), [away]);
  assert.ok(!doc.nodes.greetings.classList.contains("dodge"));
  // A box that only grazes the strip's edge still counts: overlap is any shared pixel.
  assert.equal(ticker.overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 5, h: 5 }), true);
  assert.equal(ticker.overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 }), false);
});
