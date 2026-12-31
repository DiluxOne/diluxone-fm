// Loads browser scene modules into a sandbox with a minimal beach, so behaviour can be simulated in Node.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function seeded(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A canvas context that accepts every call; `calls` may spy on some of them (e.g. { fillText(text) {} }).
// The scene's draws read the context's members millions of times in a long run: each member is looked up once, by
// the proxy under it, then kept on the context itself (#407). Writes are accepted and dropped, as before.
function fakeContext(calls = {}) {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const member = (key) => {
    if (key === "createRadialGradient" || key === "createLinearGradient") return () => gradient;
    if (key === "measureText") return (text) => ({ width: String(text).length * 6 });
    if (typeof calls[key] === "function") return calls[key];
    return noop;
  };
  const lookup = new Proxy(
    {},
    {
      get(_, key, ctx) {
        const value = member(key);
        Object.defineProperty(ctx, key, { get: () => value, set: noop, configurable: true });
        return value;
      },
      set() {
        return true;
      },
    },
  );
  return Object.create(lookup);
}

// The globals scene code calls in its per-frame loops.
const FAST_GLOBALS = ["Math", "Object", "Array", "Number", "Boolean"];

// options.beach: load the real scene/beach.js (umbrella, dune, the real shoreline) in place of the minimal stub.
// options.random: a random function (e.g. seeded(n)) the scene's Math.random uses, so a run repeats exactly; the
// sandbox then gets its own Math (the real one as its prototype), and the test's Math is left untouched.
// options.document: what the scene finds as `document` (its createElement makes the offscreen canvases); none by
// default, so the scene draws straight onto the context it is given.
function load(files, options = {}) {
  const math = typeof options.random === "function" ? Object.create(Math, { random: { value: options.random } }) : Math;
  const sandbox = { Math: math, console, setTimeout: () => 0 };
  if (options.document) sandbox.document = options.document;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  // A bare global in a vm context (Math.max, Object.keys…) is looked up through the sandbox's interceptor, about a
  // hundred times slower than in a page (#364). Script-scope bindings of the same objects are found first, so the
  // scene's hot loops run at their real speed; they are the very objects the sandbox holds (the test's own Math).
  vm.runInContext(`const ${FAST_GLOBALS.map((g) => `${g} = globalThis.${g}`).join(", ")};`, sandbox);
  sandbox.FM = {
    beach: {
      SHORE: 468,
      shoreline: (t, waves, x) => 468 + Math.sin(t / 1000 / 6 * Math.PI * 2) * (10 + 46 * waves) + Math.sin((x || 640) * 0.011) * 5,
      receding: (t) => Math.cos(t / 1000 / 6 * Math.PI * 2) < 0,
      mixColor: (a) => a,
      rgba: () => "rgba(0,0,0,0)",
    },
  };
  // Every scene module sizes things through the shared perspective.
  run(path.join(__dirname, "..", "..", "scene", "space.js"), sandbox);
  // The drawn bodies' measure (#609), loaded after it as in index.html. A tree from before #609 has none: the tests
  // that measure the drawn bodies then fail on what they assert, not on a missing file.
  const bodySpace = path.join(__dirname, "..", "..", "scene", "body-space.js");
  if (fs.existsSync(bodySpace)) run(bodySpace, sandbox);
  // scene/beach.js reads the palettes of scene/weather-model.js, loaded before it as in index.html.
  if (options.beach || (files.includes("beach.js") && !files.includes("weather-model.js"))) run(path.join(__dirname, "..", "..", "scene", "weather-model.js"), sandbox);
  if (options.beach) {
    delete sandbox.FM.beach;
    run(path.join(__dirname, "..", "..", "scene", "beach.js"), sandbox);
  }
  // The beach's life brings Estelita's dog friends (scene/friends.js) and the beach groups (scene/families.js), loaded
  // before it as in index.html. The groups come only with a clock (FM.clock, from clock.js or the test).
  let list = files.includes("life.js") && !files.includes("friends.js") ? files.flatMap((f) => (f === "life.js" ? ["friends.js", "ball.js", "families.js", f] : [f])) : files;
  // Whose turn it is on the beach (scene/beach-turn.js, #655), before life.js wherever it is loaded.
  if (list.includes("life.js") && !list.includes("beach-turn.js")) list = list.flatMap((f) => (f === "life.js" ? ["beach-turn.js", f] : [f]));
  // The groups' bodies (scene/body-moves.js, #668), before families.js wherever it is loaded, as in index.html.
  if (list.includes("families.js") && !list.includes("body-moves.js")) list = list.flatMap((f) => (f === "families.js" ? ["body-moves.js", f] : [f]));
  // The pier asks the planner of its crowd (scene/pier-crowd.js), loaded before it as in index.html (#576).
  if (list.includes("pier.js") && !list.includes("pier-crowd.js")) list = list.flatMap((f) => (f === "pier.js" ? ["pier-crowd.js", f] : [f]));
  for (const file of list) {
    const filename = path.join(__dirname, "..", "..", "scene", file);
    // A scene file that does not exist yet loads nothing: the test then fails on what it asserts, not on a missing
    // file (the "Test first" check runs a new test on the code before it).
    if (fs.existsSync(filename)) run(filename, sandbox);
  }
  return sandbox.FM;
}

// The real file path is the script name, so coverage counts the scene file.
function run(filename, sandbox) {
  vm.runInContext(fs.readFileSync(filename, "utf8"), sandbox, { filename });
}

module.exports = { load, seeded, fakeContext };
