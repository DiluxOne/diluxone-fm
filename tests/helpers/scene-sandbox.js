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
function fakeContext(calls = {}) {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(
    {},
    {
      get(_, key) {
        if (key === "createRadialGradient" || key === "createLinearGradient") return () => gradient;
        if (key === "measureText") return (text) => ({ width: String(text).length * 6 });
        if (typeof calls[key] === "function") return calls[key];
        return noop;
      },
      set() {
        return true;
      },
    },
  );
}

function load(files) {
  const sandbox = { Math, console, setTimeout: () => 0 };
  sandbox.self = sandbox;
  sandbox.FM = {
    beach: {
      SHORE: 468,
      shoreline: (t, waves, x) => 468 + Math.sin(t / 1000 / 6 * Math.PI * 2) * (10 + 46 * waves) + Math.sin((x || 640) * 0.011) * 5,
      receding: (t) => Math.cos(t / 1000 / 6 * Math.PI * 2) < 0,
      mixColor: (a) => a,
      pier: { at: (k) => ({ x: 1250 - 160 * k, y: 500 - 200 * k, width: 6 }) },
      PIER_WIDTH_M: 3,
    },
  };
  // Every scene module sizes things through the shared perspective.
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "scene", "space.js"), "utf8"), sandbox);
  // The beach's life brings Estelita's dog friends (scene/friends.js), loaded before it as in index.html.
  const list = files.includes("life.js") && !files.includes("friends.js") ? files.flatMap((f) => (f === "life.js" ? ["friends.js", f] : [f])) : files;
  for (const file of list) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "scene", file), "utf8"), sandbox);
  }
  return sandbox.FM;
}

module.exports = { load, seeded, fakeContext };
