// The public page's 4 live numbers as links (#491): site/public/index.html with tabs.js and site.js run in jsdom, as a
// browser runs them. Each tile ends in a "Ver más" link to the section that holds its detail; clicking it opens the
// tab that holds that section, writes the section to the hash, scrolls to it and focuses its heading.
// e2e/site-stats.spec.ts clicks the same four in Chromium.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");

function open(url = "https://radio.example/") {
  const dom = new JSDOM(fs.readFileSync(path.join(DIR, "index.html"), "utf8"), { url, runScripts: "outside-only", pretendToBeVisual: true });
  dom.window.WebSocket = class {
    constructor() {}
  };
  dom.window.setTimeout = () => 0;
  dom.window.setInterval = () => 0;
  const scrolled = [];
  dom.window.Element.prototype.scrollIntoView = function () {
    scrolled.push(this.id);
  };
  const scripts = ["group-log.js", "stats.js", "site.js", "tabs.js"].filter((f) => fs.existsSync(path.join(DIR, f)));
  for (const script of scripts) {
    const filename = path.join(DIR, script);
    vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  }
  const document = dom.window.document;
  const visible = () => [...document.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden).map((p) => p.id);
  return { dom, window: dom.window, document, visible, scrolled };
}

// Each tile, the section its link goes to, and the tab that holds it.
const LINKS = [
  ["stat-now", "block", "music"],
  ["stat-vote", "vote", "music"],
  ["stat-spend", "spend", "ai"],
  ["stat-blocked", "blocked", "ai"],
];

test("C1: each of the 4 live numbers ends in a 'Ver más' link to the section that holds its detail", () => {
  const p = open();
  for (const [tile, section] of LINKS) {
    const link = p.document.querySelector(`#${tile} a.stat-more`);
    assert.ok(link, `#${tile} has a link`);
    assert.equal(link.getAttribute("href"), `#${section}`, tile);
    assert.equal(link.textContent.trim(), "Ver más", tile);
    assert.equal(link.parentElement.lastElementChild, link, `${tile}: the link is the tile's last line`);
    assert.equal(link.querySelector("[aria-live], progress"), null, `${tile}: the live value stays out of the link`);
    const heading = p.document.getElementById(`${section}-title`);
    assert.equal(heading.getAttribute("tabindex"), "-1", `#${section}-title can take focus`);
  }
});

test("C1: clicking each link opens its tab, writes the section to the hash, scrolls to it and focuses its heading", () => {
  for (const [tile, section, holder] of LINKS) {
    const p = open();
    assert.deepEqual(p.visible(), ["how"]);
    const link = p.document.querySelector(`#${tile} a.stat-more`);
    const event = new p.window.MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    assert.ok(event.defaultPrevented, `${tile}: the page handles the click itself`);
    assert.deepEqual(p.visible(), [holder], tile);
    assert.equal(p.document.getElementById(`tab-${holder}`).getAttribute("aria-selected"), "true", tile);
    assert.equal(p.window.location.hash, `#${section}`, tile);
    assert.deepEqual(p.scrolled, [section], `${tile}: scrolled to #${section}`);
    assert.equal(p.document.activeElement.id, `${section}-title`, `${tile}: focus on the section's heading`);
  }
});

test("C1: a second click on the same link, with the hash already set, still opens and scrolls to it", () => {
  const p = open();
  const link = p.document.querySelector("#stat-spend a.stat-more");
  link.click();
  p.document.getElementById("tab-how").click();
  assert.deepEqual(p.visible(), ["how"]);
  link.click();
  assert.deepEqual(p.visible(), ["ai"]);
  assert.equal(p.window.location.hash, "#spend");
  assert.deepEqual(p.scrolled, ["spend", "spend"]);
});

test("C1: loading a section's hash opens its tab and scrolls to it; a tab's own hash and an unknown one never scroll", () => {
  const p = open("https://radio.example/#blocked");
  assert.deepEqual(p.visible(), ["ai"]);
  assert.deepEqual(p.scrolled, ["blocked"]);
  for (const hash of ["#music", "#nope", "#stat-now"]) {
    const q = open(`https://radio.example/${hash}`);
    assert.deepEqual(q.scrolled, [], hash);
  }
});

test("C1: a hash change to a section opens its tab and scrolls to it", () => {
  const p = open();
  p.window.location.hash = "#vote";
  p.window.dispatchEvent(new p.window.HashChangeEvent("hashchange"));
  assert.deepEqual(p.visible(), ["music"]);
  assert.deepEqual(p.scrolled, ["vote"]);
});
