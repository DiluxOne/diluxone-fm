// The on-air overlay (scene/overlay.js) and the ?panel=1 debug panel (scene/panel.js), on a small fake DOM.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");

const plain = (x) => JSON.parse(JSON.stringify(x)); // objects built inside the vm context have another prototype
const IDS = ["live", "weather-line", "clock", "strip", "strip-text", "greetings", "panel"];
const BANNER_RULES = path.join(__dirname, "..", "scene", "holiday-banner.js"); // #690; a tree from before it has none

function overlayWorld() {
  const timers = [];
  const frames = [];
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: (fn) => frames.push(fn),
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
  });
  const doc = fakeDocument(IDS);
  return { overlay: ctx.FM.overlay.create(doc), doc, timers, frames, FM: ctx.FM };
}

test("overlay: a pass line shows on the strip, with no countdown of its own (#515), and goes away when cleared", () => {
  const { overlay, doc } = overlayWorld();
  const now = Date.now();
  overlay.block(now + 125_000);
  overlay.round("Ronda 7 · ganaron las olas");
  overlay.update(now + 1, []);
  assert.equal(doc.nodes["strip-text"].textContent, "Ronda 7 · ganaron las olas");
  assert.ok(!/\d+:\d\d/.test(doc.nodes.strip.textContent), "the vote's is the one countdown on air");
  assert.ok(doc.nodes.strip.classList.contains("on"));
  assert.ok(doc.nodes.strip.classList.contains("round"));
  overlay.screen("");
  overlay.update(now + 2, []);
  // Cleared: the round line is gone; the strip goes back to the radio's activity (#443).
  assert.notEqual(doc.nodes["strip-text"].textContent, "Ronda 7 · ganaron las olas");
  assert.ok(!doc.nodes.strip.classList.contains("round"));
});

test("overlay: the vote reaches the strip as labels, counts and the time left, without the block countdown (#443)", () => {
  const { overlay, doc } = overlayWorld();
  const now = Date.now();
  overlay.block(now + 600_000);
  const fields = [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "jazz", label: "jazz", votes: 3, share: 1 }] }];
  overlay.vote({ type: "vote", fields, endsAt: now + 600_000, closesAt: now + 300_000 });
  let seen = null;
  for (let s = 0; s < 60 && !seen; s++) {
    overlay.update(now + s * 1000, []);
    if (doc.nodes["strip-text"].textContent.startsWith("Votación:")) seen = s;
  }
  assert.notEqual(seen, null);
  assert.match(doc.nodes["strip-text"].textContent, /^Votación: jazz 3 · cierra en \d:\d\d$/);
  assert.ok(doc.nodes.strip.classList.contains("vote-line"));
  assert.ok(!doc.nodes.strip.classList.contains("vote"), "the vote panel's own class would move the strip");
  // Nobody voted: the line ends.
  overlay.vote({ type: "vote", fields: [{ ...fields[0], values: [] }], endsAt: now + 600_000, closesAt: now + 300_000 });
  overlay.update(now + seen * 1000 + 1000, []);
  assert.ok(!doc.nodes["strip-text"].textContent.startsWith("Votación:") || !doc.nodes.strip.classList.contains("on"));
});

// The strip's kind classes style only the strip: a rule that names one of them without `.strip` in the same compound
// selector (the vote panel's `.vote`, say) would move the strip on air while that kind shows.
test("overlay: no rule in styles.css but the strip's own matches a class the strip can carry (#443)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "..", "scene", "overlay.js"), "utf8");
  const kinds = JSON.parse(source.match(/const STRIP_KINDS = (\[[^\]]*\]);/)[1]);
  assert.ok(kinds.length > 5);
  const css = fs.readFileSync(path.join(__dirname, "..", "scene", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",").map((x) => x.trim())).filter((x) => !x.startsWith("@"));
  const clashes = [];
  for (const selector of selectors) {
    for (const compound of selector.split(/[\s>+~]+/)) {
      const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      if (classes.includes("strip") || compound.includes("#strip")) continue;
      for (const kind of kinds) if (classes.includes(kind)) clashes.push(`${selector} (${kind})`);
    }
  }
  assert.deepEqual(clashes, []);
});

test("overlay: the strip kind switches classes, and a visit outranks a round", () => {
  const { overlay, doc } = overlayWorld();
  const now = Date.now();
  overlay.screen("Ronda 1");
  overlay.update(now + 1, []);
  overlay.visit("Estelita saluda a todos");
  overlay.update(now + 2, []);
  assert.equal(doc.nodes["strip-text"].textContent, "Estelita saluda a todos");
  assert.ok(doc.nodes.strip.classList.contains("visit"));
  assert.ok(!doc.nodes.strip.classList.contains("round"));
});

test("overlay: a track is announced after the music settles, with the genre and vibe in its label", () => {
  const { overlay, doc, timers, FM } = overlayWorld();
  overlay.playing({ genre: "bossa", vibe: "chill" });
  overlay.track(3, "Mar de Ajó");
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1500);
  timers[0].fn();
  overlay.update(Date.now() + 1, []);
  const label = `${FM.catalog.GENRE_LABELS.bossa.charAt(0).toUpperCase()}${FM.catalog.GENRE_LABELS.bossa.slice(1)} ${FM.catalog.VIBE_LABELS.chill}`;
  assert.equal(doc.nodes["strip-text"].textContent, `♪ ${label} · Mar de Ajó`);
});

test("overlay: with no music known a track shows only its title", () => {
  const { overlay, doc, timers } = overlayWorld();
  overlay.track(1, "Solo título");
  timers[0].fn();
  overlay.update(Date.now() + 1, []);
  assert.equal(doc.nodes["strip-text"].textContent, "♪ Solo título");
});

test("overlay: the nap note shows while Estelita naps and leaves when she wakes", () => {
  const { overlay, doc } = overlayWorld();
  overlay.nap(true);
  overlay.update(Date.now() + 1, []);
  assert.match(doc.nodes["strip-text"].textContent, /siesta/);
  assert.ok(doc.nodes.strip.classList.contains("nap"));
  overlay.nap(false);
  overlay.update(Date.now() + 100_000, []);
  assert.ok(!doc.nodes.strip.classList.contains("nap"));
});

test("overlay: custom rotating messages replace the defaults", () => {
  const { overlay, doc } = overlayWorld();
  overlay.messages([{ id: "c1", kind: "custom", enabled: true, texts: ["Hola custom"], everySec: 1, showSec: 5 }]);
  overlay.update(Date.now() + 60_000, []);
  assert.equal(doc.nodes["strip-text"].textContent, "Hola custom");
});

test("overlay: greetings come in as bubbles with the author's name set as text, then fade out and are removed", () => {
  const { overlay, doc, timers, frames } = overlayWorld();
  const now = Date.now();
  overlay.greetings([{ author: "@lean", text: "<b>hola</b> desde Córdoba" }]);
  overlay.update(now, []);
  const [bubble] = doc.nodes.greetings.children;
  assert.equal(bubble.children[0].textContent, "@lean");
  assert.match(bubble.children[0].style.color, /^hsl\(\d+ 75% 72%\)$/);
  assert.equal(bubble.children[1].text, "<b>hola</b> desde Córdoba"); // a text node, never markup
  frames.forEach((f) => f());
  assert.ok(bubble.classList.contains("in"));
  overlay.update(now, []); // the same greeting does not duplicate
  assert.equal(doc.nodes.greetings.children.length, 1);
  overlay.update(now + 11_000, []); // a bubble stays 10 s (#443)
  assert.ok(bubble.classList.contains("out"));
  overlay.update(now + 11_100, []); // already leaving: not scheduled twice
  assert.equal(timers.length, 1);
  timers[0].fn();
  assert.equal(doc.nodes.greetings.children.length, 0);
});

test("overlay: a crowd of greetings shows a summary bubble with the count, and switching greetings off clears them (#443)", () => {
  const { overlay, doc } = overlayWorld();
  const now = Date.now();
  overlay.greetings(Array.from({ length: 8 }, (_, i) => ({ author: `@v${i}`, text: `hola ${i}` })));
  overlay.update(now, []);
  const [first] = doc.nodes.greetings.children;
  assert.ok(first.classList.contains("summary"));
  assert.equal(first.textContent, "8 personas saludaron a Estelita");
  const items = JSON.parse(JSON.stringify(require("../scene/strip-messages.js").defaults()));
  overlay.messages(items.map((m) => (m.kind === "greetings" ? { ...m, enabled: false } : m)));
  overlay.update(now + 100, []);
  assert.ok(first.classList.contains("out"));
  overlay.greetings([{ author: "@late", text: "hola!" }]);
  overlay.update(now + 3000, []);
  assert.ok(![...doc.nodes.greetings.children].some((b) => !b.classList.contains("out")));
});

test("overlay: after a quiet while with nothing to show, the call to action shows", () => {
  const { overlay, doc } = overlayWorld();
  overlay.greetings([]);
  overlay.update(Date.now() + 100_000, []);
  const [cta] = doc.nodes.greetings.children;
  assert.ok(cta.classList.contains("cta"));
  assert.ok(cta.textContent.length > 0);
});

test("overlay: strip and greetings dodge a guarded box they would cover", () => {
  const { overlay, doc } = overlayWorld();
  const now = Date.now();
  Object.assign(doc.nodes.strip, { offsetLeft: 10, offsetTop: 10, offsetWidth: 100, offsetHeight: 20 });
  Object.assign(doc.nodes.greetings, { offsetLeft: 500, offsetTop: 10, offsetWidth: 100, offsetHeight: 20 });
  overlay.round("Ronda 2");
  overlay.greetings([{ author: "@a", text: "hola" }]);
  overlay.update(now + 1, [{ x: 50, y: 15, w: 20, h: 5 }]);
  assert.ok(doc.nodes.strip.classList.contains("dodge"));
  assert.ok(!doc.nodes.greetings.classList.contains("dodge"));
  overlay.update(now + 2, [{ x: 520, y: 15, w: 20, h: 5 }]);
  assert.ok(!doc.nodes.strip.classList.contains("dodge"));
  assert.ok(doc.nodes.greetings.classList.contains("dodge"));
});

// #437: the weather is one fixed line under the pill, with its attribution, painted with textContent.
test("C1 (#437): overlay.weather writes the reading and its attribution into the line under the pill", () => {
  const { overlay, doc } = overlayWorld();
  overlay.weather({ temperature: 20, description: "parcialmente nublado" });
  const line = doc.nodes["weather-line"];
  assert.equal(line.textContent, "20 °C · parcialmente nublado · Clima: Open-Meteo.com");
  assert.equal(line.hidden, false);
  assert.equal(line.children.length, 0, "text only, never markup");
});

// The pill and the line where they sit at 1280×720 (e2e/overlay.spec.ts measures the real ones).
function placeTop(doc) {
  Object.assign(doc.nodes.live, { offsetLeft: 980, offsetTop: 14, offsetWidth: 252, offsetHeight: 40 });
  Object.assign(doc.nodes["weather-line"], { offsetLeft: 810, offsetTop: 58, offsetWidth: 422, offsetHeight: 22 });
}

test("C2 (#437): with a reading the weather line stays on for 10 minutes, never on a timer", () => {
  const { overlay, doc } = overlayWorld();
  placeTop(doc);
  const start = Date.now();
  overlay.weather({ temperature: 20, description: "parcialmente nublado" });
  const line = doc.nodes["weather-line"];
  const moon = [{ x: 900, y: 200, w: 60, h: 60 }]; // a disc in the sky, away from the pill and the line
  for (let t = 0; t <= 10 * 60_000; t += 200) {
    overlay.update(start + t, [], moon);
    assert.equal(line.hidden, false, `hidden at ${t} ms`);
    assert.ok(!line.classList.contains("dodge"), `faded at ${t} ms`);
    assert.equal(line.textContent, "20 °C · parcialmente nublado · Clima: Open-Meteo.com");
  }
});

test("C3 (#437): with no reading there is no weather line, and it leaves when the reading goes", () => {
  const { overlay, doc } = overlayWorld();
  const line = doc.nodes["weather-line"];
  assert.equal(line.hidden, true, "hidden before the first reading");
  assert.equal(line.textContent, "");
  for (const gone of [null, undefined, { description: "nublado" }, { temperature: Number.NaN, description: "nublado" }, { temperature: 20 }]) {
    overlay.weather({ temperature: 20, description: "parcialmente nublado" });
    assert.equal(line.hidden, false);
    overlay.weather(gone);
    assert.equal(line.hidden, true, `shown for ${JSON.stringify(gone)}`);
    assert.equal(line.textContent, "", `text left for ${JSON.stringify(gone)}`);
  }
});

test("C4 (#437): a sky disc under the pill or the line fades both, and they come back together", () => {
  const { overlay, doc } = overlayWorld();
  placeTop(doc);
  const now = Date.now();
  const { live } = doc.nodes;
  const line = doc.nodes["weather-line"];
  const faded = () => [live.classList.contains("dodge"), line.classList.contains("dodge")];
  overlay.weather({ temperature: 20, description: "parcialmente nublado" });
  overlay.update(now, [], [{ x: 850, y: 62, w: 30, h: 30 }]); // over the line alone
  assert.deepEqual(faded(), [true, true]);
  overlay.update(now + 200, [], []);
  assert.deepEqual(faded(), [false, false]);
  overlay.update(now + 400, [], [{ x: 1100, y: 0, w: 30, h: 30 }]); // over the pill alone
  assert.deepEqual(faded(), [true, true]);
  overlay.update(now + 600, [], [{ x: 200, y: 300, w: 60, h: 60 }]); // the disc leaves
  assert.deepEqual(faded(), [false, false]);
  overlay.weather(null); // a hidden line never fades the pill
  overlay.update(now + 800, [], [{ x: 850, y: 62, w: 30, h: 30 }]);
  assert.deepEqual(faded(), [false, false]);
});

test("overlay: the clock shows the hour", () => {
  const { overlay, doc } = overlayWorld();
  overlay.tick();
  assert.match(doc.nodes.clock.textContent, /\d/);
});

// ---- debug panel -------------------------------------------------------------------------------------------

function panelWorld(visible = true) {
  const ctx = loadBrowser(["genre-data.js", "genres.js", "catalog.js", "panel.js"]);
  const doc = fakeDocument(["panel"]);
  const applied = [];
  const messages = [];
  const api = {
    state: { target: { waves: 0.5, estelita: "watching_sea", time_of_day: "auto", genre: "bossa", vibe: "chill", bpm: 84 }, autopilotEnabled: true, connected: false, mode: "normal" },
    apply: (c) => applied.push(c),
    message: (m) => messages.push(m),
    setAutopilot: (on) => (api.state.autopilotEnabled = on),
    nextTrack: () => messages.push("next"),
  };
  return { panel: ctx.FM.panel.create(doc, visible, api), doc, api, applied, messages, FM: ctx.FM };
}

const find = (node, pred, out = []) => {
  if (pred(node)) out.push(node);
  for (const c of node.children || []) find(c, pred, out);
  return out;
};
const button = (doc, text) => find(doc.nodes.panel, (n) => n.tag === "button" && n.textContent === text)[0];

test("panel: hidden unless ?panel=1, and then it does nothing", () => {
  const { panel, doc } = panelWorld(false);
  panel.sync();
  panel.close();
  assert.equal(doc.nodes.panel.children.length, 0);
});

test("panel: choosing a value applies the whole current scene and music with that one change", () => {
  const { doc, applied, FM } = panelWorld();
  const time = FM.catalog.TIMES_OF_DAY.find((t) => t !== "auto");
  button(doc, time).onclick();
  assert.deepEqual(plain(applied[0].scene), { waves: 0.5, estelita: "watching_sea", time_of_day: time });
  assert.deepEqual(plain(applied[0].music), { genre: "bossa", vibe: "chill", bpm: 84 });
  const genre = FM.catalog.GENRES.find((g) => g !== "bossa");
  button(doc, genre).onclick();
  assert.equal(applied[1].music.genre, genre);
});

test("panel: sync marks the current choice pressed and shows the connection and mode", () => {
  const { panel, doc, api, FM } = panelWorld();
  panel.sync();
  assert.equal(button(doc, "bossa").attributes["aria-pressed"], "true");
  assert.equal(button(doc, FM.catalog.GENRES.find((g) => g !== "bossa")).attributes["aria-pressed"], "false");
  const status = find(doc.nodes.panel, (n) => n.className === "status")[0];
  assert.equal(status.textContent, "ws offline · mode normal");
  api.state.connected = true;
  api.state.mode = "autopilot";
  panel.sync();
  assert.equal(status.textContent, "ws connected · mode autopilot");
});

test("panel: a slider sends its number, and sync leaves the slider being dragged alone", () => {
  const { panel, doc, applied } = panelWorld();
  const [waves, bpm] = find(doc.nodes.panel, (n) => n.tag === "input");
  waves.value = "0.8";
  waves.oninput();
  assert.equal(applied[0].scene.waves, 0.8);
  bpm.value = "100";
  bpm.oninput();
  assert.equal(applied[1].music.bpm, 100);
  doc.activeElement = waves;
  waves.value = "dragging";
  panel.sync();
  assert.equal(waves.value, "dragging");
  doc.activeElement = null;
  panel.sync();
  assert.equal(waves.value, 0.5);
});

test("panel: the actions drive the scene through the same messages as the WebSocket", () => {
  const { doc, messages, api } = panelWorld();
  button(doc, "sample round").onclick();
  assert.equal(messages[0].type, "round");
  assert.equal(messages[0].round, 101);
  assert.match(messages[0].screen, /Ronda 101/);
  button(doc, "sample round").onclick();
  assert.equal(messages[1].round, 102);
  button(doc, "greetings").onclick();
  assert.equal(messages[2].items.length, 3);
  button(doc, "nap").onclick();
  assert.deepEqual(plain(messages[3]), { type: "status", mode: "autopilot" });
  api.state.mode = "autopilot";
  button(doc, "nap").onclick();
  assert.equal(messages[4].mode, "normal");
  button(doc, "autopilot").onclick();
  assert.equal(api.state.autopilotEnabled, false);
  button(doc, "next track").onclick();
  assert.equal(messages[5], "next");
});

test("panel: close() removes the controls and hides it for good", () => {
  const { panel, doc } = panelWorld();
  assert.ok(doc.nodes.panel.children.length > 0);
  panel.close();
  assert.equal(doc.nodes.panel.children.length, 0);
  assert.equal(doc.nodes.panel.hidden, true);
  panel.sync(); // a no-op now
});

// #430: the pill fades out while it would cover the sun's or the moon's disc.
test("overlay: the pill dodges a sky disc it would cover, and comes back when it moves", () => {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "strip-messages.js", "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument([...IDS, "overlay", "live"]);
  const overlay = ctx.FM.overlay.create(doc);
  const top = { offsetLeft: 852, offsetTop: 14, offsetWidth: 380, offsetHeight: 40, offsetParent: doc.nodes.overlay };
  Object.assign(doc.nodes.live, { offsetLeft: 0, offsetTop: 0, offsetWidth: 380, offsetHeight: 40, offsetParent: top });
  const now = Date.now();
  const live = doc.nodes.live.classList;

  overlay.update(now, [], [{ x: 962, y: 110, w: 56, h: 56 }]); // the moon at night, under the pill
  assert.ok(!live.contains("dodge"));
  overlay.update(now + 1, [], [{ x: 1000, y: 20, w: 56, h: 56 }]); // inside the pill, measured from its parent .top
  assert.ok(live.contains("dodge"));
  overlay.update(now + 2, [], [{ x: 400, y: 130, w: 80, h: 80 }]);
  assert.ok(!live.contains("dodge"));
  overlay.update(now + 3, []); // no sky given: nothing dodges
  assert.ok(!live.contains("dodge"));
});

test("overlay: a page without the pill still updates", () => {
  const { overlay } = overlayWorld();
  overlay.update(Date.now(), [], [{ x: 0, y: 0, w: 2000, h: 2000 }]);
});

test("overlay: the bot's reply shows as the fixed line on the strip (#443 C5)", () => {
  const { overlay, doc } = overlayWorld();
  overlay.reply();
  overlay.update(Date.now(), []);
  assert.equal(doc.nodes["strip-text"].textContent, "La radio le respondió al chat");
  assert.ok(doc.nodes.strip.classList.contains("reply"));
});

// #636 C5: a library track's title already starts with its style ("Pop tranqui · …", controller/library.ts
// libraryTitle): its line names that one style, the track's own, whatever the scene's current label; a composed title,
// with no style, still gets the scene's label once.
test("C5 (#636): a track's line names its style once, the track's own", () => {
  const { overlay, doc, timers } = overlayWorld();
  overlay.playing({ genre: "electronic", vibe: "night" });
  overlay.track(4, "Pop tranqui · Susurro de las olas");
  timers.at(-1).fn();
  overlay.update(Date.now() + 1, []);
  assert.equal(doc.nodes["strip-text"].textContent, "♪ Pop tranqui · Susurro de las olas");

  const other = overlayWorld();
  other.overlay.playing({ genre: "pop", vibe: "chill" });
  other.overlay.track(5, "Pop tranqui");
  other.timers.at(-1).fn();
  other.overlay.update(Date.now() + 1, []);
  assert.equal(other.doc.nodes["strip-text"].textContent, "♪ Pop tranqui");

  const composed = overlayWorld();
  composed.overlay.playing({ genre: "electronic", vibe: "night" });
  composed.overlay.track(6, "Dulce tarde de otoño");
  composed.timers.at(-1).fn();
  composed.overlay.update(Date.now() + 1, []);
  const text = composed.doc.nodes["strip-text"].textContent;
  assert.match(text, /^♪ Electrónica de noche · Dulce tarde de otoño$/i);
});

// #690: the holiday banner joins the pill's and the weather line's one fade (#430, #437).
test("C4 (#690): a sky disc under the pill, the weather line or the holiday banner fades the three, and they come back together", () => {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "strip-messages.js", ...(fs.existsSync(BANNER_RULES) ? ["holiday-banner.js"] : []), "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument([...IDS, "holiday-banner"]);
  const overlay = ctx.FM.overlay.create(doc);
  let at = Date.parse("2027-01-02T12:00:00-03:00");
  ctx.FM.clock.now = () => new Date(at);
  placeTop(doc);
  const banner = doc.nodes["holiday-banner"];
  Object.assign(banner, { offsetLeft: 980, offsetTop: 84, offsetWidth: 252, offsetHeight: 22 });
  banner.hidden = true; // as scene/index.html has it
  const rows = [doc.nodes.live, doc.nodes["weather-line"], banner];
  const faded = () => rows.map((n) => n.classList.contains("dodge"));
  const now = Date.now();
  const clear = [{ x: 200, y: 300, w: 60, h: 60 }];
  const underBanner = [{ x: 1000, y: 90, w: 56, h: 56 }]; // over the banner alone
  overlay.weather({ temperature: 20, description: "parcialmente nublado" });
  assert.equal(typeof overlay.banner, "function", "the overlay takes no holiday banner");
  overlay.banner({ type: "banner", enabled: true, texts: ["¡Feliz 2027!"], color: "dorado", from: "2027-01-01", to: "2027-01-03" });
  overlay.update(now, [], clear);
  assert.equal(banner.hidden, false);
  assert.deepEqual(faded(), [false, false, false]);
  const over = { pill: [{ x: 1100, y: 0, w: 30, h: 30 }], "weather line": [{ x: 850, y: 62, w: 30, h: 30 }], banner: underBanner };
  for (const [name, disc] of Object.entries(over)) {
    overlay.update(now, [], disc);
    assert.deepEqual(faded(), [true, true, true], `a disc under the ${name}`);
    overlay.update(now, [], clear);
    assert.deepEqual(faded(), [false, false, false], `the disc under the ${name} gone`);
  }
  // Two discs: they stay faded until none of the three covers one.
  overlay.update(now, [], [...over.pill, ...underBanner]);
  overlay.update(now, [], underBanner);
  assert.deepEqual(faded(), [true, true, true], "the banner still covers one");
  // A hidden banner fades nothing, and its last day ends the fade it caused.
  at = Date.parse("2027-01-04T00:00:00-03:00");
  overlay.update(now, [], underBanner);
  assert.equal(banner.hidden, true);
  assert.deepEqual(faded(), [false, false, false], "a hidden banner never fades the others");
});

// #690: with the third row the night moon sat under the banner and hid the three all night. Every minute of the nights of
// the holiday, with a weather reading: the real light's discs, the rows at their real places, one overlay on one clock.
test("#690: the pill, the weather line and the holiday banner stay on through the whole night of January 1, 2 and 3", () => {
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "help.js", "weather-model.js", "frame-math.js", "strip-messages.js", ...(fs.existsSync(BANNER_RULES) ? ["holiday-banner.js"] : []), "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const { weatherModel: model, frameMath } = ctx.FM;
  const doc = fakeDocument([...IDS, "holiday-banner"]);
  const overlay = ctx.FM.overlay.create(doc);
  const start = Date.parse("2027-01-01T00:00:00-03:00");
  let at = start;
  ctx.FM.clock.now = () => new Date(at);
  placeTop(doc);
  const banner = doc.nodes["holiday-banner"];
  Object.assign(banner, { offsetLeft: 980, offsetTop: 84, offsetWidth: 252, offsetHeight: 22 });
  banner.hidden = true; // as scene/index.html has it
  const sun = { sunrise: "05:42", sunset: "20:12" }; // Mar de Ajó in the first days of January
  overlay.weather({ temperature: 20, description: "parcialmente nublado" });
  assert.equal(typeof overlay.banner, "function", "the overlay takes no holiday banner");
  overlay.banner({ type: "banner", enabled: true, texts: ["¡Feliz 2027!"], color: "dorado", from: "2027-01-01", to: "2027-01-03" });
  const rows = { pill: doc.nodes.live, "weather line": doc.nodes["weather-line"], banner };
  let nights = 0;
  let moons = 0;
  for (let minute = 0; minute < 3 * 24 * 60; minute++) {
    const h = (minute % (24 * 60)) / 60;
    if (h >= model.hours(sun.sunrise) && h < model.hours(sun.sunset)) continue;
    at = start + minute * 60_000;
    const discs = frameMath.skyDiscs(model.daylightAt(h, sun));
    overlay.update(at, [], discs);
    nights++;
    moons += discs.length;
    for (const [name, node] of Object.entries(rows)) {
      assert.ok(!node.hidden && !node.classList.contains("dodge"), `the ${name} is off at ${new Date(at - 3 * 3600_000).toISOString().slice(0, 16)}`);
    }
  }
  assert.equal(nights, 3 * (24 * 60 - 870), "every minute of the three nights");
  assert.ok(moons > nights * 0.9, `the moon is up: ${moons} of ${nights} minutes`);
});
