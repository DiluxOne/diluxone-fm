// Temas nuevos' status badges (#493, C2): each status is a filled badge ("Pendiente", "Aprobado", "Descartado") with
// its own fill, text and border tokens in simulator/styles.css, so it reads the same whatever is behind it. The text
// passes WCAG 2.x AA on its own fill (4.5:1), and the border, the badge's edge, passes the non-text 3:1 against the
// control center's dark surfaces and against white, so it holds on a light page too. e2e/library.spec.ts runs axe's
// color-contrast on the rows under light and dark emulation; tests/simulator-listening.test.js checks the text.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const CSS = fs.readFileSync(path.join(import.meta.dirname, "..", "simulator", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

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
const TOKENS = rootTokens(CSS);
const token = (name: string) => {
  const v = TOKENS.get(name);
  assert.ok(v, `${name} is defined on :root`);
  return v;
};

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  assert.ok(m, `${hex} is a #rrggbb colour`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as [number, number, number];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The declarations of the rule whose selector is exactly `selector`.
function rule(selector: string): Map<string, string> {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^{}]*)\\}`).exec(CSS);
  assert.ok(m, `${selector} has a rule`);
  const out = new Map<string, string>();
  for (const decl of m[1].split(";")) {
    const colon = decl.indexOf(":");
    if (colon > 0) out.set(decl.slice(0, colon).trim(), decl.slice(colon + 1).trim());
  }
  return out;
}

const STATUSES = { pending: "Pendiente", approved: "Aprobado", discarded: "Descartado" };
const SURFACES = ["--bg", "--surface", "--surface-2", "--surface-3"];

for (const [status, label] of Object.entries(STATUSES)) {
  test(`C2 #493: the "${label}" badge: text on its own fill ≥ 4.5:1, its border ≥ 3:1 on the dark surfaces and on white`, () => {
    const r = rule(`.badge.status-${status}`);
    assert.equal(r.get("background"), `var(--status-${status}-fill)`);
    assert.equal(r.get("color"), `var(--status-${status}-text)`);
    assert.equal(r.get("border-color"), `var(--status-${status}-border)`);
    const fill = token(`--status-${status}-fill`);
    const text = token(`--status-${status}-text`);
    const border = token(`--status-${status}-border`);
    const onFill = contrast(text, fill);
    assert.ok(onFill >= 4.5, `${label}: text ${text} on ${fill} is ${onFill.toFixed(2)}:1`);
    for (const s of SURFACES) {
      const c = contrast(border, token(s));
      assert.ok(c >= 3, `${label}: border ${border} on ${s} is ${c.toFixed(2)}:1`);
    }
    const white = contrast(border, "#ffffff");
    assert.ok(white >= 3, `${label}: border ${border} on white is ${white.toFixed(2)}:1`);
  });
}

test("C2 #493: the three statuses never share a fill, so the colour tells them apart along with the text", () => {
  const fills = Object.keys(STATUSES).map((s) => token(`--status-${s}-fill`).toLowerCase());
  assert.equal(new Set(fills).size, 3);
});
