// #441: one type scale for everything on air, no on-air text under 18 px at 1280×720. The scale is defined once as
// CSS custom properties in scene/styles.css and once for the canvas in scene/type-scale.js (FM.typeScale).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./helpers/scene-sandbox.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const CSS = read("scene/styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
const W = 1280;
const H = 720;
const FLOOR = 18;

// Every rule as { selectors, decls }, in order.
const RULES = [...CSS.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => {
  const decls = {};
  for (const decl of m[2].split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) decls[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return { selectors: m[1].split(",").map((s) => s.trim()), decls };
});

// The declarations of every rule whose selector list names SELECTOR, later rules overriding earlier ones.
function declarations(selector) {
  const out = {};
  for (const rule of RULES) if (rule.selectors.includes(selector)) Object.assign(out, rule.decls);
  return out;
}

const scale = () => declarations(":root");

// A font size in px, through the scale's custom properties.
function resolvePx(value) {
  const v = /^var\((--[\w-]+)\)$/.exec(value);
  const raw = v ? scale()[v[1]] : value;
  assert.ok(raw, `${value} is not in the scale`);
  const m = /^([\d.]+)px$/.exec(raw);
  assert.ok(m, `${value} (${raw}) is not px`);
  return Number(m[1]);
}

const isPanel = (selector) => /^\.panel\b/.test(selector);
// The font-size declarations of on-air rules: every rule but the debug panel's (out of scope) and @font-face.
const onAirSizes = () => RULES.filter((r) => r.decls["font-size"] && !r.selectors.every(isPanel)).map((r) => [r.selectors.join(", "), r.decls["font-size"]]);

// A canvas context that records the fonts, the tag's background and the text, measuring text at its font's size.
function recordingContext() {
  const rec = { fonts: [], rects: [], texts: [] };
  let font = "10px sans-serif";
  const size = () => Number(/(\d+(?:\.\d+)?)px/.exec(font)[1]);
  const ctx = {
    save() {},
    restore() {},
    beginPath() {},
    fill() {},
    get font() {
      return font;
    },
    set font(v) {
      font = v;
      rec.fonts.push(v);
    },
    measureText: (text) => ({ width: String(text).length * size() * 0.6 }),
    roundRect: (x, y, w, h) => rec.rects.push({ x, y, w, h }),
    rect: (x, y, w, h) => rec.rects.push({ x, y, w, h }),
    fillText: (text, x, y) => rec.texts.push({ text, x, y, font, width: String(text).length * size() * 0.6 }),
  };
  return { ctx, rec };
}

const fontPx = (font) => Number(/(\d+(?:\.\d+)?)px/.exec(font)[1]);

test("C1: no on-air text in the stylesheet or on the canvas is under 18 px", () => {
  const sizes = onAirSizes();
  assert.ok(sizes.length >= 8, "the on-air font sizes");
  for (const [selector, value] of sizes) assert.ok(resolvePx(value) >= FLOOR, `${selector} font-size ${value} is under ${FLOOR}px`);
  for (const selector of [".weather-line", ".strip .extra", ".bubble", ".live", ".strip", ".ai-note", ".vote", ".vote-head"]) {
    assert.ok(resolvePx(declarations(selector)["font-size"]) >= FLOOR, `${selector} is under ${FLOOR}px`);
  }

  const FM = load(["type-scale.js", "estelita.js", "human.js", "life.js"]);
  const { ctx, rec } = recordingContext();
  FM.life.nameTag(ctx, "joao rio", 640, 400, { light: 1 });
  assert.ok(rec.fonts.length > 0, "the tag sets its font");
  for (const font of rec.fonts) assert.ok(fontPx(font) >= FLOOR, `the canvas font ${font} is under ${FLOOR}px`);
});
