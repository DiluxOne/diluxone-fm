// The bottom band shows every message whole (#318): no text cut with an ellipsis, a width bounded to the left two
// thirds of the frame. Since #515 it is a thin band of one line at the type scale's smallest on-air size (18 px at
// 1280×720), at most half the old two-line strip's height, and the vote panel takes the bottom slot under it only at
// its moments, never higher than the old strip's top and never in the frame's middle band (rows 240 to 480).
const test = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, RIGHT_MAX, rule, px, strip, band, panel, OLD_STRIP } = require("./helpers/strip-layout");
const stripMessages = require("../scene/strip-messages.js");

const MIDDLE = { top: FRAME.height / 3, bottom: (FRAME.height * 2) / 3 }; // rows 240..480

test("C1: the band never cuts its text with an ellipsis", () => {
  const s = rule(".strip");
  assert.equal(s["box-sizing"], "border-box", "max-width counts the padding and the border");
  assert.match(s["line-height"] || "", /^\d+px$/, "a fixed line height, so one line has a definite height");
  const text = rule(".strip #strip-text");
  assert.ok(text, "the text has its own rule");
  assert.notEqual(text["text-overflow"], "ellipsis");
  assert.notEqual(text.overflow, "hidden");
  assert.equal(rule(".strip .extra"), null, "no second countdown on the band (#515)");
});

test("C5: the band is one line at 18 px or more, at most half the old two-line strip's height", () => {
  const b = band();
  assert.ok(b.fontSize >= 18, `the band's text is ${b.fontSize}px`);
  assert.equal(rule(".strip")["font-size"], "var(--type-small)", "the type scale's smallest on-air size");
  assert.ok(b.height <= OLD_STRIP.height / 2, `the band is ${b.height}px high, over half of ${OLD_STRIP.height}px`);
  // One line holds the form's longest text, and every default message.
  const s = strip();
  assert.ok(s.oneLine >= stripMessages.LIMITS.textMax, `one line holds ${s.oneLine} characters, under ${stripMessages.LIMITS.textMax}`);
  for (const item of stripMessages.defaults()) {
    for (const text of item.texts) assert.ok(text.length <= s.oneLine, `${item.id}: "${text}" (${text.length}) > ${s.oneLine}`);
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
