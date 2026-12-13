const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// #320, raised again by #373: the overlay's text must read on a phone watching the 720p stream. The browser check is
// e2e/overlay.spec.ts (computed sizes, overlaps, the middle); this one reads the stylesheet's own rules.
const CSS = fs.readFileSync(path.join(__dirname, "..", "scene", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The declarations of every rule whose selector list names SELECTOR, later rules overriding earlier ones.
function declarations(selector) {
  const out = {};
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    for (const decl of m[2].split(";")) {
      const i = decl.indexOf(":");
      if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return out;
}

function px(selector, prop, inherited) {
  const value = declarations(selector)[prop] ?? (inherited && declarations(inherited)[prop]);
  assert.ok(value, `${selector} has no ${prop}`);
  const m = /^([\d.]+)px$/.exec(value);
  assert.ok(m, `${selector} ${prop} is ${value}, not px`);
  return Number(m[1]);
}

test("C1: the overlay's font sizes meet the phone floors", () => {
  const floors = [
    [".logo", 50],
    [".ai-note", 24],
    [".live", 20],
    [".credit", 18],
    [".vote-head", 20],
    [".vote-label", 24, ".vote"],
    [".vote-count", 24, ".vote"],
    [".strip", 24],
  ];
  for (const [selector, floor, inherited] of floors) {
    assert.ok(px(selector, "font-size", inherited) >= floor, `${selector} font-size is under ${floor}px`);
  }
});

test("C3: \"radio con IA\" and the Open-Meteo attribution are at least 0.85 opaque", () => {
  for (const selector of [".ai-note", ".credit"]) {
    const opacity = Number(declarations(selector).opacity);
    assert.ok(opacity >= 0.85, `${selector} opacity is ${opacity}`);
  }
});

// A line box with the default `line-height: normal` is about 1.2 times its font size.
const LINE_BOX = 1.2;

// A proxy over the stylesheet's values only: the real overlap and middle checks are e2e/overlay.spec.ts.
test("C2: \"radio con IA\" sits under the bigger logo and the mute button under it", () => {
  const safe = px(":root", "--safe");
  const top = /calc\(var\(--safe\) \+ (\d+)px\)/.exec(declarations(".ai-note").top);
  assert.ok(top, ".ai-note top is not under the logo");
  const aiNoteTop = safe + Number(top[1]);
  assert.ok(aiNoteTop >= safe + px(".logo", "font-size") * LINE_BOX, ".ai-note overlaps the logo");
  const aiNoteBottom = aiNoteTop + px(".ai-note", "font-size") * LINE_BOX;
  assert.ok(px(".mute", "top") >= aiNoteBottom, ".mute overlaps \"radio con IA\"");
});

// #373: at 24px the strip may take two lines (the AI disclosure does); the vote box sits above it, left of the middle.
test("C2: the vote clears a two-line strip and stays left of the screen's middle", () => {
  const safe = px(":root", "--safe");
  const [padTop, , padBottom] = declarations(".strip").padding.split(/\s+/).map((v) => Number(v.replace("px", "")));
  const stripTop = px(".strip", "bottom") + padTop + 2 * px(".strip", "line-height") + padBottom;
  assert.ok(px(".vote", "bottom") >= stripTop, `.vote bottom ${px(".vote", "bottom")} is under a two-line strip's top ${stripTop}`);
  assert.equal(declarations(".vote").left, "var(--safe)");
  assert.ok(safe + px(".vote", "width") <= 640, ".vote crosses the middle");
});

// #430: the pill and the weather line covered the moon. The pill is smaller and against the top edge; the weather line
// with its attribution moved under "radio con IA" at the top left.
test("C1 (#430): the pill is about 22px against the top edge, and the weather line sits under \"radio con IA\"", () => {
  const live = px(".live", "font-size");
  assert.ok(live >= 20 && live <= 24, `.live font-size is ${live}px, not about 22px`);
  assert.ok(px(".top", "top") <= 20, `.top is ${px(".top", "top")}px from the frame's top`);
  assert.equal(declarations(".top").right, "var(--safe)");

  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  const line = /<div class="ai-note">radio con IA<\/div>\s*<div id="weather-line" class="credit" hidden><span id="weather"><\/span> · Clima: Open-Meteo\.com<\/div>/;
  assert.match(html, line, "the weather line, with its attribution, comes right after \"radio con IA\"");
  const top = /<div class="top">([\s\S]*?)<\/div>\s*<\/div>/.exec(html);
  assert.ok(top, "the pill's .top block");
  assert.doesNotMatch(top[1], /weather-line/, "the weather line is no longer in .top");

  const safe = px(":root", "--safe");
  const credit = declarations(".credit");
  assert.equal(credit.position, "absolute");
  assert.equal(credit.left, "var(--safe)");
  const m = /calc\(var\(--safe\) \+ (\d+)px\)/.exec(credit.top);
  assert.ok(m, ".credit top is not under \"radio con IA\"");
  const creditTop = safe + Number(m[1]);
  const aiNoteTop = safe + Number(/calc\(var\(--safe\) \+ (\d+)px\)/.exec(declarations(".ai-note").top)[1]);
  assert.ok(creditTop >= aiNoteTop + px(".ai-note", "font-size") * LINE_BOX, ".credit overlaps \"radio con IA\"");
  const creditBottom = creditTop + px(".credit", "font-size") * LINE_BOX;
  assert.ok(px(".mute", "top") >= creditBottom, "the mute button overlaps the weather line");
});

// #369: the mouse pointer showed in the middle of the stream. ffmpeg grabs without it and the
// scene hides the page's own cursor on air; e2e/production.spec.ts checks the computed style.
test("C1 (#369): nothing on air draws a pointer", () => {
  const stream = fs.readFileSync(path.join(__dirname, "..", "infra", "stream.sh"), "utf8");
  assert.match(stream, /-f x11grab -draw_mouse 0 /, "stream.sh grabs the display with the pointer");
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  const tag = /<html\b[^>]*>/.exec(html);
  assert.ok(tag, "scene/index.html has no <html> tag");
  assert.match(tag[0], /\bclass="[^"]*\bon-air\b[^"]*"/, "the scene's <html> does not start on air");
  for (const selector of [".on-air", ".on-air *"]) {
    assert.equal(declarations(selector).cursor, "none !important", `${selector} does not hide the cursor`);
  }
});

// #421: the radio is DiloFM on air. The logo is "Dilo" with the "FM" badge, "radio con IA" stays under it, and the old
// name is nowhere in the scene's served HTML.
test("C1 (#421): the on-air logo reads DiloFM with \"radio con IA\" under it, and no DiluxOne", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.match(html, /<title>DiloFM<\/title>/);
  const logo = /<div class="logo">([^<]*)<span>([^<]*)<\/span><\/div>\s*<div class="ai-note">radio con IA<\/div>/.exec(html);
  assert.ok(logo, "the logo with its FM badge, then \"radio con IA\"");
  assert.equal(logo[2], "FM");
  assert.equal(`${logo[1]}${logo[2]}`.replace(/\s+/g, ""), "DiloFM");
  assert.doesNotMatch(html, /diluxone/i);
});

// #430: AGENTS.md's overlay rule says where the pill and the weather line are, and that they never cover the sky's discs.
test("C3 (#430): AGENTS.md's overlay rule places the pill and the weather line and keeps the moon and the sun clear", () => {
  const agents = fs.readFileSync(path.join(__dirname, "..", "AGENTS.md"), "utf8");
  const rule = agents.split("\n").find((l) => l.startsWith("- The overlay is quiet"));
  assert.ok(rule, "the overlay rule");
  assert.match(rule, /pill[^.]*top right[^.]*against the frame's top edge/, "the pill at the top right, against the top edge");
  assert.match(rule, /the weather line, [^;]*sits small under "radio con IA" at the top left/, "the weather line under \"radio con IA\" at the top left");
  assert.match(rule, /never cover the moon or the sun/, "neither covers the moon or the sun");
});
