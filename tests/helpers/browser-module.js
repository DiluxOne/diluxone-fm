// Runs scene files as the browser does (no `module`, everything on `self.FM`) in a fresh context, with the
// globals a test gives (WebSocket, setTimeout, document…). The real file path is kept so coverage counts it.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadBrowser(files, globals = {}) {
  const context = { Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, console, ...globals };
  if (!("self" in globals)) context.self = context; // `self: undefined` loads it the old way, on `this`
  vm.createContext(context);
  // scene/beach.js reads the palettes of scene/weather-model.js, loaded before it as in index.html.
  const list = files.includes("beach.js") && !files.includes("weather-model.js") ? files.flatMap((f) => (f === "beach.js" ? ["weather-model.js", f] : [f])) : files;
  for (const file of list) {
    const filename = path.join(__dirname, "..", "..", "scene", file);
    vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
  }
  return context;
}

module.exports = { loadBrowser };
