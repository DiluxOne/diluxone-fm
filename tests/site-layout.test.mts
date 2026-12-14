// The public page's layout (#417, after the #405 grid): read from the real site/public/index.html and site.css, as
// the site serves them. `main` is one column (the video, the tab bar, the one open panel, full width), the tab bar
// scrolls sideways inside itself on a phone, every panel scrolls its own overflow, so nothing widens the page at
// 360 px; "Cómo funciona" still flows in columns only from 60rem up. e2e/site-layout.spec.ts measures the same in
// Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, "..", "site", "public");
const HTML = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(DIR, "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Section = { id: string; classes: string[] };

// The sections inside <main>, in order, with their id and classes.
function sections(): Section[] {
  const main = HTML.slice(HTML.indexOf("<main>"), HTML.indexOf("</main>"));
  return [...main.matchAll(/<section\b([^>]*)>/g)].map((m) => ({
    id: /\bid="([^"]*)"/.exec(m[1])?.[1] || "",
    classes: (/\bclass="([^"]*)"/.exec(m[1])?.[1] || "").split(/\s+/).filter(Boolean),
  }));
}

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

test("C5: main is a single column, never a multi-column grid, and no panel is `wide`", () => {
  for (const [where, css] of [["the top level", top], ...[...media].map(([c, body]) => [`@media ${c}`, body])]) {
    const main = declarations(css, "main");
    for (const prop of ["grid-template-columns", "grid-template", "grid", "columns", "column-count", "column-width"]) assert.ok(!main.has(prop), `main sets ${prop} at ${where}`);
    if (main.get("display") === "flex") assert.equal(main.get("flex-direction"), "column", `a flex main runs in a column at ${where}`);
  }
  assert.equal(declarations(top, ".panel.wide").size, 0, "no .panel.wide rule left");
  for (const s of sections()) assert.ok(!s.classes.includes("wide"), `#${s.id} is not wide`);
});

test("C5: the tab bar scrolls sideways inside itself, never the page", () => {
  const list = declarations(top, '[role="tablist"]');
  assert.equal(list.get("display"), "flex");
  assert.equal(list.get("overflow-x"), "auto");
  assert.equal(list.get("min-width"), "0", "the flex bar can shrink below its tabs' width");
  const tab = declarations(top, '[role="tab"]');
  assert.equal(tab.get("white-space"), "nowrap");
  assert.equal(tab.get("flex"), "0 0 auto", "tabs keep their width and the bar scrolls");
  assert.ok(declarations(top, '[role="tab"]:focus-visible').get("outline"), "a visible focus");
  assert.equal(declarations(top, '[role="tabpanel"][hidden]').get("display"), "none", "hidden panels never show");
});

test("C5: every panel scrolls its own overflow and can shrink, so a wide table never widens the page", () => {
  const panel = declarations(top, ".panel");
  assert.equal(panel.get("overflow-x"), "auto");
  assert.equal(panel.get("min-width"), "0");
  for (const prop of ["width", "min-width"]) assert.ok(!declarations(top, "#how").has(prop), `#how sets ${prop}`);
});

const COLUMN_PROPS = ["columns", "column-count", "column-width"];

test("C5: on a phone Cómo funciona reads in one column; its columns come only from 60rem up", () => {
  const how = declarations(top, "#how");
  for (const prop of ["width", "min-width", "white-space", ...COLUMN_PROPS]) assert.ok(!how.has(prop), `#how sets ${prop} outside a media query`);
  for (const [condition, body] of media) {
    const inside = declarations(body, "#how");
    if (!COLUMN_PROPS.some((p) => inside.has(p))) continue;
    const min = /^\(min-width:\s*([\d.]+)rem\)$/.exec(condition);
    assert.ok(min && Number(min[1]) >= 60, `#how sets columns under @media ${condition}`);
  }
  const body = media.get("(min-width: 60rem)");
  assert.ok(body, "a (min-width: 60rem) media query");
  assert.match(declarations(body, "#how").get("columns") || "", /^\d+\s+[\d.]+rem$/);
  assert.equal(declarations(body, "#how h2").get("column-span"), "all");
  assert.equal(declarations(body, "#how p").get("break-inside"), "avoid");
});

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

test("C1: the accents are the blog's violets, light and dark", () => {
  assert.equal(token(top, ":root", "--accent").toUpperCase(), "#7C3AED");
  const dark = media.get(DARK);
  assert.ok(dark, `a ${DARK} block`);
  assert.equal(token(dark, ":root", "--accent").toUpperCase(), "#A78BFA");
  assert.equal(token(dark, ":root", "--accent-strong").toUpperCase(), "#C4B5FD");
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
  assert.equal(bar.get("flex-wrap"), "wrap", "the blog link drops under the brand when there is no room");
  assert.ok(declarations(top, ".blog-link").get("white-space") === "nowrap", "the link keeps its pill whole");
  assert.equal(declarations(top, '[role="tablist"]').get("overflow-x"), "auto", "the tabs scroll inside their bar");
});
