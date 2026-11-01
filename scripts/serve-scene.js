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

const server = http.createServer((req, res) => {
  const file = fileFor(req.url);
  if (file === null) {
    res.writeHead(400).end();
    return;
  }
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
    res.writeHead(403).end();
    return;
  }
  const target = fs.existsSync(file) && fs.statSync(file).isDirectory() ? path.join(file, "index.html") : file;
  fs.readFile(target, (err, body) => {
    if (err) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(target)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  });
});

server.listen(PORT, HOST, () => console.log(`scene on http://${HOST}:${PORT}`));
