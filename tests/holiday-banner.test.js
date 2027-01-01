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
