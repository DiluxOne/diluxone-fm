// The bottom strip shows every message whole (#318): no single line forced with an ellipsis, a width bounded to
// the left two thirds of the frame, and the default messages short enough for it: at #373's 24px the AI disclosure
// takes two lines, the tips and the nap note one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { RIGHT_MAX, rule, strip } = require("./helpers/strip-layout");
const stripMessages = require("../scene/strip-messages.js");

test("C1: the strip never cuts its text with an ellipsis or forces a single line", () => {
  const s = rule(".strip");
  assert.notEqual(s["white-space"], "nowrap", "the strip may wrap");
  assert.equal(s["box-sizing"], "border-box", "max-width counts the padding and the border");
  assert.match(s["line-height"] || "", /^\d+px$/, "a fixed line height, so two lines have a definite height");
  const text = rule(".strip #strip-text");
  assert.ok(text, "the text has its own rule");
  assert.notEqual(text["text-overflow"], "ellipsis");
  assert.notEqual(text.overflow, "hidden");
  assert.equal(text["white-space"], "normal");
  assert.equal(rule(".strip .extra")["white-space"], "nowrap", "the countdown stays on one line");
});

test("C1: the strip's right edge stays within the left two thirds, and every default message fits in it", () => {
  const s = strip();
  assert.ok(s.right <= RIGHT_MAX, `right edge ${s.right} > ${RIGHT_MAX}`);
  assert.ok(s.oneLine >= 46, `one line holds ${s.oneLine} characters`);
  for (const item of stripMessages.defaults()) {
    const room = item.kind === "ai" ? s.twoLines : s.oneLine;
    for (const text of item.texts) assert.ok(text.length <= room, `${item.id}: "${text}" (${text.length}) > ${room}`);
  }
  const ai = stripMessages.defaults().find((m) => m.kind === "ai").texts[0];
  assert.equal(ai, "Esta música es creada con inteligencia artificial en tiempo real");
});

test("C3: the strip stays in the bottom-left corner, right edge within the left two thirds, away from the pill", () => {
  const s = rule(".strip");
  assert.equal(s.left, "var(--safe)");
  assert.match(s.bottom || "", /^\d+px$/, "anchored to the bottom");
  assert.equal(s.top, undefined);
  assert.equal(s.right, undefined);
  const { right } = strip();
  assert.ok(right <= RIGHT_MAX, `right edge ${right} > ${RIGHT_MAX}`);
  // A long word wraps inside the box instead of pushing it wider or spilling out of it.
  const text = rule(".strip #strip-text");
  assert.equal(text["overflow-wrap"], "anywhere");
  assert.equal(text["min-width"], "0");
  assert.equal(text.flex, "1 1 auto");
  assert.equal(rule(".strip .extra").flex, "none");
  // The pill stays at the top right, against the frame's top edge (#430).
  const top = rule(".top");
  assert.equal(top.right, "var(--safe)");
  assert.equal(top.top, "14px");
  assert.equal(top.left, undefined);
});
