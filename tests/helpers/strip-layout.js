// The bottom band's and the vote panel's geometry as scene/styles.css writes it, and the character budget that
// follows from it (#318, #373, #515, #564). Measured in Chromium with Figtree 600: ordinary Rioplatense sentences
// (accents, capitals, commas) average under 0.47em a character (the form's longest texts, 90 characters, take 708 to
// 733px at 18px). Since #564 the band's size is a setting (24, 28 or 32 px, `.strip.size-…`), its line height and
// padding in em, and a text longer than a line wraps to two. e2e/strip.spec.ts checks the same thing rendered.
const fs = require("node:fs");
const path = require("node:path");

const CSS = fs.readFileSync(path.join(__dirname, "..", "..", "scene", "styles.css"), "utf8");
const FRAME = { width: 1280, height: 720 };
const RIGHT_MAX = Math.floor((FRAME.width * 2) / 3); // 853: the strip stays in the left two thirds
const CHAR_EM = 0.47;
// The strip before #515, at 1280×720: 50px high with one line (a 31px line and 19px of padding), its top at y 599
// with two. The band is at most half that height, and the vote panel never higher than that top.
const OLD_STRIP = { height: 50, top: 599 };

// The declarations of the rule whose selector is exactly `selector`.
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = CSS.match(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!m) return null;
  const decls = {};
  for (const part of m[1].replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) decls[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return decls;
}

const SAFE = Number(rule(":root")["--safe"].replace("px", ""));

const ROOT = rule(":root");

// A length in px: "805px", a custom property of :root ("var(--safe)", the type scale's "var(--type-small)", #441), an
// em length when the font size `em` is given ("0.15em", #564), or a calc() adding and subtracting px values and those
// properties.
function px(value, em) {
  const expr = value
    .trim()
    .replace(/var\((--[\w-]+)\)/g, (all, name) => (ROOT[name] && /^[\d.]+px$/.test(ROOT[name]) ? ROOT[name] : all))
    .replace(/(-?[\d.]+)em\b/g, (all, n) => (em === undefined ? all : `${Number(n) * em}px`))
    .replace(/^calc\((.*)\)$/, "$1");
  const terms = expr.match(/^\s*(-?[\d.]+)px((?:\s+[+-]\s+[\d.]+px)*)\s*$/);
  if (!terms) throw new Error(`not a px length: ${value}`);
  let total = Number(terms[1]);
  for (const [, op, n] of terms[2].matchAll(/([+-])\s+([\d.]+)px/g)) total += op === "+" ? Number(n) : -Number(n);
  return total;
}

// The band's size settings (#564) and the class each one puts on it; "large" is the default, `.strip`'s own size.
const SIZES = { normal: "size-normal", large: "size-large", xlarge: "size-xlarge" };

// The band's font size in px at a size setting: the size class's own font size, else `.strip`'s.
function fontSize(size = "large") {
  const own = rule(`.strip.${SIZES[size]}`);
  return px((own && own["font-size"]) || rule(".strip")["font-size"]);
}

function strip(size = "large") {
  const s = rule(".strip");
  const em = fontSize(size);
  const pad = s.padding.split(/\s+/).map((v) => px(v, em)); // top right bottom left
  const border = px(s["border-left"].split(/\s+/)[0]);
  const maxWidth = px(s["max-width"]);
  const content = maxWidth - pad[1] - pad[3] - border;
  const oneLine = Math.floor(content / (CHAR_EM * em));
  return { rule: s, fontSize: em, left: px(s.left), maxWidth, right: px(s.left) + maxWidth, content, oneLine, twoLines: 2 * oneLine };
}

// The band at `lines` lines (one or two) and a size setting, in frame rows (y): where it sits with the panel hidden and
// lifted over it (`.strip.lifted`).
function band(size = "large", lines = 1) {
  const s = rule(".strip");
  const em = fontSize(size);
  const pad = s.padding.split(/\s+/).map((v) => px(v, em));
  const height = lines * px(s["line-height"], em) + pad[0] + pad[2];
  const bottom = FRAME.height - px(s.bottom);
  const lifted = rule(".strip.lifted");
  const liftedBottom = FRAME.height - px(lifted ? lifted.bottom : s.bottom);
  return { rule: s, fontSize: em, height, bottom, top: bottom - height, liftedBottom, liftedTop: liftedBottom - height };
}

// The vote panel at its tallest, in frame rows (y): its height is capped (`max-height`, the padding counted).
function panel() {
  const p = rule(".vote");
  const bottom = FRAME.height - px(p.bottom);
  const left = px(p.left);
  if (p["box-sizing"] !== "border-box") throw new Error(".vote's max-height must count its padding");
  return { rule: p, bottom, top: bottom - px(p["max-height"]), left, right: left + px(p["max-width"] || p.width) };
}

// The longest text each kind of line allows (#564 C2), from the limits that bound it: a stored message at the form's
// maximum (the AI disclosure, the tips, the nap note, how to take part and the custom ones), Claude's screen line (60,
// schema/round.schema.json), a track's announcement (its title at 48), what plays with a library track's name at its 40,
// the vote line at its fitted maximum, a crowd visit naming three people at the 20 characters a name may take, and the
// reply line. Ordinary words, the way the band shows them.
function longestLines(stripMessages) {
  const max = stripMessages.LIMITS.textMax;
  const fill = (text, n) => text.padEnd(n, " y más").slice(0, n).trimEnd().padEnd(n, ".");
  const name20 = ["Maximiliano Ezequiel", "Florencia Guadalupe!", "Juan Bautista Gómez."];
  const vote = { closesAt: 200_000, endsAt: 500_000, fields: [], options: [{ n: 1, label: "Cumbia santafesina", votes: 1234 }, { n: 2, label: "Electrónica", votes: 999 }, { n: 3, label: "Chacarera", votes: 888 }] };
  return [
    ["tip", fill("Gracias por acompañarnos desde Mar de Ajó: mandá tus saludos y contanos qué música querés", max)],
    ["nap", fill("Estelita está de siesta, la radio sigue sola mientras ella duerme panza arriba en la arena", max)],
    ["howto", fill("Escribí 1, 2 o 3 para elegir la música que sigue, o pedí una onda: tranqui, arriba, de noche", max)],
    ["round", fill("Estelita corre por la orilla y le ladra a las gaviotas que", 60)],
    ["track", `♪ Cumbia santafesina de noche · ${fill("Médanos de la medianoche al sur del muelle viejo", 48)}`],
    ["playing", stripMessages.playingText({ genre: "cumbia", style: "santafesina", vibe: "night" }, fill("Médanos de la medianoche al sur del muelle", 40))],
    ["vote-line", stripMessages.voteText(vote, 0)],
    ["visit", `Estelita saluda a ${name20.join(", ")} y 999 más`],
    ["reply", stripMessages.REPLY_TEXT],
  ];
}

module.exports = { CSS, FRAME, RIGHT_MAX, SAFE, OLD_STRIP, SIZES, ROOT, rule, px, fontSize, strip, band, panel, longestLines };
