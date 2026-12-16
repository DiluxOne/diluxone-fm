// Static server for scene/ on 127.0.0.1 only. On the VM it runs as the fm-scene service.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const HOST = "127.0.0.1";
const PORT = Number(process.env.FM_SCENE_PORT || 8080);
const ROOT = path.join(__dirname, "..", "scene");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".ogg": "audio/ogg",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

// The file a request path names, or null when the path cannot be decoded
// (a bad escape like %E0%A4%A, or a NUL byte that fs would throw on).
function fileFor(reqUrl) {
  let decoded;
  try {
    decoded = decodeURIComponent(new URL(reqUrl, `http://${HOST}`).pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  return path.join(ROOT, path.normalize(decoded).replace(/^([/\\])+/, "") || "index.html");
}

// FM_SCENE_PUBLIC_WS, the scene's socket as the home target publishes it with
// `tailscale serve` (infra/README.md): only a bare wss://host[:port] origin,
// lower-cased, or null. It goes into a CSP header and a URL, so nothing else
// (a path, a query, credentials, a space, a `;`, a wildcard) gets through.
function publicWsOrigin(value) {
  if (typeof value !== "string" || !/^wss:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value)) return null;
  try {
    new URL(value); // a port over 65535 or a malformed host throws
  } catch {
    return null;
  }
  return value.toLowerCase();
}

const PUBLIC_WS = process.env.FM_SCENE_PUBLIC_WS ? publicWsOrigin(process.env.FM_SCENE_PUBLIC_WS) : null;
// The library's tracks (#485) come from the controller's socket server, over http on 127.0.0.1 or localhost, or at
// the public socket's own https origin on the home target.
const PUBLIC_MEDIA = PUBLIC_WS ? PUBLIC_WS.replace(/^wss:/, "https:") : null;

// Sent on every answer: the scene runs from its own origin only. Tone.js
// builds its AudioWorklets (the pluck voices' comb filter) as blob: URLs that
// standardized-audio-context fetches before loading, hence blob: in both
// script-src and connect-src, and the control center reaches
// the scene's WebSocket on 127.0.0.1 or localhost (and, on the home target,
// at its one public wss:// origin). Media also from the controller on 127.0.0.1 or localhost: the library's
// tracks (#485).
const SECURITY_HEADERS = {
  "content-security-policy": `default-src 'self'; script-src 'self' blob:; connect-src 'self' blob: ws://127.0.0.1:* ws://localhost:*${PUBLIC_WS ? ` ${PUBLIC_WS}` : ""}; img-src 'self' data:; media-src 'self' blob: http://127.0.0.1:* http://localhost:*${PUBLIC_MEDIA ? ` ${PUBLIC_MEDIA}` : ""}; font-src 'self'; object-src 'none'; base-uri 'none'`,
  "x-content-type-options": "nosniff",
};

function send(res, status, headers = {}, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function handle(req, res) {
  const file = fileFor(req.url);
  if (file === null) {
    send(res, 400);
    return;
  }
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
    send(res, 403);
    return;
  }
  const target = fs.existsSync(file) && fs.statSync(file).isDirectory() ? path.join(file, "index.html") : file;
  fs.readFile(target, (err, body) => {
    if (err) {
      send(res, 404);
      return;
    }
    send(res, 200, { "content-type": TYPES[path.extname(target)] || "application/octet-stream", "cache-control": "no-cache" }, body);
  });
}

module.exports = { handle, publicWsOrigin };

if (require.main === module) {
  if (process.env.FM_SCENE_PUBLIC_WS && !PUBLIC_WS) console.error("FM_SCENE_PUBLIC_WS is not a bare wss:// origin: ignored, the scene connects only on 127.0.0.1 or localhost");
  http.createServer(handle).listen(PORT, HOST, () => console.log(`scene on http://${HOST}:${PORT}`));
}
