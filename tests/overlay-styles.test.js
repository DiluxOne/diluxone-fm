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
  // #441: on-air sizes come from the type scale, custom properties on :root.
  const v = /^var\((--[\w-]+)\)$/.exec(value);
  const resolved = v ? declarations(":root")[v[1]] : value;
  assert.ok(resolved, `${selector} ${prop} is ${value}, not in :root`);
  const m = /^([\d.]+)px$/.exec(resolved);
  assert.ok(m, `${selector} ${prop} is ${value}, not px`);
  return Number(m[1]);
}

test("C1: the overlay's font sizes meet the phone floors", () => {
  const floors = [
    [".logo", 50],
    [".ai-note", 24],
    [".live", 20],
    [".vote-head", 20],
    [".vote-label", 24, ".vote"],
    [".vote-count", 24, ".vote"],
    [".strip", 28], // #564: the band's default step
    [".weather-line", 18],
    [".bubble", 22],
  ];
  for (const [selector, floor, inherited] of floors) {
    assert.ok(px(selector, "font-size", inherited) >= floor, `${selector} font-size is under ${floor}px`);
  }
});

test("C3: \"Música y Contenido con IA\" is at least 0.85 opaque", () => {
  for (const selector of [".ai-note"]) {
    const opacity = Number(declarations(selector).opacity);
    assert.ok(opacity >= 0.85, `${selector} opacity is ${opacity}`);
  }
});

// A line box with the default `line-height: normal` is about 1.2 times its font size.
const LINE_BOX = 1.2;

// A proxy over the stylesheet's values only: the real overlap and middle checks are e2e/overlay.spec.ts.
test("C2: \"Música y Contenido con IA\" sits under the bigger logo and the mute button under it", () => {
  const aiNoteTop = px(".ai-note", "top");
  assert.ok(aiNoteTop >= px(".logo", "top") + px(".logo", "font-size") * LINE_BOX, ".ai-note overlaps the logo");
  const aiNoteBottom = aiNoteTop + px(".ai-note", "font-size") * LINE_BOX;
  assert.ok(px(".mute", "top") >= aiNoteBottom, ".mute overlaps \"Música y Contenido con IA\"");
});

// #515: the vote panel takes the bottom slot and the band lifts over it while it is up (tests/strip-layout.test.js
// measures both); the panel stays within the left two thirds, like the band, so its options fit one line.
test("C2: the lifted band clears the vote panel at its tallest, and the panel stays within the left two thirds", () => {
  const safe = px(":root", "--safe");
  const voteTop = px(".vote", "bottom") + px(".vote", "max-height");
  assert.ok(px(".strip.lifted", "bottom") >= voteTop, `the lifted band's bottom ${px(".strip.lifted", "bottom")} is under the panel's top ${voteTop}`);
  assert.equal(declarations(".vote").left, "var(--safe)");
  assert.equal(declarations(".vote")["max-width"], "calc(853px - var(--safe))", ".vote's right edge at most x 853");
  assert.ok(safe >= 0);
});

// #430: the pill covered the moon, so it is smaller and against the top edge. #435: the top left keeps only the logo,
// at the pill's distance from the top, and the line under it (#578: "Música y Contenido con IA"); the weather left it (for a line under the pill, #437).
test("C1 (#430): the pill is about 22px against the top edge", () => {
  const live = px(".live", "font-size");
  assert.ok(live >= 20 && live <= 24, `.live font-size is ${live}px, not about 22px`);
  assert.ok(px(".top", "top") <= 20, `.top is ${px(".top", "top")}px from the frame's top`);
  assert.equal(declarations(".top").right, "var(--safe)");
});

test("C1 (#435): the top left shows only the logo, at the pill's distance from the top, and \"Música y Contenido con IA\"", () => {
  assert.equal(px(".logo", "top"), px(".top", "top"), "the logo is not at the pill's distance from the top");
  assert.equal(px(".top", "top"), 14);

  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.match(html, /<div class="ai-note">Música y Contenido con IA<\/div>/, "\"Música y Contenido con IA\", exactly so");
  assert.doesNotMatch(html, /radio con IA/i, "no \"Radio con IA\" left on screen");
  assert.doesNotMatch(html, /class="credit"/, "no credit line at the top left");
  assert.deepEqual(declarations(".credit"), {}, "no .credit rule left");

  const aiNoteTop = px(".ai-note", "top");
  assert.equal(aiNoteTop, px(".logo", "top") + 62, "the line 62px under the logo's top");
  assert.ok(px(".mute", "top") >= aiNoteTop + px(".ai-note", "font-size") * LINE_BOX, "the mute button overlaps the line");
});

// #437: the weather is back at the top right, as one fixed line right under the pill, smaller and fainter than it.
test("C1 (#437): the weather line sits right under the pill, smaller and fainter, hidden until a reading", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  const top = /<div class="top">([\s\S]*?)\n {6}<\/div>/.exec(html);
  assert.ok(top, "the .top column");
  const children = [...top[1].matchAll(/^ {8}<div ([^>]*)>/gm)].map((m) => m[1]);
  assert.equal(children.length, 3, "the pill, the weather line and the holiday banner, nothing else");
  assert.match(children[0], /id="live"/, "the pill first");
  assert.match(children[1], /^id="weather-line" class="weather-line" hidden$/, "the weather line right after the pill, hidden by default");
  assert.match(children[2], /^id="holiday-banner" class="holiday-banner" hidden$/, "the holiday banner last, hidden by default");
  assert.equal(declarations(".top")["align-items"], "flex-end", "the column right-aligns the line with the pill");

  const line = declarations(".weather-line");
  assert.ok(px(".weather-line", "font-size") < px(".live", "font-size"), "the line's text is not smaller than the pill's");
  assert.ok(Number(line.opacity) < 1, `.weather-line opacity is ${line.opacity}`);
  assert.ok(Number(line.opacity) >= 0.6, "the line still reads at 720p");
  assert.equal(line.display, undefined, "a display would beat the hidden attribute");
  assert.equal(declarations(".weather-line.dodge").opacity, "0", "the line fades with the pill");
  assert.equal(declarations(".live.dodge").opacity, "0");
  assert.equal(declarations(".holiday-banner.dodge").opacity, "0", "the holiday banner fades with them (#690)");
});

// #690: the holiday banner is the column's last row, quiet like the weather line and told from it by its color.
test("#690: the holiday banner's row is the weather line's distance down, 18 px, clipped, with a color of its own", () => {
  const { COLORS } = require("../scene/holiday-banner.js");
  const row = declarations(".holiday-banner");
  assert.equal(px(".holiday-banner", "margin-top"), px(".weather-line", "margin-top"), "the weather line's distance");
  assert.equal(px(".holiday-banner", "font-size"), 18);
  assert.equal(row.overflow, "hidden", "the text shows only inside the row");
  assert.equal(row["white-space"], "nowrap", "the texts on one line");
  assert.equal(row.background, undefined, "no background");
  assert.equal(row.display, undefined, "a display would beat the hidden attribute");
  const colors = COLORS.map((c) => declarations(`.holiday-banner.color-${c}`).color);
  for (const color of colors) assert.match(color || "", /^#[0-9a-f]{6}$/, "each color has its class");
  assert.equal(new Set([...colors, declarations(":root")["--ink"]]).size, COLORS.length + 1, "all different, none the weather line's");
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

// #578: the radio is Dilo Radio on air. The logo is "Dilo" with the badge, which reads "Radio" in the page and shows
// "RADIO" through text-transform (the same font, colours, padding and size as the old "FM" badge), "Música y Contenido
// con IA" stays under it, and no old name is in the scene's served HTML.
test("C1 (#578): the on-air logo reads Dilo Radio with the RADIO badge and \"Música y Contenido con IA\" under it", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  assert.match(html, /<title>Dilo Radio<\/title>/);
  const logo = /<div class="logo">([^<]*)<span>([^<]*)<\/span><\/div>\s*<div class="ai-note">Música y Contenido con IA<\/div>/.exec(html);
  assert.ok(logo, "the logo with its badge, then \"Música y Contenido con IA\"");
  assert.equal(logo[1], "Dilo ");
  assert.equal(logo[2], "Radio");
  assert.equal(declarations(".logo span")["text-transform"], "uppercase", "the badge shows RADIO");
  assert.equal(declarations(".logo span").background, "var(--sea)", "the badge keeps its colour");
  assert.equal(declarations(".logo span").padding, "0 12px 4px", "the badge keeps its padding");
  assert.equal(declarations(".logo span")["font-size"], undefined, "the badge keeps the logo's size");
  assert.equal(px(".logo", "font-size"), 50, "the logo keeps --type-logo");
  assert.equal(Number(declarations(".ai-note").opacity), 0.9, "the line keeps its 0.9 opacity");
  assert.doesNotMatch(html, /diluxone|dilofm|\bFM</i);
});

// #430: AGENTS.md's overlay rule says where the pill is and that it never covers the sky's discs. #435: the logo at the
// pill's distance from the top with "Música y Contenido con IA" under it (#578). #437: the weather is one fixed line right under the pill,
// with its attribution, and no longer a strip message.
test("C6 (#437): AGENTS.md's overlay rule puts the weather in a fixed line under the pill, and the strip rule drops it", () => {
  const agents = fs.readFileSync(path.join(__dirname, "..", "AGENTS.md"), "utf8");
  const rule = agents.split("\n").find((l) => l.startsWith("- The overlay is quiet"));
  assert.ok(rule, "the overlay rule");
  assert.match(rule, /pill[^.]*top right[^.]*against the frame's top edge/, "the pill at the top right, against the top edge");
  assert.match(rule, /logo[^.]*same distance from the top as the pill/, "the logo at the pill's distance from the top");
  assert.match(rule, /"Música y Contenido con IA"/, "\"Música y Contenido con IA\", exactly so");
  assert.match(rule, /weather is one fixed[^.]*line right under the pill[^.]*"20 °C · parcialmente nublado · Clima: Open-Meteo\.com"[^.]*attribution/, "the weather as a fixed line under the pill with its attribution");
  assert.match(rule, /never covers the moon or the sun/, "the pill never covers the moon or the sun");
  assert.doesNotMatch(rule, /bottom strip message|no fixed weather line/, "no strip weather left in the overlay rule");
  assert.match(rule, /holiday banner \(#690[^.]*`scene\/holiday-banner\.js`/, "the holiday banner, the top right's other text");
  const strip = agents.split("\n").find((l) => l.startsWith("- The bottom strip rotates"));
  assert.ok(strip, "the strip rule");
  assert.doesNotMatch(strip, /weather|Open-Meteo|Clima/i, "the strip rule no longer names the weather");
});
