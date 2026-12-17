// The public page's contrast (#445): the light and dark tokens are read from site/public/site.css (the custom
// properties on :root, and the dark ones on :root[data-theme="dark"] and inside the prefers-color-scheme: dark block,
// #477), and each pair the page uses is
// checked against WCAG 2.x AA: text 4.5:1, focus outlines and control borders 3:1 (non-text contrast).
// e2e/site-layout.spec.ts reads the same colours computed in Chromium under each scheme.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const CSS = fs.readFileSync(path.join(import.meta.dirname, "..", "site", "public", "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The custom properties of the rules in `css` whose whole selector is `selector` (nested blocks left out), in order.
function rootTokens(css: string, selector = ":root"): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() !== selector) continue;
    for (const decl of m[2].split(";")) {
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

// The dark palette applies two ways (#477): picked by the visitor (`:root[data-theme="dark"]`), or by the system with
// no choice (`:root:not([data-theme="light"])` inside the prefers-color-scheme block). Both hold the same tokens.
const DARK_RE = /@media\s*\(prefers-color-scheme:\s*dark\)/;
const darkBody = mediaBody(CSS, DARK_RE);
const outside = darkBody ? CSS.replace(darkBody, "") : CSS;
const LIGHT = rootTokens(outside);
const SYSTEM_DARK = rootTokens(darkBody, ':root:not([data-theme="light"])');
const PICKED_DARK = rootTokens(outside, ':root[data-theme="dark"]');
const DARK = new Map([...LIGHT, ...SYSTEM_DARK]);

test("C2: the dark palette is the same picked by the visitor and followed from the system", () => {
  assert.ok(SYSTEM_DARK.size >= 10, "the system's dark tokens");
  assert.deepEqual(Object.fromEntries(PICKED_DARK), Object.fromEntries(SYSTEM_DARK));
  assert.ok(rootTokens(outside, ':root[data-theme="light"]').size === 0, "a light choice keeps the light tokens of :root");
});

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
  ["--heading", "--bg", 4.5, "a heading on the page"],
  ["--heading", "--card", 4.5, "a heading on a card"],
  ["--on-accent", "--accent", 4.5, "the call to action's text on its fill"],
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

// #477: the palettes measured on pablodiloreto.com on 2026-12-14: light #ffffff, text rgb(63,63,78) and links
// #5b21b6; dark rgb(11,11,18), text rgb(207,205,214) and links #a78bfa. The dark ones hold under both the media query
// and data-theme="dark".
const hex = (v: string | undefined) => (v || "").toUpperCase();

test("C5: the light tokens are the blog's: #ffffff, text rgb(63,63,78), links and primary #5b21b6", () => {
  assert.equal(hex(LIGHT.get("--bg")), "#FFFFFF");
  assert.equal(hex(LIGHT.get("--ink")), "#3F3F4E", "rgb(63,63,78)");
  assert.equal(hex(LIGHT.get("--link")), "#5B21B6");
  assert.equal(hex(LIGHT.get("--accent")), "#5B21B6");
  assert.match(CSS, /color-scheme:\s*light dark/);
});

test("C5: the dark tokens are the blog's, under the media query and data-theme: rgb(11,11,18), text rgb(207,205,214), links #a78bfa", () => {
  for (const [where, tokens] of [["prefers-color-scheme", SYSTEM_DARK], ['data-theme="dark"', PICKED_DARK]] as const) {
    assert.equal(hex(tokens.get("--bg")), "#0B0B12", `${where} --bg`);
    assert.equal(hex(tokens.get("--ink")), "#CFCDD6", `${where} --ink, rgb(207,205,214)`);
    assert.equal(hex(tokens.get("--link")), "#A78BFA", `${where} --link`);
    assert.equal(hex(tokens.get("--accent")), "#A78BFA", `${where} --accent`);
  }
  // The colours that fail AA as text never are: #757575 never a text token, #7C3AED never a dark one.
  for (const name of ["--ink", "--soft", "--accent", "--accent-strong", "--link", "--heading"]) {
    assert.notEqual(hex(LIGHT.get(name)), "#757575", `light ${name}`);
    assert.notEqual(hex(DARK.get(name)), "#7C3AED", `dark ${name}`);
  }
});

// The declarations of the top-level rules whose selector list holds `selector`, merged.
function rule(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!m[1].split(",").map((x) => x.trim()).includes(selector)) continue;
    for (const decl of m[2].split(";")) {
      const colon = decl.indexOf(":");
      if (colon > 0) out.set(decl.slice(0, colon).trim(), decl.slice(colon + 1).trim());
    }
  }
  return out;
}

test("C5: headings use Space Grotesk 700, body text Inter, links the --link token", () => {
  for (const h of ["h1", "h2", "h3"]) {
    assert.match(rule(h).get("font-family") || "", /^"Space Grotesk",/, h);
    assert.equal(rule(h).get("font-weight"), "700", h);
  }
  assert.match(rule("body").get("font-family") || "", /^"Inter",/);
  assert.equal(rule("a").get("color"), "var(--link)");
});

// #491: "Hoy"'s charts. A bar's fill and the attacks' kind segments are graphics, so they need 3:1 against the page,
// the card a hovered or open bar sits on and the track under them; the bar's text, the legend and the detail are text
// on the page or on a card (the --ink, --soft and --heading pairs above). Both palettes.
const SEGMENTS = ["--seg-link", "--seg-injection", "--seg-impersonation", "--seg-abuse"];
for (const [scheme, tokens] of [["light", LIGHT], ["dark", DARK]] as const) {
  test(`C5: in ${scheme}, the charts' fills and kind segments pass 3:1, and their text uses AA tokens`, () => {
    for (const fg of ["--accent", ...SEGMENTS]) {
      for (const bg of ["--bg", "--card", "--line"]) {
        assert.ok(tokens.has(fg) && tokens.has(bg), `${scheme} defines ${fg} and ${bg}`);
        const ratio = contrast(tokens.get(fg)!, tokens.get(bg)!);
        assert.ok(ratio >= 3, `${scheme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, under 3:1`);
      }
    }
    // The cap marker is a --heading line on the track, with a --bg halo that sets it apart from a fill that passes it.
    assert.ok(contrast(tokens.get("--heading")!, tokens.get("--line")!) >= 3, `${scheme}: the cap marker on the track`);
    assert.ok(contrast(tokens.get("--bg")!, tokens.get("--accent")!) >= 3, `${scheme}: the cap marker's halo on a fill`);
  });
}

test("C5: the charts' text, legend, detail and La IA's numbers are painted in the AA text tokens", () => {
  const AA = /^var\(--(ink|soft|heading|link|accent-strong)\)$/;
  for (const sel of [".chart figcaption", ".hbar", ".hbar-value", ".legend", ".chart-note", ".bar-detail", ".ai-numbers dt", ".ai-numbers dd", ".stat-more"]) {
    assert.match(rule(sel).get("color") || "", AA, `${sel}'s colour`);
  }
  for (const seg of SEGMENTS) assert.equal(rule(`.seg-${seg.slice(6)}`).get("background"), `var(${seg})`);
  assert.equal(rule(".hbar-fill").get("background"), "var(--accent)");
  assert.equal(rule(".hbar-cap").get("background"), "var(--heading)");
  assert.match(rule(".hbar-cap").get("box-shadow") || "", /var\(--bg\)/, "the marker's halo");
});
