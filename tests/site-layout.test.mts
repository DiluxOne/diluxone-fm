// The public page's panel grid (#405): read from the real site/public/index.html and site.css, as the site serves
// them. "Cómo funciona" spans the whole grid, no row of the grid ends with an empty cell next to a panel at any width
// from 360 to 1920 px, and its text flows in columns only from 60rem up. e2e/site-layout.spec.ts measures the same
// in Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, "..", "site", "public");
const HTML = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(DIR, "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const REM = 16;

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

const rem = (value: string) => {
  const m = /^([\d.]+)rem$/.exec(value);
  assert.ok(m, `expected a rem length, got ${value}`);
  return Number(m[1]) * REM;
};

const { top, media } = split(CSS);

test("C1: Cómo funciona carries `wide`, and `.panel.wide` spans the whole grid", () => {
  const how = sections().find((s) => s.id === "how");
  assert.ok(how, "#how is a section of <main>");
  assert.ok(how.classes.includes("panel") && how.classes.includes("wide"), `#how has classes ${how.classes.join(" ")}`);
  assert.equal(declarations(top, ".panel.wide").get("grid-column"), "1 / -1");
});

// The grid's column count at a viewport `width`: `main` is `repeat(auto-fit, minmax(20rem, 1fr))` with a 1rem gap,
// inside at most 72rem with 1rem of padding (border-box), so as many 20rem tracks as fit.
function columnsAt(width: number): number {
  const main = declarations(top, "main"); // `header, main, footer` and `main`, merged
  const columns = /^repeat\(auto-fit,\s*minmax\(([\d.]+rem),\s*1fr\)\)$/.exec(main.get("grid-template-columns") || "");
  assert.ok(columns, `main's columns are ${main.get("grid-template-columns")}`);
  const gap = rem(main.get("gap") || "0rem");
  const maxWidth = rem(main.get("max-width") || "");
  const padding = rem(main.get("padding") || "");
  const content = Math.min(width, maxWidth) - 2 * padding;
  return Math.max(1, Math.floor((content + gap) / (rem(columns[1]) + gap)));
}

test("C2: at every width from 360 to 1920 px the panels that are not wide fill every row of the grid", () => {
  // The video and the `.panel.wide` panels span the whole row (`1 / -1`); the rest share the rows.
  assert.equal(declarations(top, ".video").get("grid-column"), "1 / -1");
  const narrow = sections().filter((s) => !s.classes.includes("wide") && !s.classes.includes("video"));
  for (let width = 360; width <= 1920; width++) {
    const columns = columnsAt(width);
    assert.ok(columns <= 3, `${columns} columns at ${width} px`);
    assert.equal(narrow.length % columns, 0, `${narrow.length} panels (${narrow.map((s) => s.id).join(", ")}) in ${columns} columns at ${width} px leave a row with an empty cell`);
  }
});

const COLUMN_PROPS = ["columns", "column-count", "column-width"];

test("C3: on a phone Cómo funciona reads in one column, with no fixed width and no sideways scroll", () => {
  const how = declarations(top, "#how");
  // `.panel.wide` scrolls sideways for its tables; prose never needs it.
  assert.equal(how.get("overflow-x"), "visible", "#how drops the sideways scroll of .panel.wide");
  for (const prop of ["width", "min-width", "overflow", "white-space", ...COLUMN_PROPS]) assert.ok(!how.has(prop), `#how sets ${prop} outside a media query`);
  // Its columns come only from a media query of at least 60rem: below that it stays one column.
  for (const [condition, body] of media) {
    const inside = declarations(body, "#how");
    if (!COLUMN_PROPS.some((p) => inside.has(p))) continue;
    const min = /^\(min-width:\s*([\d.]+)rem\)$/.exec(condition);
    assert.ok(min && Number(min[1]) >= 60, `#how sets columns under @media ${condition}`);
  }
});

test("C4: from 60rem up Cómo funciona flows in more than one text column inside the 72rem grid", () => {
  const body = media.get("(min-width: 60rem)");
  assert.ok(body, "a (min-width: 60rem) media query");
  const how = declarations(body, "#how");
  const columns = /^(\d+)\s+([\d.]+rem)$/.exec(how.get("columns") || "");
  assert.ok(columns, `#how's columns are ${how.get("columns")}`);
  const count = Number(columns[1]);
  const width = rem(columns[2]);
  const gap = rem(how.get("column-gap") || "1rem");
  // The panel's content box at its widest: 72rem less main's and the panel's 1rem padding on each side.
  const main = declarations(top, "main");
  const panel = declarations(top, ".panel");
  const content = rem(main.get("max-width") || "") - 2 * rem(main.get("padding") || "") - 2 * rem(panel.get("padding") || "");
  const used = Math.min(count, Math.floor((content + gap) / (width + gap)));
  assert.ok(used > 1, `${used} column(s) of ${columns[2]} in ${content / REM}rem`);
  // A comfortable line length: each column stays between 16rem and 30rem.
  const each = (content - (used - 1) * gap) / used;
  assert.ok(each >= 16 * REM && each <= 30 * REM, `columns of ${each / REM}rem`);
  // The title spans the columns and a paragraph never breaks across two.
  assert.equal(declarations(body, "#how h2").get("column-span"), "all");
  assert.equal(declarations(body, "#how p").get("break-inside"), "avoid");
});
