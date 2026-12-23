// The public page as a landing page (#477): read from the real site/public/index.html and site.css, as the site
// serves them. Above the fold come the one sentence that says what this is, the live video, the call to action and
// the 4 live numbers, before the five tabs. e2e/site-landing.spec.ts measures the same
// boxes inside the first 1366×768 viewport in Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { page } from "../site/server.mjs";

const DIR = path.join(import.meta.dirname, "..", "site", "public");
const HTML = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(DIR, "site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const SENTENCE = "Una radio con IA: escribís en el chat de YouTube y la música cambia";
const STATS = ["stat-now", "stat-vote", "stat-spend", "stat-blocked"];

const doc = () => new JSDOM(HTML).window.document;

// Whether `a` comes before `b` in document order.
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & 4);

test("C1: the h1 is the one sentence that says what this is, and it comes first in main", () => {
  const d = doc();
  const h1s = d.querySelectorAll("h1");
  assert.equal(h1s.length, 1, "one h1");
  assert.equal(h1s[0].textContent!.trim(), SENTENCE);
  assert.ok(d.querySelector("main .hero h1"), "the h1 is in the hero, inside main");
});

test("C1: the sentence, the video and the 4 stat tiles all come before the tab row", () => {
  const d = doc();
  const h1 = d.querySelector("h1")!;
  const video = d.querySelector("section.video, .video")!;
  const row = d.querySelector('[role="tablist"]')!;
  assert.ok(video, "the video slot");
  assert.ok(row, "the tab row");
  assert.ok(video.innerHTML.includes("<!--youtube-->"), "the video keeps the embed's slot");
  assert.ok(before(h1, row) && before(video, row), "the sentence and the video come before the tabs");
  for (const id of STATS) {
    const tile = d.getElementById(id);
    assert.ok(tile, `#${id}`);
    assert.ok(before(tile!, row), `#${id} comes before the tabs`);
    assert.ok(tile!.querySelector(".stat-value"), `#${id} has its number`);
    assert.ok(tile!.querySelector(".stat-label")?.textContent?.trim(), `#${id} has its label`);
    assert.ok(tile!.querySelector(".stat-age"), `#${id} has its freshness line`);
  }
  assert.equal(d.querySelectorAll(".cards, .card").length, 0, "no cards grid");
  assert.match(HTML, /<script src="\/tabs\.js" defer><\/script>/, "the tabs script");
});

test("C1: five tabs, Cómo funciona, La playa, Música, La IA and Hoy, each panel with at most two short lines of text", () => {
  const d = doc();
  const tabs = [...d.querySelectorAll('[role="tablist"] [role="tab"]')];
  assert.deepEqual(tabs.map((t) => t.textContent!.trim()), ["Cómo funciona", "La playa", "Música", "La IA", "Hoy"]);
  const panels = [...d.querySelectorAll('[role="tabpanel"]')].map((s) => s.id);
  assert.deepEqual(panels, ["how", "beach", "music", "ai", "today"]);
  for (const id of panels) {
    const texts = [...d.querySelectorAll(`#${id} p`)].filter((p) => !p.closest('[id$="-body"]'));
    assert.ok(texts.length <= 2, `#${id} has at most two lines of text (${texts.length})`);
  }
  // Música holds the vote and the block and track; La IA the passes, the spend vs. caps and the attacks; Hoy the totals
  // and the last 7 days.
  const parts = (id: string) => [...d.querySelectorAll(`#${id} .part`)].map((s) => s.id);
  assert.deepEqual(parts("music"), ["vote", "block"]);
  assert.deepEqual(parts("ai"), ["passes", "spend", "blocked"]);
  assert.deepEqual(parts("today"), ["daily", "history"], "today's totals, then the last 7 days (#491)");
});

test("C1: the call to action links to the channel's live on YouTube, or to a search with no channel", () => {
  const channel = "UC" + "e".repeat(22);
  const live = new JSDOM(page(channel)).window.document.querySelector("a.cta-chat")!;
  assert.ok(live, "the call to action");
  assert.equal(live.textContent!.trim(), "Escribí en el chat");
  assert.equal(live.getAttribute("href"), `https://www.youtube.com/channel/${channel}/live`);
  assert.match(live.getAttribute("rel") || "", /noopener/);
  for (const bad of ["", '"><script>alert(1)</script>', "UC123"]) {
    const a = new JSDOM(page(bad)).window.document.querySelector("a.cta-chat")!;
    assert.equal(a.getAttribute("href"), "https://www.youtube.com/results?search_query=Dilo+Radio", JSON.stringify(bad));
  }
  assert.doesNotMatch(page('"><script>alert(1)</script>'), /<script>alert/);
});

test("C1: Cómo pedir música lists the words the chat understands", () => {
  const d = doc();
  const ask = d.getElementById("ask");
  assert.ok(ask, "#ask");
  assert.ok(before(ask!, d.querySelector('[role="tablist"]')!), "it is above the tabs");
  const text = ask!.textContent!;
  assert.match(text, /Cómo pedir música/);
  for (const word of ["lofi", "bossa", "cumbia", "reggae", "electrónica", "jazz", "rock", "pop", "cuarteto", "chacarera", "zamba", "tranqui", "arriba", "de noche", "más rápido", "más lento"]) assert.ok(text.includes(word), word);
});

// The top-level rules of `css` (media queries cut out) whose selector list holds `selector`, merged.
function decl(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!m[1].split(",").map((s) => s.trim()).includes(selector)) continue;
    for (const d of m[2].split(";")) {
      const c = d.indexOf(":");
      if (c > 0) out.set(d.slice(0, c).trim(), d.slice(c + 1).trim());
    }
  }
  return out;
}
function mediaBody(condition: string): string {
  const at = CSS.indexOf(`@media ${condition}`);
  if (at < 0) return "";
  const open = CSS.indexOf("{", at);
  let depth = 1;
  let j = open + 1;
  while (j < CSS.length && depth > 0) {
    if (CSS[j] === "{") depth++;
    else if (CSS[j] === "}") depth--;
    j++;
  }
  return CSS.slice(open + 1, j - 1);
}

test("C1: the hero's sizes fit 1366×768: two columns from 60rem, a 16:9 video, a capped h1 and one row of 4 stats", () => {
  const wide = mediaBody("(min-width: 60rem)");
  assert.ok(wide, "a (min-width: 60rem) block");
  assert.equal(decl(wide, ".hero").get("display"), "grid");
  assert.match(decl(wide, ".hero").get("grid-template-columns") || "", /fr.*fr/, "two columns");
  assert.equal(decl(CSS, ".video").get("aspect-ratio"), "16 / 9");
  const h1 = decl(CSS, ".hero h1").get("font-size") || "";
  const max = /clamp\([^,]+,[^,]+,\s*([\d.]+)rem\)/.exec(h1);
  assert.ok(max && Number(max[1]) <= 2.6, `the h1 is capped at 2.6rem or less (${h1})`);
  const statsWide = decl(mediaBody("(min-width: 48rem)"), ".stats");
  assert.match(statsWide.get("grid-template-columns") || "", /repeat\(4,/, "4 stats in one row from 48rem");
});
