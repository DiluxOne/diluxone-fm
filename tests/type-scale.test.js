// #441: one type scale for everything on air, no on-air text under 18 px at 1280×720. The scale is defined once as
// CSS custom properties in scene/styles.css and once for the canvas in scene/type-scale.js (FM.typeScale).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, seeded } = require("./helpers/scene-sandbox.js");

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
  for (const selector of [".weather-line", ".holiday-banner", ".bubble", ".live", ".strip", ".ai-note", ".vote", ".vote-head"]) {
    assert.ok(resolvePx(declarations(selector)["font-size"]) >= FLOOR, `${selector} is under ${FLOOR}px`);
  }

  const FM = load(["type-scale.js", "estelita.js", "human.js", "life.js"]);
  const { ctx, rec } = recordingContext();
  FM.life.nameTag(ctx, "joao rio", 640, 400, { light: 1 });
  assert.ok(rec.fonts.length > 0, "the tag sets its font");
  for (const font of rec.fonts) assert.ok(fontPx(font) >= FLOOR, `the canvas font ${font} is under ${FLOOR}px`);
});

// A context that records like recordingContext and accepts every other call.
function sceneContext() {
  const { ctx, rec } = recordingContext();
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const extra = { createRadialGradient: () => gradient, createLinearGradient: () => gradient };
  return {
    rec,
    ctx: new Proxy(ctx, {
      get: (target, key) => (key in target ? target[key] : extra[key] || noop),
      set: (target, key, value) => {
        if (key === "font") target.font = value;
        return true;
      },
    }),
  };
}

// Each tag painted with `name`: its font, background and text, from the recording. Its background is the one under
// its text centred on it: a person who steps a little between two recorded frames (#606: the owner's weight shift)
// leaves the backgrounds of both frames under the same point.
function tagsOf(rec, name) {
  const off = (t, r) => Math.abs(r.x + r.w / 2 - (t.x + t.width / 2));
  const under = (t) => rec.rects.filter((r) => t.x > r.x && t.x < r.x + r.w && t.y > r.y && t.y < r.y + r.h).sort((a, b) => off(t, a) - off(t, b))[0];
  return rec.texts.filter((t) => t.text === name).map((t) => ({ ...t, rect: under(t) }));
}

function assertTag(tag, label) {
  assert.equal(fontPx(tag.font), FLOOR, `${label}: the tag's text is ${tag.font}, not 18px`);
  const r = tag.rect;
  assert.ok(r, `${label}: the tag has no background under its text`);
  assert.ok(r.w > tag.width + 8, `${label}: the background (${r.w}) does not fit the text (${tag.width}) and its padding`);
  assert.ok(r.h > FLOOR, `${label}: the background is ${r.h}px high`);
  assert.ok(r.x >= 0 && r.x + r.w <= W && r.y >= 0 && r.y + r.h <= H, `${label}: the tag ${JSON.stringify(r)} leaves the frame`);
  assert.ok(tag.x >= r.x && tag.x + tag.width <= r.x + r.w, `${label}: the text overflows its background`);
}

const FRAME = 1000 / 30;

// Runs the beach with one request and records every tag painted with NAME.
function tagsDuring(request, name, seconds) {
  const FM = load(["type-scale.js", "estelita.js", "human.js", "life.js"]);
  const life = FM.life.create({ random: seeded(3) });
  const dog = FM.estelita.create({ random: seeded(4) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 84, light: 1, period: "day", life };
  const { ctx, rec } = sceneContext();
  FM.life.interaction(request);
  for (let i = 0; i < 30 * seconds; i++) {
    const t = i * FRAME;
    dog.update(1 / 30, t, env);
    life.update(1 / 30, t, env, dog.info());
    if (i % 15 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
  }
  return tagsOf(rec, name);
}

test("C2: a visitor's and a walker's name tag are 18 px, on a background that fits them, inside the frame", () => {
  const visitor = tagsDuring({ kind: "greet", name: "joao rio" }, "joao rio", 60);
  assert.ok(visitor.length > 0, "the visitor's tag was drawn");
  for (const tag of visitor) assertTag(tag, "visitor");

  const walker = tagsDuring({ kind: "play_friend", name: "Rogelio", friend: { name: "Toby", breed: "golden", color: "golden" } }, "Rogelio", 90);
  assert.ok(walker.length > 0, "the walker's tag was drawn");
  for (const tag of walker) assertTag(tag, "walker");

  // Near every edge of the frame, the tag stays whole inside it.
  const FM = load(["type-scale.js", "estelita.js", "human.js", "life.js"]);
  const long = "un nombre bastante largo";
  for (const [cx, bottom] of [[0, 400], [W, 400], [640, 0], [640, H + 40], [0, 0], [W, H]]) {
    const { ctx, rec } = recordingContext();
    FM.life.nameTag(ctx, long, cx, bottom, { light: 0.2 });
    const [tag] = tagsOf(rec, long);
    assertTag(tag, `at (${cx}, ${bottom})`);
  }
});

const weight = (selector) => Number(declarations(selector)["font-weight"] || 400);
const opacity = (selector) => Number(declarations(selector).opacity ?? 1);

test("C3: the weather line is 18 px, at least 0.9 opaque, and still quieter than the pill", () => {
  const line = resolvePx(declarations(".weather-line")["font-size"]);
  const pill = resolvePx(declarations(".live")["font-size"]);
  assert.equal(line, 18, "the weather line's size");
  assert.ok(opacity(".weather-line") >= 0.9, `.weather-line opacity is ${opacity(".weather-line")}`);
  assert.ok(line <= pill, "the weather line is bigger than the pill");
  assert.ok(weight(".weather-line") < weight(".live") || opacity(".weather-line") < opacity(".live"), "the weather line is as loud as the pill");
  assert.equal(declarations(".weather-line.dodge").opacity, "0", "the line still fades over the moon or the sun");
});

test("C4: greeting and dedication bubbles are 22 px, at the bottom right corner, fading over Estelita", () => {
  assert.equal(resolvePx(declarations(".bubble")["font-size"]), 22, "the bubble's text size");
  const greetings = declarations(".greetings");
  assert.equal(greetings.right, "var(--safe)", "the greetings column at the right edge");
  assert.ok(greetings.bottom && greetings.top === undefined && greetings.left === undefined, "the greetings column anchored at the bottom");
  assert.ok(Number(/^(\d+)px$/.exec(greetings.width)[1]) + 48 <= 640, "the greetings column never reaches the middle");
  assert.equal(declarations(".greetings.dodge").opacity, "0", "the greetings fade while they would cover Estelita");
});

// The canvas scale's keys as the CSS custom properties' names: voteHead is --type-vote-head.
const cssName = (key) => `--type-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

test("C5: every on-air font size comes from the one scale, and the canvas copy equals it", () => {
  for (const [selector, value] of onAirSizes()) assert.match(value, /^var\(--type-[\w-]+\)$/, `${selector} font-size ${value} is not from the scale`);

  const FM = load(["type-scale.js"]);
  const css = Object.fromEntries(Object.entries(scale()).filter(([k]) => k.startsWith("--type-")).map(([k, v]) => [k, resolvePx(v)]));
  const canvas = Object.fromEntries(Object.entries(FM.typeScale).map(([k, v]) => [cssName(k), v]));
  assert.deepEqual(canvas, css, "FM.typeScale is not the CSS scale");
  for (const v of Object.values(css)) assert.ok(v >= FLOOR, `a scale step of ${v}px is under ${FLOOR}px`);

  // Every canvas font reads the scale; the one exception is Estelita's snore "z", a drawing, not text.
  for (const file of ["scene/life.js", "scene/estelita.js"]) {
    for (const m of read(file).matchAll(/\bctx\.font\s*=\s*([^;]+);/g)) {
      if (file === "scene/estelita.js" && m[1] === '"600 15px Figtree, sans-serif"') continue;
      assert.match(m[1], /FM\.typeScale|\bsize\b/, `${file}: ${m[0]} is not from the scale`);
      assert.doesNotMatch(m[1], /\d+px/, `${file}: ${m[0]} has a literal size`);
    }
  }
  assert.match(read("scene/life.js"), /const size = \(FM\.typeScale && FM\.typeScale\.tag\)/, "the name tag reads FM.typeScale.tag");

  const html = read("scene/index.html");
  const at = (src) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at("type-scale.js") > 0 && at("type-scale.js") < at("estelita.js") && at("type-scale.js") < at("life.js"), "type-scale.js loads before its readers");
});

test("C6: AGENTS.md's overlay rule says no on-air text is under 18 px at 1280×720", () => {
  const rule = read("AGENTS.md").split("\n").find((l) => l.startsWith("- The overlay is quiet"));
  assert.ok(rule, "the overlay rule");
  assert.match(rule, /No on-air text is under 18 px at 1280×720/, "the 18 px minimum");
  assert.match(rule, /`scene\/styles\.css`[^.]*`scene\/type-scale\.js`/, "where the one type scale lives");
});

// #564 C5: the band's steps are on the one scale (24, 28 and 32 px), the default 28 px; a capture scaled to 640×360,
// the size YouTube's player takes with the chat open, still shows the band's text at 14 px or more.
test("C5: the band's default step is 28 px, 14 px in a capture scaled to 640×360", () => {
  const { typeScale } = load(["type-scale.js"]);
  const steps = { "--type-band-normal": "bandNormal", "--type-band": "band", "--type-band-xl": "bandXl" };
  for (const [prop, key] of Object.entries(steps)) assert.equal(resolvePx(`var(${prop})`), typeScale[key], `${prop} = FM.typeScale.${key}`);
  assert.deepEqual([typeScale.bandNormal, typeScale.band, typeScale.bandXl], [24, 28, 32]);
  assert.equal(resolvePx(declarations(".strip")["font-size"]), typeScale.band, "the band's default is the 28 px step");
  const scaled = (typeScale.band * 640) / W;
  assert.equal(scaled, 14);
  assert.ok(scaled >= 14, `${scaled}px at 640×360`);
  assert.equal((360 / H) * 2, 1, "640×360 is half of 1280×720 both ways");
});
