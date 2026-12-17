// The public page's light/dark switch (#477), like pablodiloreto.com's: site/public/theme.js run in jsdom on
// site/public/index.html, with a stubbed matchMedia and localStorage. With no choice the page follows the system;
// the header's button picks a theme and keeps it in localStorage["dilofm-theme"], which a reload reads back before
// the first paint; anything else stored is ignored, and a storage that throws falls back to the system.
// e2e/site-landing.spec.ts covers the same in Chromium.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");
const HTML = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const KEY = "dilofm-theme";

// A page whose system prefers `system` ("light" or "dark"), with `store` as its localStorage (a Map, or "throws").
function open({ system = "light", store = new Map() } = {}) {
  const dom = new JSDOM(HTML, { url: "https://radio.example/", runScripts: "outside-only" });
  const listeners = [];
  const query = { matches: system === "dark", media: "(prefers-color-scheme: dark)", addEventListener: (type, fn) => listeners.push(fn) };
  dom.window.matchMedia = (q) => {
    assert.equal(q, "(prefers-color-scheme: dark)");
    return query;
  };
  const storage =
    store === "throws"
      ? { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } }
      : { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  Object.defineProperty(dom.window, "localStorage", { configurable: true, get: () => storage });
  const filename = path.join(DIR, "theme.js");
  vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  const document = dom.window.document;
  const button = () => document.getElementById("theme-toggle");
  const systemChanges = (dark) => {
    query.matches = dark;
    for (const fn of listeners) fn({ matches: dark });
  };
  return { dom, document, root: document.documentElement, button, store, systemChanges };
}

test("C2: the page loads theme.js in <head> before paint (no defer), and the header has the switch", () => {
  const head = /<head>[\s\S]*<\/head>/.exec(HTML)[0];
  assert.match(head, /<script src="\/theme.js"><\/script>/, "theme.js, not deferred");
  assert.ok(head.indexOf("/theme.js") < head.indexOf("/site.js"), "before the deferred scripts");
  const header = /<header\b[\s\S]*?<\/header>/.exec(HTML)[0];
  assert.match(header, /<button type="button" id="theme-toggle"/);
});

test("C2: with no choice the page follows the system, light or dark, and sets no data-theme", () => {
  for (const system of ["light", "dark"]) {
    const p = open({ system });
    assert.equal(p.root.getAttribute("data-theme"), null, `${system}: no data-theme, the media query decides`);
    assert.equal(p.button().getAttribute("aria-pressed"), system === "dark" ? "true" : "false");
    assert.equal(p.button().getAttribute("aria-label"), system === "dark" ? "Modo claro" : "Modo oscuro");
  }
  const p = open({ system: "light" });
  p.systemChanges(true);
  assert.equal(p.button().getAttribute("aria-pressed"), "true", "the button follows a system change while nothing is chosen");
});

test("C2: picking dark sets data-theme=\"dark\" and stores it; picking again goes back to light", () => {
  const p = open({ system: "light" });
  p.button().click();
  assert.equal(p.root.getAttribute("data-theme"), "dark");
  assert.equal(p.store.get(KEY), "dark");
  assert.equal(p.button().getAttribute("aria-pressed"), "true");
  assert.equal(p.button().getAttribute("aria-label"), "Modo claro");
  p.button().click();
  assert.equal(p.root.getAttribute("data-theme"), "light");
  assert.equal(p.store.get(KEY), "light");
  assert.equal(p.button().getAttribute("aria-label"), "Modo oscuro");
  // A chosen theme no longer follows the system.
  p.systemChanges(true);
  assert.equal(p.root.getAttribute("data-theme"), "light");
  assert.equal(p.button().getAttribute("aria-pressed"), "false");
});

test("C2: a reload with dark stored starts dark, even on a light system", () => {
  const store = new Map([[KEY, "dark"]]);
  const p = open({ system: "light", store });
  assert.equal(p.root.getAttribute("data-theme"), "dark");
  assert.equal(p.button().getAttribute("aria-pressed"), "true");
});

test("C2: a bad stored value is ignored, never written into the page", () => {
  for (const bad of ["purple", '"><script>alert(1)</script>', "DARK", ""]) {
    const p = open({ system: "dark", store: new Map([[KEY, bad]]) });
    assert.equal(p.root.getAttribute("data-theme"), null, JSON.stringify(bad));
    assert.equal(p.button().getAttribute("aria-pressed"), "true", "the system decides");
    assert.doesNotMatch(p.document.documentElement.outerHTML, /purple|alert\(1\)/);
  }
});

test("C2: a storage that throws (private mode) falls back to the system, and the switch still works for the page", () => {
  const p = open({ system: "dark", store: "throws" });
  assert.equal(p.root.getAttribute("data-theme"), null);
  p.button().click();
  assert.equal(p.root.getAttribute("data-theme"), "light");
});

test("C2: the script never uses innerHTML and the CSS applies the dark palette by data-theme and by the system", () => {
  const source = fs.readFileSync(path.join(DIR, "theme.js"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  const css = fs.readFileSync(path.join(DIR, "site.css"), "utf8");
  assert.match(css, /:root\[data-theme="dark"\]\s*\{/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{/);
});
