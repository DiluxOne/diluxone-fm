// The holiday banner (#690, scene/holiday-banner.js): its limits, its shape check and its days in Argentina time; the
// controller's `banner` message (scene/messages.js); and the row the overlay shows with it (scene/overlay.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBrowser } = require("./helpers/browser-module.js");
const { fakeDocument } = require("./helpers/fake-dom.js");

const FILE = path.join(__dirname, "..", "scene", "holiday-banner.js");
const plain = (x) => JSON.parse(JSON.stringify(x)); // objects built inside the vm context have another prototype
// Asserted before it is used: on a tree without the banner these tests fail on this line, not on a missing file.
function rules() {
  assert.ok(fs.existsSync(FILE), "scene/holiday-banner.js is not there");
  return require(FILE);
}

const CONFIG = { enabled: true, texts: ["¡Feliz 2027!"], color: "dorado", from: "2027-01-01", to: "2027-01-03" };
// An Argentina wall-clock time (UTC−3) as an instant.
const art = (local) => Date.parse(`${local}:00-03:00`);
// The four instants of C1, and whether the banner shows at each.
const INSTANTS = [["2026-12-31T23:59", false], ["2027-01-01T00:00", true], ["2027-01-03T23:59", true], ["2027-01-04T00:00", false]];

// The overlay as the page loads it, on a small fake DOM and a clock the test moves (`world.at`).
function overlayWorld() {
  rules();
  const ctx = loadBrowser(["clock.js", "genre-data.js", "genres.js", "catalog.js", "sheet.js", "help.js", "weather-model.js", "strip-messages.js", "holiday-banner.js", "messages.js", "vote-panel.js", "ticker.js", "overlay.js"], {
    requestAnimationFrame: () => {},
    setTimeout: () => {},
  });
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings", "holiday-banner"]);
  const world = { FM: ctx.FM, doc, at: art("2027-01-02T12:00"), overlay: null, row: doc.nodes["holiday-banner"] };
  ctx.FM.clock.now = () => new Date(world.at);
  Object.assign(doc.nodes.live, { offsetLeft: 980, offsetTop: 14, offsetWidth: 252, offsetHeight: 40 });
  world.row.hidden = true; // as scene/index.html has it
  world.overlay = ctx.FM.overlay.create(doc);
  // The message as the socket hands it to the overlay, through the scene's own check.
  world.send = (config) => {
    const m = ctx.FM.messages.validate({ type: "banner", ...config });
    assert.ok(m, `the scene dropped ${JSON.stringify(config)}`);
    world.overlay.banner(m);
  };
  return world;
}

test("C1: it shows from the first day's 00:00 to the last day's 23:59, Argentina time", () => {
  const { shown } = rules();
  for (const [local, on] of INSTANTS) assert.equal(shown(CONFIG, art(local)), on, local);
});

test("C1: with one message, the row comes and goes by the clock alone", () => {
  const world = overlayWorld();
  world.at = art(INSTANTS[0][0]);
  world.send(CONFIG);
  for (const [local, on] of INSTANTS) {
    world.at = art(local);
    world.overlay.update(Date.now(), []);
    assert.equal(!world.row.hidden, on, local);
  }
});

test("it is hidden while off, with no text, or with a day missing: never on air without an end", () => {
  const { shown, defaults } = rules();
  const noon = art("2027-01-02T12:00");
  assert.equal(shown(CONFIG, noon), true);
  assert.equal(shown(defaults(), noon), false);
  for (const change of [{ enabled: false }, { texts: [] }, { from: "" }, { to: "" }, { from: "", to: "" }]) {
    assert.equal(shown({ ...CONFIG, ...change }, noon), false, JSON.stringify(change));
  }
  assert.equal(shown({ ...CONFIG, from: "2027-01-02", to: "2027-01-02" }, noon), true, "one day alone");
});

test("the limits, the colors and the defaults are the contract's", () => {
  const { LIMITS, COLORS, defaults, check } = rules();
  assert.deepEqual(LIMITS, { textsMin: 1, textsMax: 5, textMax: 40 });
  assert.deepEqual(COLORS, ["dorado", "celeste", "rosa", "verde"]);
  assert.deepEqual(defaults(), { enabled: false, texts: [], color: "dorado", from: "", to: "" });
  assert.equal(check(defaults()), true);
  defaults().texts.push("x");
  assert.deepEqual(defaults().texts, [], "each call gives a list of its own");
});

test("the shape check takes a whole valid config and refuses anything else", () => {
  const { check, COLORS } = rules();
  const good = [
    {},
    { texts: ["a".repeat(40), "b", "c", "d", "e"] },
    { enabled: false, from: "", to: "" },
    { to: "" },
    { from: "" },
    { from: "2028-02-29", to: "2028-02-29" },
    ...COLORS.map((color) => ({ color })),
  ];
  for (const change of good) assert.equal(check({ ...CONFIG, ...change }), true, JSON.stringify(change));
  const bad = [
    { enabled: 1 },
    { enabled: undefined },
    { texts: "¡Feliz 2027!" },
    { texts: [""] },
    { texts: ["   "] },
    { texts: [2027] },
    { texts: ["a".repeat(41)] },
    { texts: ["a", "b", "c", "d", "e", "f"] },
    { color: "rojo" },
    { color: "#fff" },
    { from: "2027-02-30", to: "2027-03-01" },
    { from: "2027-13-01", to: "2028-01-01" },
    { from: "2027-1-1" },
    { from: "01/01/2027" },
    { from: null },
    { to: 20270103 },
    { from: "2027-01-04" }, // after the last day
    { speed: 400 },
  ];
  for (const change of bad) assert.equal(check({ ...CONFIG, ...change }), false, JSON.stringify(change));
  const { to, ...missing } = CONFIG;
  for (const config of [missing, null, undefined, [], "dorado", 1]) assert.equal(check(config), false, JSON.stringify(config));
});

test("the scene takes the `banner` message whole and valid, or drops it", () => {
  rules();
  const { validate } = require("../scene/messages.js");
  const texts = ["¡Feliz 2027!", "¡Feliz Año Nuevo!"];
  const m = validate({ type: "banner", ...CONFIG, texts });
  assert.deepEqual(m, { type: "banner", ...CONFIG, texts });
  assert.notEqual(m.texts, texts, "a list of its own");
  for (const change of [{ color: "red" }, { texts: ["a".repeat(41)] }, { from: "2027-02-30" }, { extra: 1 }, { texts: null }]) {
    assert.equal(validate({ type: "banner", ...CONFIG, ...change }), null, JSON.stringify(change));
  }
  // In a page that does not load the module the message is dropped, and nothing breaks.
  const { FM } = loadBrowser(["genre-data.js", "genres.js", "catalog.js", "sheet.js", "help.js", "weather-model.js", "strip-messages.js", "messages.js"]);
  assert.equal(FM.messages.validate({ type: "banner", ...CONFIG }), null);
});

test("the page loads the rules before scene/messages.js", () => {
  rules();
  const html = fs.readFileSync(path.join(__dirname, "..", "scene", "index.html"), "utf8");
  const at = (src) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at("holiday-banner.js") > 0 && at("holiday-banner.js") < at("messages.js"));
});

// The row's text and how far it has gone from where it enters, the row's right edge (px).
const line = (world) => world.row.children[0];
function gone(world) {
  const m = /^translateX\((-?[\d.]+)px\)$/.exec(line(world).style.transform || "");
  assert.ok(m, `the text's transform is ${line(world).style.transform}`);
  return 0 - Number(m[1]);
}
// A banner on air, its text 100 px wide in a row as wide as the 252 px pill.
function onAir(config = CONFIG) {
  const world = overlayWorld();
  world.send(config);
  line(world).offsetWidth = 100;
  world.overlay.update(Date.now(), []);
  assert.equal(world.row.hidden, false);
  return world;
}
const move = (world, seconds) => {
  for (let i = 0; i < Math.round(seconds * 30); i++) world.overlay.moveBanner(1 / 30);
};
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 0.01, `${message}: ${a}, not ${b}`);

test("the row is as wide as the pill and follows it, in its color, with its texts in one line as plain text", () => {
  const world = onAir({ ...CONFIG, texts: ["¡Feliz 2027!", "<b>¡Feliz Año Nuevo!</b>"], color: "celeste" });
  assert.equal(line(world).textContent, "¡Feliz 2027! · <b>¡Feliz Año Nuevo!</b>");
  assert.equal(line(world).children.length, 0, "text only, never markup");
  assert.equal(world.row.style.width, "252px");
  assert.ok(world.row.classList.contains("color-celeste"));
  world.doc.nodes.live.offsetWidth = 264; // "9:59 PM" to "10:00 PM"
  world.overlay.update(Date.now(), []);
  assert.equal(world.row.style.width, "264px");
});

test("the text enters at the right edge, goes left at 40 px/s and enters again once it has left", () => {
  const world = onAir();
  assert.equal(gone(world), 0, "it starts at the right edge");
  move(world, 1);
  near(gone(world), 40, "after a second");
  move(world, 7.5);
  near(gone(world), 340, "after 8.5 s");
  move(world, 0.5); // 352 px, the row's width and the text's: it has left at the left edge
  assert.ok(gone(world) < 20, `it enters again: ${gone(world)}`);
});

test("the same config, other days, another color or a wider pill never restart or jump the movement", () => {
  const world = onAir();
  move(world, 2);
  const before = gone(world);
  for (const change of [{}, { to: "2027-01-05" }, { color: "verde" }]) {
    world.send({ ...CONFIG, ...change });
    world.overlay.update(Date.now(), []);
    assert.equal(gone(world), before, JSON.stringify(change));
  }
  assert.ok(world.row.classList.contains("color-verde"));
  assert.ok(!world.row.classList.contains("color-dorado"), "one color at a time");
  world.doc.nodes.live.offsetWidth = 264;
  world.overlay.update(Date.now(), []);
  assert.equal(gone(world), before);
  move(world, 1);
  near(gone(world), before + 40, "and it goes on");
});

test("new texts, or the row coming back, start from the right edge; a hidden row does not move", () => {
  const world = onAir();
  move(world, 2);
  world.send({ ...CONFIG, texts: ["¡Feliz Año Nuevo!"] });
  world.overlay.update(Date.now(), []);
  assert.equal(gone(world), 0, "new texts");
  assert.equal(line(world).textContent, "¡Feliz Año Nuevo!");

  move(world, 2);
  world.at = art("2027-01-04T00:00");
  world.overlay.update(Date.now(), []);
  assert.equal(world.row.hidden, true);
  const left = gone(world);
  move(world, 1);
  assert.equal(gone(world), left, "a hidden row stays put");
  world.at = art("2027-01-03T23:59");
  world.overlay.update(Date.now(), []);
  assert.equal(world.row.hidden, false);
  assert.equal(gone(world), 0, "back from the right edge");
});

test("a page without the row takes the message and moves nothing", () => {
  const world = overlayWorld();
  const doc = fakeDocument(["live", "weather-line", "clock", "strip", "strip-text", "greetings"]);
  const overlay = world.FM.overlay.create(doc);
  overlay.banner({ ...CONFIG });
  overlay.update(Date.now(), []);
  overlay.moveBanner(1 / 30);
});
