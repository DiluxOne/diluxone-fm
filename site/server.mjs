// DiluxOne FM's public site (radio.pablodiloreto.com, issue #330): a placeholder page, a health route and the
// radio's ingest, on node:http with no dependency. It only receives: it never opens a connection to the radio and
// has no route to the control center.
//   GET  /         the placeholder page (site/public/index.html), with strict security headers
//   GET  /healthz  200 {"ok":true}, what App Service and the deploy's health step ask
//   POST /ingest   the radio's pushes, authenticated with FM_PUBLIC_FEED_TOKEN, rate- and size-limited (ingest.mjs)
// Everything else is 404. createSite() is a factory so the tests run it on an ephemeral port; `npm start` runs it on
// $PORT (App Service sets it) with FM_PUBLIC_FEED_TOKEN from the app settings.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createIngest } from "./ingest.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE = fs.readFileSync(path.join(HERE, "public", "index.html"), "utf8");

// The page's one inline <style>, allowed by its hash: the CSP stays default-src 'self' with no 'unsafe-inline'.
function styleHashes(html) {
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
}

export function securityHeaders(html = "") {
  const styles = styleHashes(html);
  return {
    "Content-Security-Policy": ["default-src 'self'", styles.length ? `style-src ${styles.join(" ")}` : "", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].filter(Boolean).join("; "),
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

const PAGE_HEADERS = securityHeaders(PAGE);
const BASE_HEADERS = securityHeaders();

function send(req, res, status, body, type, extra = {}) {
  const buf = Buffer.from(body);
  res.writeHead(status, { ...(type === "text/html; charset=utf-8" ? PAGE_HEADERS : BASE_HEADERS), "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store", ...extra });
  res.end(req.method === "HEAD" ? undefined : buf);
}

export function sendJson(req, res, status, value, extra = {}) {
  send(req, res, status, JSON.stringify(value), "application/json; charset=utf-8", extra);
}

const ROUTES = {
  "/": { GET: (req, res) => send(req, res, 200, PAGE, "text/html; charset=utf-8") },
  "/healthz": { GET: (req, res) => sendJson(req, res, 200, { ok: true }) },
};

// opts: token (FM_PUBLIC_FEED_TOKEN), now, limits (ingest.mjs DEFAULT_LIMITS), trustProxy (the client's address from
// App Service's X-Forwarded-For), log. The server gets snapshot(): the latest accepted push, or null.
export function createSite(opts = {}) {
  const ingest = createIngest({ ...opts, send: sendJson });
  const routes = { ...ROUTES, "/ingest": { POST: ingest.handle } };
  const server = http.createServer((req, res) => {
    const pathname = (req.url || "/").split("?")[0];
    const route = Object.hasOwn(routes, pathname) ? routes[pathname] : null;
    if (!route) return sendJson(req, res, 404, { error: "not found" });
    const method = req.method === "HEAD" && route.GET ? "GET" : req.method;
    const handler = Object.hasOwn(route, method) ? route[method] : null;
    if (!handler) return sendJson(req, res, 405, { error: "method not allowed" }, { Allow: Object.keys(route).join(", ") });
    return handler(req, res);
  });
  // Slow clients are cut: App Service's front end is in front, but the site keeps its own limits.
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.snapshot = ingest.snapshot;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  // WEBSITE_SITE_NAME is set on App Service, whose front end appends the client's address to X-Forwarded-For.
  createSite({ token: process.env.FM_PUBLIC_FEED_TOKEN || "", trustProxy: Boolean(process.env.WEBSITE_SITE_NAME) }).listen(port, () => console.log(`site: listening on ${port}`));
}
