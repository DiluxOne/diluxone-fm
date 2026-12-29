// The bottom band shows every message whole (#318): no text cut with an ellipsis, a width bounded to the left two
// thirds of the frame. Since #564 its text is its own step of the type scale, 28 px at 1280×720 by default (24 or 32
// px by its setting), a longer text in two lines, and the vote panel takes the bottom slot under it only at its moments
// (#515), never higher than the old strip's top and never in the frame's middle band (rows 240 to 480).
const test = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, RIGHT_MAX, ROOT, SIZES, rule, px, fontSize, strip, band, panel, OLD_STRIP, longestLines } = require("./helpers/strip-layout");
const stripMessages = require("../scene/strip-messages.js");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");

const MIDDLE = { top: FRAME.height / 3, bottom: (FRAME.height * 2) / 3 }; // rows 240..480

test("C1: the band never cuts its text with an ellipsis", () => {
  const s = rule(".strip");
  assert.equal(s["box-sizing"], "border-box", "max-width counts the padding and the border");
  assert.match(s["line-height"] || "", /^[\d.]+em$/, "a line height in proportion to the size, so one line has a definite height");
  const text = rule(".strip #strip-text");
  assert.ok(text, "the text has its own rule");
  assert.notEqual(text["text-overflow"], "ellipsis");
  assert.notEqual(text.overflow, "hidden");
  assert.equal(rule(".strip .extra"), null, "no second countdown on the band (#515)");
});

// #564 C1: every kind of line the band shows (what plays, the vote, how to take part, the visits, the reply line, the
// AI disclosure, the tips, the nap note, the custom messages and Claude's line) uses the band's one size rule: 28 px
// by default, from the type scale; a kind changes only its accent and weight.
const KIND_CLASSES = ["round", "track", "tip", "nap", "visit", "reply", "playing", "vote-line", "howto"];

test("C1: every kind of line is the band's 28 px default step of the type scale", () => {
  assert.equal(ROOT["--type-band"], "28px", "the band's default step");
  assert.equal(rule(".strip")["font-size"], "var(--type-band)");
  assert.equal(rule(`.strip.${SIZES.large}`)["font-size"], "var(--type-band)", "large is the default");
  assert.equal(fontSize(), 28);
  for (const kind of KIND_CLASSES) {
    for (const selector of [`.strip.${kind}`, `.strip.${kind} #strip-text`]) {
      const r = rule(selector);
      assert.ok(!r || r["font-size"] === undefined, `${selector} keeps the band's size`);
    }
  }
  for (const k of ["font-size", "line-height"]) assert.equal(rule(".strip #strip-text")[k], undefined, `the text inherits the band's ${k}`);
  // The box in proportion: its line height and padding in em, so they grow with the size.
  for (const v of rule(".strip").padding.split(/\s+/)) assert.match(v, /^[\d.]+em$/, `padding ${v}`);
  assert.ok(rule(".strip").transition.includes("font-size"), "a size change is interpolated");
});

// #564 C2: the longest text each kind allows shows whole in at most two lines at every size of the band (24, 28 and 32
// px, never smaller), inside the left two thirds of the frame and below its middle third, at the bottom and lifted.
test("C2: the longest text of every kind fits two lines at 24, 28 and 32 px, outside the middle third", () => {
  const steps = { normal: 24, large: 28, xlarge: 32 };
  for (const [size, step] of Object.entries(steps)) {
    assert.equal(fontSize(size), step, `${size} is ${step}px`);
    assert.ok(fontSize(size) >= 24, "never under 24px");
    const s = strip(size);
    assert.ok(s.right <= RIGHT_MAX, `${size}: right edge ${s.right}`);
    for (const [kind, text] of longestLines(stripMessages)) {
      assert.ok(text, `${kind} has a longest line`);
      assert.ok(text.length <= s.twoLines, `${size} ${kind}: "${text}" (${text.length}) > two lines of ${s.oneLine}`);
    }
    const two = band(size, 2);
    assert.ok(two.top >= MIDDLE.bottom, `${size}: two lines' top at y ${two.top}`);
    assert.ok(two.liftedTop >= MIDDLE.bottom, `${size}: two lifted lines' top at y ${two.liftedTop}`);
    assert.ok(two.bottom <= FRAME.height, "inside the frame");
  }
});

test("C5: the panel takes the bottom slot, never higher than the old strip's top, and the band lifts right above it", () => {
  const p = panel();
  assert.equal(p.rule.left, "var(--safe)");
  assert.equal(p.rule.overflow, "hidden", "the panel never grows past its cap");
  assert.ok(p.top >= OLD_STRIP.top, `the panel's top at y ${p.top}, above the old strip's top ${OLD_STRIP.top}`);
  assert.ok(p.bottom <= FRAME.height, "on screen");
  assert.ok(p.right <= RIGHT_MAX, `the panel's right edge ${p.right} > ${RIGHT_MAX}`);
  const b = band();
  // With the panel hidden the band is at the very bottom, as low as the panel; while it is up the band is over it.
  assert.equal(b.bottom, p.bottom, "the band at the very bottom while the panel is hidden");
  assert.ok(b.liftedBottom <= p.top, `the lifted band's bottom y ${b.liftedBottom} overlaps the panel's top ${p.top}`);
  assert.ok(p.top - b.liftedBottom <= 12, "right above the panel");
  assert.ok(rule(".strip").transition.includes("bottom"), "the band moves up and down interpolated");
});

test("C5: nothing of the band or the panel is in rows 240 to 480", () => {
  const b = band();
  const p = panel();
  for (const [what, top] of [["the band", b.top], ["the lifted band", b.liftedTop], ["the panel", p.top]]) {
    assert.ok(top >= MIDDLE.bottom, `${what}'s top at y ${top}`);
  }
});

test("C3: the band stays in the bottom-left corner, right edge within the left two thirds, away from the pill", () => {
  const s = rule(".strip");
  assert.equal(s.left, "var(--safe)");
  assert.equal(s.top, undefined);
  assert.equal(s.right, undefined);
  const { right } = strip();
  assert.ok(right <= RIGHT_MAX, `right edge ${right} > ${RIGHT_MAX}`);
  // A long word wraps inside the box instead of pushing it wider or spilling out of it (#318: never cut).
  const text = rule(".strip #strip-text");
  assert.equal(text["overflow-wrap"], "anywhere");
  assert.equal(text["min-width"], "0");
  assert.equal(text.flex, "1 1 auto");
  // The pill stays at the top right, against the frame's top edge (#430).
  const top = rule(".top");
  assert.equal(top.right, "var(--safe)");
  assert.equal(top.top, "14px");
  assert.equal(top.left, undefined);
});

// #564 C3: while the vote panel is up the band lifts right above it, at every size and in two lines, never over the
// panel (top y 599 at its tallest) and never into rows 240 to 480; the panel keeps its place and sizes.
test("C3: the lifted band at every size sits between row 480 and the panel's top", () => {
  const p = panel();
  assert.equal(p.top, 599, "the panel keeps its place");
  assert.equal(rule(".vote")["font-size"], "var(--type-body)", "the panel keeps its sizes");
  for (const size of Object.keys(SIZES)) {
    for (const lines of [1, 2]) {
      const b = band(size, lines);
      assert.ok(b.liftedBottom <= p.top, `${size}, ${lines} line(s): the lifted band's bottom y ${b.liftedBottom} over the panel's top ${p.top}`);
      assert.ok(b.liftedTop >= MIDDLE.bottom, `${size}, ${lines} line(s): the lifted band's top y ${b.liftedTop}`);
    }
  }
  // The one-line fallback: one line, never cut (a text that does not fit waits for the panel to leave).
  // The overlay's guard reads the lifted band's settled top from the same distance the rule sets.
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"]);
  assert.equal(rule(".strip.lifted").bottom, `${ctx.FM.overlay.LIFTED_BOTTOM}px`);
  const one = rule(".strip.one-line #strip-text");
  assert.ok(one, "the band has a one-line rule");
  assert.equal(one["white-space"], "nowrap");
});

// The guard the maintainer asked for (#564): if the lifted band would reach row 480 while the panel is up, it shows one
// line until the panel leaves, and a line that does not fit one waits rather than being cut.
test("C3: a lifted band that would reach row 480 shows one line until the panel leaves", () => {
  // The overlay's rotation starts at the real clock (`Date.now()` in overlay.create), so the test's times follow it: a
  // fixed date stops showing any line once the real day passes it.
  const T0 = Date.now() + 1000;
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"]);
  const overlay = ctx.FM.overlay.create(doc);
  const { strip: band, "strip-text": text } = doc.nodes;
  overlay.messages(stripMessages.defaults().map((m) => (m.id === "playing" ? m : { ...m, enabled: false })), T0);
  overlay.playing({ genre: "reggae", vibe: "upbeat" });
  const options = [1, 2, 3].map((n) => ({ n, value: ["cumbia", "rock", "pop"][n - 1], label: ["Cumbia", "Rock", "Pop"][n - 1], votes: 0 }));
  const vote = { type: "vote", endsAt: T0 + 30 * 60_000, closesAt: T0 + 25 * 60_000, fields: [], options };
  // Room to spare: two lines, the panel up.
  Object.assign(band, { offsetLeft: 48, offsetTop: 503, offsetWidth: 700, offsetHeight: 90 });
  Object.assign(text, { scrollWidth: 600, clientWidth: 640 });
  overlay.vote(vote, T0);
  overlay.update(T0 + 100, []);
  assert.ok(band.classList.contains("lifted"), "the panel is up and the band over it");
  assert.ok(band.classList.contains("on"));
  assert.ok(!band.classList.contains("one-line"), "two lines while they stay below row 480");
  // Two lines that would reach row 480 once the band settles over the panel: one line, even while its lift is still
  // moving (`offsetTop` still low), and kept while the panel stays up even once it measures lower.
  Object.assign(band, { offsetTop: 590, offsetHeight: 123 });
  overlay.update(T0 + 200, []);
  assert.ok(band.classList.contains("one-line"), "one line");
  assert.ok(band.classList.contains("on"), "the line fits one line, so it shows");
  Object.assign(band, { offsetTop: 548, offsetHeight: 45 });
  overlay.update(T0 + 300, []);
  assert.ok(band.classList.contains("one-line"), "until the panel leaves");
  // A line that does not fit one line waits, whole, rather than show cut.
  Object.assign(text, { scrollWidth: 900, clientWidth: 750 });
  overlay.update(T0 + 400, []);
  assert.ok(!band.classList.contains("on"), "a longer line waits for the panel to leave");
  // The panel leaves (its opening moment is 15 s): the band is back at the bottom, in two lines when it needs them.
  overlay.update(T0 + 60_000, []);
  assert.ok(!band.classList.contains("lifted"));
  assert.ok(!band.classList.contains("one-line"), "two lines again once the panel leaves");
  assert.ok(band.classList.contains("on"));
});
