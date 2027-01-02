// npm run dev:site (#444): the public site (site/server.mjs) for development, on 127.0.0.1:8183 with its state in
// data/dev/site, so `FM_SITE_INGEST_URL=http://127.0.0.1:8183/ingest npm run dev` shows the feed working before it
// reaches production. Its token is generated once into data/dev/site/feed-token (mode 600, data/ is git-ignored),
// which `npm run dev` reads (controller/dev-feed.ts). It lives in scripts/, never deployed with site/; it logs only
// its start line, never the token, and the site's own log stays counts and reasons.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSite } from "../site/server.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_DIR = path.join(ROOT, "data", "dev", "site");
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 8183;
export const TOKEN_FILE = "feed-token";
const MIN_TOKEN = 32;

// The dev site's token: read from dir/feed-token, or written there once (32 random bytes, hex, mode 600, in a
// mode-700 dir). An existing file gets mode 600 back; one that holds no valid token is refused, never overwritten.
export function ensureDevToken(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, TOKEN_FILE);
  try {
    fs.writeFileSync(file, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  fs.chmodSync(file, 0o600);
  const token = fs.readFileSync(file, "utf8").trim();
  if (token.length < MIN_TOKEN || /\s/.test(token)) throw new Error(`${file} holds no valid token (32 characters or more); remove it to generate a new one`);
  return token;
}

// The site on host:port with the dev token and its state in dir. Resolves once it listens, with close().
export async function startDevSite({ dir = DEFAULT_DIR, host = DEFAULT_HOST, port = DEFAULT_PORT, origins = [], log = (line) => console.log(line) } = {}) {
  const token = ensureDevToken(dir);
  const server = createSite({ token, dataDir: dir, origins, trustProxy: false, log });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const shown = path.relative(ROOT, dir) || dir;
  log(`site (development) on http://${host}:${server.address().port} · data ${shown.startsWith("..") ? dir : shown}`);
  let closed = null;
  // The dev site cuts every connection a browser left open (a request half sent, a socket opened ahead and never
  // used): node's own close waits for them, so a page still loaded kept it from ending (#557). site/server.mjs's
  // close cuts them too since #683; this holds here whatever the server it starts does.
  const close = () =>
    (closed ??= new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }));
  return { server, token, port: server.address().port, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const site = await startDevSite();
  const shutdown = () => site.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
