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

const CSP = "default-src 'self'; script-src 'self' blob:; connect-src 'self' blob: ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; media-src 'self' blob: http://127.0.0.1:* http://localhost:*; font-src 'self'; object-src 'none'; base-uri 'none'";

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

// The home target's scene socket over `tailscale serve` (infra/README.md): one wss:// origin, added to connect-src,
// and its https:// twin to media-src, where the library's tracks come from (#485).
test("FM_SCENE_PUBLIC_WS adds that one wss:// origin to connect-src and nothing more (C1)", async (t) => {
  const wss = "wss://home.tail1234.ts.net:8445";
  const { port } = await startScene(t, { FM_SCENE_PUBLIC_WS: wss });
  const res = await get(port, "/");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-security-policy"], CSP.replace("ws://localhost:*;", `ws://localhost:* ${wss};`).replace("http://localhost:*;", "http://localhost:* https://home.tail1234.ts.net:8445;"));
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

// C4 (#347): the scene's page loads with no 404. Every URL it requests answers 200 through serve-scene's own
// handler: from index.html its scripts, stylesheet and icon (a page with no icon asks for /favicon.ico); from
// styles.css its fonts; from samples/samples.js every sample; and every source map a vendored script names.
test("every URL the scene's page requests answers 200 (C4)", async () => {
  const fs = require("node:fs");
  const { handle } = require(SCRIPT);
  const SCENE = path.join(__dirname, "..", "scene");
  const get = (url) =>
    new Promise((resolve) => {
      const res = { writeHead(status) { this.statusCode = status; return this; }, end() { resolve(this.statusCode); } };
      handle({ url }, res);
    });
  const html = fs.readFileSync(path.join(SCENE, "index.html"), "utf8");
  const urls = new Set();
  for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) urls.add(`/${src}`);
  for (const [, href] of html.matchAll(/<link[^>]*\shref="([^"]+)"/g)) if (!href.startsWith("data:")) urls.add(`/${href}`);
  const icon = /<link[^>]*rel="icon"[^>]*href="([^"]+)"/.exec(html);
  assert.ok(icon, "index.html names its icon, so the browser never asks for /favicon.ico");
  assert.ok(icon[1] === "data:," || urls.has(`/${icon[1]}`), "the icon is inline or served");
  const css = fs.readFileSync(path.join(SCENE, "styles.css"), "utf8");
  for (const [, href] of css.matchAll(/url\("?([^")]+)"?\)/g)) if (!href.startsWith("data:")) urls.add(`/${href}`);
  const root = {};
  new Function("self", fs.readFileSync(path.join(SCENE, "samples", "samples.js"), "utf8"))(root);
  const files = [];
  const walk = (v) => (typeof v === "string" ? files.push(v) : v && typeof v === "object" && Object.values(v).forEach(walk));
  walk(root.FM.samples);
  assert.ok(files.length > 50, "the sample map lists the samples");
  for (const file of files) urls.add(`/samples/${file}`);
  for (const name of fs.readdirSync(path.join(SCENE, "vendor")).filter((n) => n.endsWith(".js"))) {
    const map = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(fs.readFileSync(path.join(SCENE, "vendor", name), "utf8"));
    if (map) urls.add(`/vendor/${map[1]}`);
  }
  assert.ok(urls.has("/vendor/Tone.js.map"), "Tone.js names its source map");
  const missing = [];
  for (const url of urls) if ((await get(url)) !== 200) missing.push(url);
  assert.deepEqual(missing, []);
});

// C4 (#347): the vendored source map is served as JSON, not as an unknown octet stream the browser's tools refuse.
test("the vendored source map answers as JSON (C4)", async () => {
  const { handle } = require(SCRIPT);
  const answer = await new Promise((resolve) => {
    const res = {
      writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
      end() { resolve(this); },
    };
    handle({ url: "/vendor/Tone.js.map" }, res);
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.headers["content-type"], "application/json; charset=utf-8");
});
