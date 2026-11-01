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

const CSP = "default-src 'self'; script-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'none'";

function assertSecurityHeaders(headers, what) {
  assert.equal(headers["content-security-policy"], CSP, `${what}: CSP`);
  assert.equal(headers["x-content-type-options"], "nosniff", `${what}: nosniff`);
}

test("every answer of serve-scene carries the CSP and nosniff: 200, 400, 404 (C2)", async (t) => {
  const { port } = await startScene(t);
  const ok = await get(port, "/");
  assert.equal(ok.statusCode, 200);
  assertSecurityHeaders(ok.headers, "200");
  const bad = await get(port, "/%E0%A4%A");
  assert.equal(bad.statusCode, 400);
  assertSecurityHeaders(bad.headers, "400");
  const missing = await get(port, "/no-such-file.js");
  assert.equal(missing.statusCode, 404);
  assertSecurityHeaders(missing.headers, "404");
});

// HTTP's parser and URL resolution keep every real request path under scene/,
// so the 403 is reached by handing the handler a path that resolves outside it.
test("the 403 of serve-scene carries the CSP and nosniff too (C2)", () => {
  const { handle } = require(SCRIPT);
  const res = { headers: {}, writeHead(status, headers = {}) { this.statusCode = status; Object.assign(this.headers, headers); return this; }, end() {} };
  handle({ url: "a:..%2F..%2Fetc%2Fpasswd" }, res);
  assert.equal(res.statusCode, 403);
  assertSecurityHeaders(Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), v])), "403");
});
