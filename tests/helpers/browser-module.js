// Runs scene files as the browser does (no `module`, everything on `self.FM`) in a fresh context, with the
// globals a test gives (WebSocket, setTimeout, document…). The real file path is kept so coverage counts it.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadBrowser(files, globals = {}) {
  const context = { Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, console, ...globals };
  if (!("self" in globals)) context.self = context; // `self: undefined` loads it the old way, on `this`
  vm.createContext(context);
  for (const file of files) {
    const filename = path.join(__dirname, "..", "..", "scene", file);
    vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
  }
  return context;
}

module.exports = { loadBrowser };
