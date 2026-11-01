const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "scripts", "serve-scene.js");

// A free port: listen on 0, read it, close.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// Starts the script as its own process and waits for its "scene on" line.
async function startScene(t) {
  const port = await freePort();
  const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, FM_SCENE_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => String(chunk).includes("scene on") && resolve());
    child.once("exit", (code) => reject(new Error(`serve-scene exited with ${code}`)));
  });
  return { port, child };
}

// A raw GET, so the path goes out exactly as written (no client-side normalising).
function get(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res));
    });
    req.on("error", reject);
    req.end();
  });
}

test("serve-scene answers 400 to a malformed path and keeps serving (C1)", async (t) => {
  const { port, child } = await startScene(t);
  assert.equal((await get(port, "/%E0%A4%A")).statusCode, 400);
  assert.equal((await get(port, "/%00")).statusCode, 400);
  assert.equal(child.exitCode, null);
  assert.equal((await get(port, "/")).statusCode, 200);
});
