// The public page's layout (#477, after the #417 tabs): read from the real site/public/index.html and site.css, as
// the site serves them. Below the live numbers the sections are five blog-like text tabs that wrap to a second line,
// and nothing widens the page at 360 px. e2e/site-layout.spec.ts and e2e/site-landing.spec.ts measure the same in Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, "..", "site", "public");
const HTML = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(DIR, "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The top-level CSS (media queries cut out) and the body of each @media block, by its condition.
function split(css: string): { top: string; media: Map<string, string> } {
  const media = new Map<string, string>();
  let top = "";
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf("@media", i);
    if (at < 0) {
      top += css.slice(i);
      break;
    }
    top += css.slice(i, at);
    const open = css.indexOf("{", at);
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    media.set(css.slice(at + 6, open).trim(), (media.get(css.slice(at + 6, open).trim()) || "") + css.slice(open + 1, j - 1));
    i = j;
  }
  return { top, media };
}

// The declarations of every rule in `css` whose selector list contains `selector` exactly, merged in order.
function declarations(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    for (const decl of m[2].split(";")) {
      const colon = decl.indexOf(":");
      if (colon > 0) out.set(decl.slice(0, colon).trim(), decl.slice(colon + 1).trim());
    }
  }
  return out;
}

const { top, media } = split(CSS);

// #445: the blog's look (pablodiloreto.com): headings in Space Grotesk, text in Inter, both self-hosted, and the
// blog's violets as the accents.
function fontFaces(css: string): { family: string; weight: string; src: string }[] {
  return [...css.matchAll(/@font-face\s*\{([^{}]*)\}/g)].map((m) => {
    const get = (prop: string) => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(m[1])?.[1].trim() || "";
    return { family: get("font-family").replace(/["']/g, ""), weight: get("font-weight"), src: get("src") };
  });
}

// The value of a custom property in the rules for `selector` (inside `css`).
const token = (css: string, selector: string, name: string) => declarations(css, selector).get(name) || "";
const DARK = "(prefers-color-scheme: dark)";

test("C1: the CSS declares Space Grotesk 400/700 and Inter 400, self-hosted under /fonts/, with swap", () => {
  const faces = fontFaces(CSS);
  for (const [family, weight, file] of [["Space Grotesk", "400", "space-grotesk-latin-400-normal.woff2"], ["Space Grotesk", "700", "space-grotesk-latin-700-normal.woff2"], ["Inter", "400", "inter-latin-400-normal.woff2"]]) {
    const face = faces.find((f) => f.family === family && f.weight === weight);
    assert.ok(face, `@font-face ${family} ${weight}`);
    assert.match(face.src, new RegExp(`^url\\("/fonts/${file.replace(/\./g, "\\.")}"\\) format\\("woff2"\\)$`));
  }
  assert.equal(faces.length, 3, "only the three faces");
  assert.match(CSS, /font-display:\s*swap/);
});

test("C1: headings are Space Grotesk, the body is Inter", () => {
  const body = declarations(top, "body");
  assert.match(body.get("font-family") || body.get("font") || "", /^(?:.*\s)?"Inter",/);
  for (const h of ["h1", "h2", "h3"]) assert.match(declarations(top, h).get("font-family") || "", /^"Space Grotesk",/, h);
});

test("C1: the accents are the blog's violets, light and dark (#477: #5b21b6 and #a78bfa)", () => {
  assert.equal(token(top, ":root", "--accent").toUpperCase(), "#5B21B6");
  const dark = media.get(DARK);
  assert.ok(dark, `a ${DARK} block`);
  const SYSTEM_DARK = ':root:not([data-theme="light"])';
  assert.equal(token(dark, SYSTEM_DARK, "--accent").toUpperCase(), "#A78BFA");
  for (const v of ["--accent", "--accent-strong"]) assert.ok(new RegExp(`var\\(${v}\\)`).test(top), `${v} is used`);
});

// A fixed width in px, rem or em (16 px) wider than a 360 px phone, or 0 when there is none.
function fixedPx(value: string): number {
  let widest = 0;
  for (const m of value.matchAll(/(-?[\d.]+)(px|rem|em)\b/g)) widest = Math.max(widest, Number(m[1]) * (m[2] === "px" ? 1 : 16));
  return widest;
}

test("C3: no rule sets a fixed width or min-width over 360 px, outside a min-width media query", () => {
  for (const [where, css] of [["the top level", top], ...[...media].filter(([c]) => !/min-width/.test(c)).map(([c, body]) => [`@media ${c}`, body])]) {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const decl of m[2].split(";")) {
        const [prop, ...rest] = decl.split(":");
        if (!["width", "min-width", "flex-basis"].includes(prop.trim())) continue;
        assert.ok(fixedPx(rest.join(":")) <= 360, `${m[1].trim()} sets ${decl.trim()} at ${where}`);
      }
    }
  }
});

test("C3: the header bar wraps on a phone, so the brand and the blog link never widen the page", () => {
  const bar = declarations(top, ".masthead");
  assert.equal(bar.get("display"), "flex");
  assert.equal(bar.get("flex-wrap"), "wrap", "the links drop under the brand when there is no room");
});

// #477: no sideways scroll at any width from 360 to 1920 px. The five tabs are text with an underline on the active
// one, in a row that wraps to a second line on a narrow screen (never a row that scrolls sideways), nothing scrolls
// sideways inside itself, every grid child can shrink, and the daily table becomes a stacked list of rows on a phone.
// e2e/site-landing.spec.ts and e2e/site-layout.spec.ts measure it in Chromium.
test("C3: five tabs in a row that wraps, text tabs with an underline on the active one", () => {
  assert.equal([...HTML.matchAll(/role="tab"/g)].length, 5, "five tabs");
  assert.equal([...HTML.matchAll(/role="tabpanel"/g)].length, 5, "five panels");
  const row = declarations(top, ".tabs");
  assert.equal(row.get("display"), "flex");
  assert.equal(row.get("flex-wrap"), "wrap", "the tabs wrap to a second line");
  const tab = declarations(top, ".tabs [role=\"tab\"]");
  assert.match(tab.get("background") || "", /^(none|transparent)$/, "a text tab, not a pill");
  assert.match(tab.get("border") || "", /^(0|none)$/);
  assert.match(tab.get("border-bottom") || "", /transparent/, "no underline until chosen");
  assert.notEqual(tab.get("white-space"), "nowrap", "a long label wraps too");
  const on = declarations(top, '.tabs [role="tab"][aria-selected="true"]');
  assert.equal(on.get("border-bottom-color"), "var(--accent)", "the active tab is underlined");
  assert.equal(declarations(top, '[role="tabpanel"][hidden]').get("display"), "none");
  const parts = declarations(top, ".parts");
  assert.equal(parts.get("display"), "grid");
  assert.match(parts.get("grid-template-columns") || "", /^repeat\(auto-fit,\s*minmax\(min\(100%,\s*[\d.]+rem\),\s*1fr\)\)$/);
});

test("C3: no element scrolls sideways: no overflow-x: auto or scroll anywhere", () => {
  assert.doesNotMatch(CSS, /overflow-x\s*:\s*(auto|scroll)/);
  assert.doesNotMatch(CSS, /overflow\s*:\s*(auto|scroll)/, "no two-axis scrolling box either");
});

test("C3: every child of a grid can shrink (min-width: 0), and long words wrap", () => {
  for (const child of [".hero-text", ".video", ".stat", ".panel", ".part"]) assert.equal(declarations(top, child).get("min-width"), "0", child);
  assert.equal(declarations(top, "body").get("overflow-wrap"), "anywhere");
  for (const grid of [".stats", ".parts"]) assert.equal(declarations(top, grid).get("display"), "grid", grid);
});

test("C3: below 40rem the daily table stacks its rows, each cell labelled by its column from data-label", () => {
  const narrow = media.get("(max-width: 40rem)");
  assert.ok(narrow, "a (max-width: 40rem) block");
  assert.equal(declarations(narrow, "thead").get("display"), "none");
  for (const sel of ["tr", "td"]) assert.equal(declarations(narrow, sel).get("display"), "block", sel);
  assert.equal(declarations(narrow, "td::before").get("content"), "attr(data-label)");
});

// #491: the live numbers' links, La IA's two numbers and "Hoy"'s charts keep the rules: they wrap, every box can
// shrink, the bars are horizontal and as wide as their chart, and the charts stack on a phone.
test("C5: the charts sit in a grid that stacks on a phone, and every chart, bar and detail can shrink", () => {
  const grid = declarations(top, "#history-body");
  assert.equal(grid.get("display"), "grid");
  assert.match(grid.get("grid-template-columns") || "", /^repeat\(auto-fit,\s*minmax\(min\(100%,\s*[\d.]+rem\),\s*1fr\)\)$/, "one column when the page is narrower than a chart");
  for (const sel of [".chart", ".hbars", ".hbar", ".hbar-text", ".bar-detail", ".ai-numbers > div", ".legend li"]) assert.equal(declarations(top, sel).get("min-width"), "0", sel);
  assert.equal(declarations(top, ".hbar").get("width"), "100%", "a bar is as wide as its chart, never wider");
  assert.equal(declarations(top, ".hbar-track").get("width"), "100%");
  assert.equal(declarations(top, ".hbar-track").get("overflow"), "hidden", "a fill never spills out of its track");
  assert.notEqual(declarations(top, ".hbar").get("white-space"), "nowrap", "a bar's label wraps");
  assert.equal(declarations(top, ".hbar-text").get("overflow-wrap"), "anywhere", "a long genre wraps");
  assert.equal(declarations(top, ".legend").get("flex-wrap"), "wrap", "the legend wraps");
  assert.match(declarations(top, ".ai-numbers").get("grid-template-columns") || "", /^repeat\(auto-fit,\s*minmax\(min\(100%,/);
  assert.equal(declarations(top, ".bar-detail[hidden]").get("display"), "none");
});

test("C5: the 'Ver más' link is stretched over its tile, which holds it", () => {
  assert.equal(declarations(top, ".stat").get("position"), "relative");
  const after = declarations(top, ".stat-more::after");
  assert.equal(after.get("position"), "absolute");
  assert.equal(after.get("inset"), "0");
  assert.match([...declarations(top, ".stat-more:hover")].map(([k, v]) => `${k}:${v}`).join(";"), /text-decoration:underline/);
  assert.ok(declarations(top, ".stat-more:focus-visible::after").get("outline"), "a focus ring on the tile");
  assert.equal([...HTML.matchAll(/<a class="stat-more" href="#[a-z]+">Ver más<\/a>/g)].length, 4);
});

// #578: the radio is Dilo Radio, with "Música y Contenido con IA" next to its name. The title, the header (its own style:
// "Dilo" with the flourish, then "Radio") and the footer say both, and nothing on the page says DiloFM any more; the
// sentence at the top describes the radio and stays. e2e/site-layout.spec.ts reads the same at 360, 390 and 1366 px.
test("C2 (#578): the title, the header and the footer say Dilo Radio and \"Música y Contenido con IA\", never DiloFM", () => {
  assert.match(HTML, /<title>Dilo Radio · Música y Contenido con IA<\/title>/);
  assert.match(HTML, /<meta name="description" content="Dilo Radio, música y contenido con IA desde Mar de Ajó/);
  const header = /<header class="site-header">[\s\S]*?<\/header>/.exec(HTML)?.[0] || "";
  assert.match(header, /<span class="brand-name"><span class="flourish">Dilo<\/span> Radio<\/span> <span class="tag">Música y Contenido con IA<\/span>/);
  const footer = /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(HTML)?.[0] || "";
  assert.match(footer, /<p>Dilo Radio · Música y Contenido con IA desde Mar de Ajó\./);
  assert.match(HTML, /<h1 id="page-title">Una radio con IA: escribís en el chat de YouTube y la música cambia<\/h1>/, "the sentence at the top stays");
  assert.doesNotMatch(HTML, /dilofm|diluxone|>FM</i);
  assert.doesNotMatch(HTML, /<span class="tag">radio con IA/, "the old tag line is gone");
});
