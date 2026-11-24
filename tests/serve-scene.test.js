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
async function startScene(t, extra = {}) {
  const port = await freePort();
  const env = { ...process.env, FM_SCENE_PORT: String(port), ...extra };
  if (!("FM_SCENE_PUBLIC_WS" in extra)) delete env.FM_SCENE_PUBLIC_WS;
  const child = spawn(process.execPath, [SCRIPT], { env, stdio: ["ignore", "pipe", "pipe"] });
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

// The home target's scene socket over `tailscale serve` (infra/README.md): one wss:// origin, added to connect-src.
test("FM_SCENE_PUBLIC_WS adds that one wss:// origin to connect-src and nothing more (C1)", async (t) => {
  const wss = "wss://home.tail1234.ts.net:8445";
  const { port } = await startScene(t, { FM_SCENE_PUBLIC_WS: wss });
  const res = await get(port, "/");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-security-policy"], CSP.replace("ws://localhost:*;", `ws://localhost:* ${wss};`));
});

test("a bad FM_SCENE_PUBLIC_WS is ignored: the CSP stays the default (C1)", async (t) => {
  const { port, child } = await startScene(t, { FM_SCENE_PUBLIC_WS: "wss://evil.example; script-src *" });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  assertSecurityHeaders((await get(port, "/")).headers, "bad value");
  await new Promise((r) => setTimeout(r, 50));
  assert.match(err, /FM_SCENE_PUBLIC_WS/);
  assert.doesNotMatch(err, /evil/);
});

test("publicWsOrigin accepts only a bare wss:// origin (C1)", () => {
  const { publicWsOrigin } = require(SCRIPT);
  assert.equal(publicWsOrigin("wss://home.tail1234.ts.net:8445"), "wss://home.tail1234.ts.net:8445");
  assert.equal(publicWsOrigin("wss://home.tail1234.ts.net"), "wss://home.tail1234.ts.net");
  assert.equal(publicWsOrigin("WSS://Home.Tail1234.ts.net:8445"), "wss://home.tail1234.ts.net:8445");
  assert.equal(publicWsOrigin("wss://home.tail1234.ts.net:443"), "wss://home.tail1234.ts.net:443");
  for (const bad of [undefined, "", "ws://home.ts.net:8445", "https://home.ts.net", "wss://home.ts.net:8445/", "wss://home.ts.net/x", "wss://home.ts.net?a=1", "wss://u:p@home.ts.net", "wss://home.ts.net:8445 *", "wss://home.ts.net;", "wss://'self'", "wss://home.ts.net:99999", "wss://*.ts.net", " wss://home.ts.net"]) {
    assert.equal(publicWsOrigin(bad), null, String(bad));
  }
});
