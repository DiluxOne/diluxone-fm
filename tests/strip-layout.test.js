// The bottom band shows every message whole (#318): no text cut with an ellipsis, a width bounded to the left two
// thirds of the frame. Since #564 its text is its own step of the type scale, 28 px at 1280×720 by default (24 or 32
// px by its setting), a longer text in two lines, and the vote panel takes the bottom slot under it only at its moments
// (#515), never higher than the old strip's top and never in the frame's middle band (rows 240 to 480).
const test = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, RIGHT_MAX, ROOT, SIZES, rule, px, fontSize, strip, band, panel, OLD_STRIP, longestLines } = require("./helpers/strip-layout");
const stripMessages = require("../scene/strip-messages.js");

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
