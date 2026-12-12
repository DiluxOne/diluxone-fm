// The public page's tabs (#417): site/public/index.html with tabs.js and site.js run in jsdom, as a browser runs
// them, with a fake WebSocket the test drives. One tab per panel in a fixed order, only the chosen panel shows, the
// chosen tab lives in the URL hash, hidden panels keep updating, and the arrow keys move between tabs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");

const TABS = [
  ["how", "Cómo funciona"],
  ["beach", "La playa, en vivo"],
  ["vote", "Votación"],
  ["passes", "Cómo piensa"],
  ["block", "Bloque y tema"],
  ["spend", "Gasto vs. topes"],
  ["blocked", "Ataques bloqueados"],
  ["daily", "Totales del día"],
];

function open(url = "https://radio.example/") {
  const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  const sockets = [];
  class FakeWebSocket {
    constructor(socketUrl) {
      this.url = socketUrl;
      sockets.push(this);
    }
    emit(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }
  }
  dom.window.WebSocket = FakeWebSocket;
  dom.window.setTimeout = () => 0;
  for (const script of ["group-log.js", "site.js", "tabs.js"]) {
    const filename = path.join(DIR, script);
    vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  }
  const document = dom.window.document;
  const tabs = () => [...document.querySelectorAll('[role="tablist"] [role="tab"]')];
  const visible = () => [...document.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden).map((p) => p.id);
  const tab = (id) => document.getElementById(`tab-${id}`);
  return { dom, window: dom.window, document, sockets, tabs, visible, tab };
}

test("C1: with no hash the tab bar shows the eight tabs in order and only Cómo funciona is visible", () => {
  const p = open();
  const list = p.document.querySelector('[role="tablist"]');
  assert.ok(list, "a tablist");
  assert.ok(list.getAttribute("aria-label"), "the tablist is labelled");
  const tabs = p.tabs();
  assert.deepEqual(tabs.map((t) => t.textContent.trim()), TABS.map(([, label]) => label));
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-controls")), TABS.map(([id]) => id));
  for (const [id] of TABS) {
    const panel = p.document.getElementById(id);
    assert.equal(panel.getAttribute("role"), "tabpanel", `#${id} is a tabpanel`);
    assert.equal(panel.getAttribute("aria-labelledby"), `tab-${id}`);
  }
  assert.deepEqual(p.visible(), ["how"]);
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-selected")), TABS.map(([id]) => String(id === "how")));
  assert.deepEqual(tabs.map((t) => t.getAttribute("tabindex")), TABS.map(([id]) => (id === "how" ? "0" : "-1")));
});

test("C1: an unknown hash falls back to Cómo funciona", () => {
  const p = open("https://radio.example/#nope");
  assert.deepEqual(p.visible(), ["how"]);
});

test("C2: clicking Votación shows only the vote panel and writes #vote, which a reload opens again", () => {
  const p = open();
  p.tab("vote").click();
  assert.deepEqual(p.visible(), ["vote"]);
  assert.equal(p.tab("vote").getAttribute("aria-selected"), "true");
  assert.equal(p.tab("how").getAttribute("aria-selected"), "false");
  assert.equal(p.window.location.hash, "#vote");
  const again = open(p.window.location.href);
  assert.deepEqual(again.visible(), ["vote"]);
  assert.equal(again.tab("vote").getAttribute("aria-selected"), "true");
});

test("C2: a hash change (a pasted link, back) selects its tab", () => {
  const p = open("https://radio.example/#vote");
  p.window.history.replaceState(null, "", "#daily");
  p.window.dispatchEvent(new p.window.HashChangeEvent("hashchange"));
  assert.deepEqual(p.visible(), ["daily"]);
  assert.equal(p.tab("daily").getAttribute("aria-selected"), "true");
});

test("C3: a hidden panel keeps updating live, so opening its tab shows the new values at once", () => {
  const p = open();
  assert.deepEqual(p.visible(), ["how"]);
  assert.ok(p.document.getElementById("vote").hidden, "the vote panel is hidden");
  const vote = { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }] };
  p.sockets[0].emit({ v: 1, type: "vote", at: Date.UTC(2026, 11, 6, 15, 30), data: vote });
  p.tab("vote").click();
  assert.deepEqual(p.visible(), ["vote"]);
  const text = p.document.getElementById("vote").textContent;
  assert.match(text, /Al aire: bossa/);
  assert.match(text, /cumbia villera5 votos/);
  assert.match(text, /jazz1 voto/);
});

const key = (p, el, k) => el.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

test("C4: the right arrow moves focus and selection to the next tab, and wraps from the last to the first", () => {
  const p = open();
  p.tab("how").focus();
  key(p, p.tab("how"), "ArrowRight");
  assert.equal(p.document.activeElement, p.tab("beach"));
  assert.equal(p.tab("beach").getAttribute("aria-selected"), "true");
  assert.equal(p.tab("how").getAttribute("aria-selected"), "false");
  assert.deepEqual(p.visible(), ["beach"]);
  assert.equal(p.window.location.hash, "#beach");
  p.tab("daily").click();
  p.tab("daily").focus();
  key(p, p.tab("daily"), "ArrowRight");
  assert.equal(p.document.activeElement, p.tab("how"));
  assert.deepEqual(p.visible(), ["how"]);
});

test("C4: the left arrow goes back and wraps, Home and End go to the first and last, other keys do nothing", () => {
  const p = open();
  p.tab("how").focus();
  key(p, p.tab("how"), "ArrowLeft");
  assert.equal(p.document.activeElement, p.tab("daily"));
  assert.deepEqual(p.visible(), ["daily"]);
  key(p, p.tab("daily"), "Home");
  assert.equal(p.document.activeElement, p.tab("how"));
  key(p, p.tab("how"), "End");
  assert.equal(p.document.activeElement, p.tab("daily"));
  key(p, p.tab("daily"), "a");
  assert.equal(p.document.activeElement, p.tab("daily"));
  assert.deepEqual(p.visible(), ["daily"]);
});
