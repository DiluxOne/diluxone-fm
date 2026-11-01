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

// Sent on every answer: the scene runs from its own origin only. Tone.js
// loads its AudioWorklet from a blob: URL, and the control center reaches
// the scene's WebSocket on 127.0.0.1 or localhost.
const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'none'",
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

module.exports = { handle };

if (require.main === module) {
  http.createServer(handle).listen(PORT, HOST, () => console.log(`scene on http://${HOST}:${PORT}`));
}
