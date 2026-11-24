// The bottom strip's geometry as scene/styles.css writes it, and the character budgets that follow from it
// (#318). Measured in Chromium with Figtree 600 at 20px: ordinary Rioplatense sentences (accents, capitals,
// commas) average under 9px a character, and the countdown on the right ("la música cambia en 29:59", 15px)
// is about 182px. e2e/strip.spec.ts checks the same thing rendered.
const fs = require("node:fs");
const path = require("node:path");

const CSS = fs.readFileSync(path.join(__dirname, "..", "..", "scene", "styles.css"), "utf8");
const FRAME = { width: 1280, height: 720 };
const RIGHT_MAX = Math.floor((FRAME.width * 2) / 3); // 853: the strip stays in the left two thirds
const CHAR_PX = 9;
const EXTRA_PX = 182;

// The declarations of the rule whose selector is exactly `selector`.
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = CSS.match(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!m) return null;
  const decls = {};
  for (const part of m[1].split(";")) {
    const i = part.indexOf(":");
    if (i > 0) decls[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return decls;
}

const SAFE = Number(rule(":root")["--safe"].replace("px", ""));

// A length in px: "805px", "var(--safe)" or a calc() adding and subtracting px values and var(--safe).
function px(value) {
  const expr = value.trim().replace(/var\(--safe\)/g, `${SAFE}px`).replace(/^calc\((.*)\)$/, "$1");
  const terms = expr.match(/^\s*(-?[\d.]+)px((?:\s+[+-]\s+[\d.]+px)*)\s*$/);
  if (!terms) throw new Error(`not a px length: ${value}`);
  let total = Number(terms[1]);
  for (const [, op, n] of terms[2].matchAll(/([+-])\s+([\d.]+)px/g)) total += op === "+" ? Number(n) : -Number(n);
  return total;
}

function strip() {
  const s = rule(".strip");
  const pad = s.padding.split(/\s+/).map(px); // top right bottom left
  const border = px(s["border-left"].split(/\s+/)[0]);
  const maxWidth = px(s["max-width"]);
  const content = maxWidth - pad[1] - pad[3] - border - px(s.gap) - EXTRA_PX;
  const oneLine = Math.floor(content / CHAR_PX);
  return { rule: s, left: px(s.left), maxWidth, right: px(s.left) + maxWidth, content, oneLine, twoLines: 2 * oneLine };
}

module.exports = { CSS, FRAME, RIGHT_MAX, SAFE, rule, px, strip };
