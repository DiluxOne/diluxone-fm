// #636 C6: the band never goes empty while Estelita stands near it, through the scene's own overlay (scene/overlay.js,
// with its measuring band, its fit and its dodge), its band (scene/ticker.js) and its vote panel (scene/vote.js), on the
// fake DOM with a layout model of the band at 28 px (scene/styles.css `.strip`: left 48 px, bottom 24 px, lifted 127 px
// over the panel, at most 805 px wide, about 13 px a character, 25 px of padding and border, 35 px a line). Estelita's
// box is fixed near the bottom left, where today's two-line vote line would cover her. Over 60 s, sampled five times a
// second as the scene's frame loop calls `update`, the band shows the options' numbers, no visible line overlaps her
// box, and it is never without a visible line for more than 3 s. e2e/band-fit.spec.ts runs the same in Chromium.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");

const STAGE = 720;
const BAND = { left: 48, rest: 24, lifted: 127, maxWidth: 805, charPx: 13, padPx: 25, linePx: 35 };
const ESTELITA = { x: 400, y: 600, w: 220, h: 100 };

// The band's laid-out size holding `text` with `style` (its inline max-width and white-space), as the stylesheet would.
function layout(text, style) {
  const max = parseFloat(style.maxWidth) || BAND.maxWidth;
  const natural = String(text).length * BAND.charPx + BAND.padPx;
  if (style.whiteSpace === "nowrap") return { w: Math.min(natural, max), h: BAND.linePx, scroll: natural, client: Math.min(natural, max) };
  const lines = Math.max(1, Math.ceil(natural / max));
  return { w: Math.min(natural, max), h: lines * BAND.linePx, scroll: Math.min(natural, max), client: Math.min(natural, max) };
}

function laidOut(node, textOf, bottomOf) {
  const size = () => layout(textOf(), node.style);
  Object.defineProperties(node, {
    offsetLeft: { get: () => BAND.left, configurable: true },
    offsetTop: { get: () => STAGE - bottomOf() - size().h, configurable: true },
    offsetWidth: { get: () => size().w, configurable: true },
    offsetHeight: { get: () => size().h, configurable: true },
    scrollWidth: { get: () => size().scroll, configurable: true },
    clientWidth: { get: () => size().client, configurable: true },
  });
}

function world() {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "vote.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(["overlay", "live", "weather-line", "clock", "strip", "strip-text", "greetings", "vote"]);
  const { strip } = doc.nodes;
  const text = doc.nodes["strip-text"];
  laidOut(strip, () => text.textContent, () => (strip.classList.contains("lifted") ? BAND.lifted : BAND.rest));
  laidOut(text, () => text.textContent, () => BAND.rest);
  Object.defineProperty(text, "style", { get: () => strip.style, configurable: true }); // the text wraps as its band does
  // The measuring band the overlay creates: laid out like the band, from its own text and inline style.
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const node = create(tag);
    laidOut(node, () => node.textContent, () => BAND.rest);
    return node;
  };
  return { overlay: ctx.FM.overlay.create(doc), doc, FM: ctx.FM };
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("C6 (#636): with Estelita near the band and a 3-option vote, the band shows the options and is never empty over 3 s", () => {
  const { overlay, doc, FM } = world();
  const start = Date.now();
  const options = [["bossa", "Bossa"], ["reggae", "Reggae"], ["bachata", "Bachata"]].map(([value, label], i) => ({ n: i + 1, value, label, votes: 0 }));
  const vote = { type: "vote", fields: [], options, closesAt: start + 20 * 60_000, endsAt: start + 25 * 60_000 };
  // Today's two-line vote line, at its natural width, covers her.
  const full = FM.stripMessages.voteText(vote, start);
  const today = layout(full, {});
  assert.ok(today.h === 2 * BAND.linePx && overlaps({ x: BAND.left, y: STAGE - BAND.rest - today.h, w: today.w, h: today.h }, ESTELITA), "today's vote line covers her");

  // She is there before any line starts, as on air: the frame loop's first `update` comes before the controller's lists.
  overlay.update(start, [ESTELITA]);
  overlay.messages(FM.stripMessages.defaults(), start);
  // Electrónica de noche: the playing line, one line long, reaches past her left edge.
  overlay.playing({ genre: "electronica", vibe: "night" });
  overlay.vote(vote, start);
  const { strip } = doc.nodes;
  const samples = [];
  let lifted = 0;
  for (let at = start; at <= start + 60_000; at += 200) {
    overlay.update(at, [ESTELITA]);
    const on = strip.classList.contains("on") && !strip.classList.contains("dodge");
    if (on && strip.classList.contains("lifted")) lifted++;
    // The band fades in from 10 px lower (`.strip`'s translateY): a line on never reaches her box on its way in either.
    if (on) assert.ok(!overlaps({ x: strip.offsetLeft, y: strip.offsetTop, w: strip.offsetWidth, h: strip.offsetHeight + 10 }, ESTELITA), `"${doc.nodes["strip-text"].textContent}" slides over her at ${at - start} ms`);
    samples.push({ t: at - start, on, text: doc.nodes["strip-text"].textContent, box: { x: strip.offsetLeft, y: strip.offsetTop, w: strip.offsetWidth, h: strip.offsetHeight } });
  }
  let emptySince = null;
  let longest = 0;
  for (const s of samples) {
    if (s.on) {
      assert.ok(!overlaps(s.box, ESTELITA), `"${s.text}" covers Estelita at ${s.t} ms: ${JSON.stringify(s.box)}`);
      emptySince = null;
    } else {
      emptySince ??= s.t;
      longest = Math.max(longest, s.t - emptySince);
    }
  }
  assert.ok(longest <= 3000, `the band was without a visible line for ${longest} ms`);
  assert.ok(lifted > 0, "a line showed right above the vote panel while it was up");
  const voteLines = samples.filter((s) => s.on && ["[1]", "[2]", "[3]"].every((n) => s.text.includes(n)));
  assert.ok(voteLines.length > 0, `the band showed the options with their numbers: ${[...new Set(samples.filter((s) => s.on).map((s) => s.text))].join(" | ")}`);
});
