// The public page's contrast (#445): the light and dark tokens are read from site/public/site.css (the custom
// properties on :root, and on :root inside the prefers-color-scheme: dark block), and each pair the page uses is
// checked against WCAG 2.x AA: text 4.5:1, focus outlines and control borders 3:1 (non-text contrast).
// e2e/site-layout.spec.ts reads the same colours computed in Chromium under each scheme.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const CSS = fs.readFileSync(path.join(import.meta.dirname, "..", "site", "public", "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The custom properties of the :root rules in `css` (nested blocks left out), in order.
function rootTokens(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/(?:^|[}\s]):root\s*\{([^{}]*)\}/g)) {
    for (const decl of m[1].split(";")) {
      const colon = decl.indexOf(":");
      if (colon > 0 && decl.trim().startsWith("--")) out.set(decl.slice(0, colon).trim(), decl.slice(colon + 1).trim());
    }
  }
  return out;
}

// The body of the first `@media <condition>` block.
function mediaBody(css: string, condition: RegExp): string {
  const m = condition.exec(css);
  if (!m) return "";
  const open = css.indexOf("{", m.index);
  let depth = 1;
  let j = open + 1;
  while (j < css.length && depth > 0) {
    if (css[j] === "{") depth++;
    else if (css[j] === "}") depth--;
    j++;
  }
  return css.slice(open + 1, j - 1);
}

const DARK_RE = /@media\s*\(prefers-color-scheme:\s*dark\)/;
const darkBody = mediaBody(CSS, DARK_RE);
const outside = darkBody ? CSS.replace(darkBody, "") : CSS;
const LIGHT = rootTokens(outside);
const DARK = new Map([...LIGHT, ...rootTokens(darkBody)]);

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  assert.ok(m, `${hex} is a #rrggbb colour`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as [number, number, number];
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("the WCAG arithmetic matches known ratios", () => {
  assert.equal(Math.round(contrast("#000000", "#FFFFFF") * 10) / 10, 21);
  // The two pairings the Spec keeps out of small text: under 4.5:1, but enough for a border or an outline.
  assert.ok(Math.abs(contrast("#757575", "#F4F2EC") - 4.12) < 0.01, "#757575 on #F4F2EC, about 4.1:1");
  assert.ok(Math.abs(contrast("#7C3AED", "#0B0B12") - 3.44) < 0.01, "#7C3AED on #0B0B12, about 3.4:1");
});

// [foreground, background, minimum ratio, what].
const PAIRS: [string, string, number, string][] = [
  ...["--ink", "--soft", "--accent", "--accent-strong", "--link"].flatMap((fg) => ["--bg", "--card"].map((bg): [string, string, number, string] => [fg, bg, 4.5, `text ${fg} on ${bg}`])),
  ["--on-accent", "--accent", 4.5, "the selected tab's text on its fill"],
  ...["--focus", "--control"].flatMap((fg) => ["--bg", "--card"].map((bg): [string, string, number, string] => [fg, bg, 3, `${fg} on ${bg}`])),
];

for (const [scheme, tokens] of [["light", LIGHT], ["dark", DARK]] as const) {
  test(`C4: in ${scheme}, text and controls pass WCAG AA`, () => {
    if (scheme === "dark") assert.ok(darkBody, "a prefers-color-scheme: dark block");
    for (const [fg, bg, min, what] of PAIRS) {
      assert.ok(tokens.has(fg) && tokens.has(bg), `${scheme} defines ${fg} and ${bg}`);
      const ratio = contrast(tokens.get(fg)!, tokens.get(bg)!);
      assert.ok(ratio >= min, `${scheme}: ${what} is ${ratio.toFixed(2)}:1, under ${min}:1`);
    }
  });
}

test("C4: the page's light and dark tokens are the blog's", () => {
  assert.equal(LIGHT.get("--bg")?.toUpperCase(), "#F4F2EC");
  assert.equal(LIGHT.get("--ink")?.toUpperCase(), "#0B0B12");
  assert.equal(DARK.get("--bg")?.toUpperCase(), "#0B0B12");
  assert.equal(DARK.get("--ink")?.toUpperCase(), "#F4F2EC");
  assert.match(CSS, /color-scheme:\s*light dark/);
  // The colours that fail AA as text never are: #757575 only in --control, #7C3AED never a dark text token.
  for (const name of ["--ink", "--soft", "--accent", "--accent-strong", "--link"]) {
    assert.notEqual(LIGHT.get(name)?.toUpperCase(), "#757575", `light ${name}`);
    assert.notEqual(DARK.get(name)?.toUpperCase(), "#7C3AED", `dark ${name}`);
  }
});
