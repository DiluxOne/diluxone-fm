// Dilo Radio's public site (radio.pablodiloreto.com, issues #330 and #331): the live page, a health route and the
// radio's ingest, on node:http with no dependency. It only receives: it never opens a connection to the radio and
// has no route to the control center.
//   GET  /         the page (site/public/index.html) with the YouTube live (FM_SITE_YOUTUBE_CHANNEL) and the tabs,
//                  under strict security headers; /site.js, /theme.js, /tabs.js, /stats.js and /site.css are its scripts and style, /fonts/<file>
//                  its self-hosted fonts and their OFL licenses (#445), from a fixed allow-list
//   GET  /healthz  200 {"ok":true}, what App Service and the deploy's health step ask
//   POST /ingest   the radio's pushes, authenticated with FM_PUBLIC_FEED_TOKEN and signed, rate- and size-limited,
//                  each message checked against public-feed.schema.json (ingest.mjs, #331)
//   GET  /live     the read-only WebSocket to browsers: the last state first, then each message (live.mjs)
//   GET  /api/state  the last state as JSON, what a page reload shows
// Everything else is 404. createSite() is a factory so the tests run it on an ephemeral port; `npm start` runs it on
// $PORT (App Service sets it) with FM_PUBLIC_FEED_TOKEN from the app settings, and keeps the last state in
// FM_SITE_DATA_DIR (/home/data/diluxone-site on App Service, whose /home survives restarts).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createIngest } from "./ingest.mjs";
import { createLive } from "./live.mjs";
import { createState } from "./state.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(HERE, "public", file), "utf8");
const TEMPLATE = read("index.html");
const SCRIPT = read("site.js");
const THEME = read("theme.js"); // the light/dark switch (#477), run before the first paint
const TABS = read("tabs.js"); // the sections in five tabs (#417, #477)
const STATS = read("stats.js"); // the last 7 days' charts and the derived numbers (#491), pure
const GROUP_LOG = read("group-log.js"); // the beach log's grouping (#332), a copy of scene/group-log.js
const STYLE = read("site.css");
const YOUTUBE = "https://www.youtube-nocookie.com";
// The blog's fonts (#445), from a fixed allow-list read once at startup: no folder is served and no path from the
// request reaches the filesystem. Their sources and checksums are public/fonts/README.md.
const FONT_FILES = ["inter-latin-400-normal.woff2", "space-grotesk-latin-400-normal.woff2", "space-grotesk-latin-700-normal.woff2"];
const FONT_LICENSES = ["OFL-Inter.txt", "OFL-SpaceGrotesk.txt"];
const FONTS = Object.fromEntries(FONT_FILES.map((file) => [file, fs.readFileSync(path.join(HERE, "public", "fonts", file))]));
const LICENSES = Object.fromEntries(FONT_LICENSES.map((file) => [file, read(path.join("fonts", file))]));

// The live embed for a channel id (UC + 22 characters, checked: nothing else reaches the page), or a plain note; and
// the call to action (#477), "Escribí en el chat", to the same channel's live on YouTube, or to a search for Dilo Radio.
export function page(channel = "") {
  const valid = /^UC[A-Za-z0-9_-]{22}$/.test(channel);
  const embed = valid
    ? `<iframe src="${YOUTUBE}/embed/live_stream?channel=${channel}" title="Dilo Radio en vivo" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
    : `<p class="no-video">La transmisión está en YouTube: buscá Dilo Radio.</p>`;
  const chat = valid ? `https://www.youtube.com/channel/${channel}/live` : "https://www.youtube.com/results?search_query=Dilo+Radio";
  const cta = `<a class="button primary cta-chat" href="${chat}" rel="noopener">Escribí en el chat</a>`;
  return TEMPLATE.replace("<!--youtube-->", embed).replace("<!--chat-->", cta);
}

// An inline <style>, if a page has one, is allowed by its hash: the CSP stays default-src 'self' with no 'unsafe-inline'.
function styleHashes(html) {
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
}

export function securityHeaders(html = "") {
  const styles = styleHashes(html);
  const framed = html.includes(`<iframe src="${YOUTUBE}/`);
  return {
    "Content-Security-Policy": ["default-src 'self'", "script-src 'self'", `style-src 'self'${styles.length ? " " + styles.join(" ") : ""}`, "connect-src 'self'", "img-src 'self'", framed ? `frame-src ${YOUTUBE}` : "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; "),
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

const BASE_HEADERS = securityHeaders();

function send(req, res, status, body, type, extra = {}) {
  const buf = Buffer.from(body);
  res.writeHead(status, { ...BASE_HEADERS, "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store", ...extra });
  res.end(req.method === "HEAD" ? undefined : buf);
}

export function sendJson(req, res, status, value, extra = {}) {
  send(req, res, status, JSON.stringify(value), "application/json; charset=utf-8", extra);
}

const ROUTES = {
  "/site.js": { GET: (req, res) => send(req, res, 200, SCRIPT, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" }) },
  "/theme.js": { GET: (req, res) => send(req, res, 200, THEME, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" }) },
  "/tabs.js": { GET: (req, res) => send(req, res, 200, TABS, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" }) },
  "/stats.js": { GET: (req, res) => send(req, res, 200, STATS, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" }) },
  "/group-log.js": { GET: (req, res) => send(req, res, 200, GROUP_LOG, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" }) },
  "/site.css": { GET: (req, res) => send(req, res, 200, STYLE, "text/css; charset=utf-8", { "Cache-Control": "no-cache" }) },
  ...Object.fromEntries(FONT_FILES.map((file) => [`/fonts/${file}`, { GET: (req, res) => send(req, res, 200, FONTS[file], "font/woff2", { "Cache-Control": "no-cache" }) }])),
  ...Object.fromEntries(FONT_LICENSES.map((file) => [`/fonts/${file}`, { GET: (req, res) => send(req, res, 200, LICENSES[file], "text/plain; charset=utf-8", { "Cache-Control": "no-cache" }) }])),
  "/healthz": { GET: (req, res) => sendJson(req, res, 200, { ok: true }) },
};

// opts: token (FM_PUBLIC_FEED_TOKEN), now, limits (ingest.mjs DEFAULT_LIMITS), trustProxy (the client's address from
// App Service's X-Forwarded-For), log, dataDir (where the last state is kept; none keeps it in memory only), origins
// (more pages allowed to open /live besides the site's own host), maxClients, livePerAddress and livePerMinute (the
// /live caps per client address, live.mjs), youtubeChannel (FM_SITE_YOUTUBE_CHANNEL,
// the channel whose live the page embeds). The server gets snapshot(): the latest
// accepted push, or null, and shown(): what the pages show.
export function createSite(opts = {}) {
  const now = opts.now || Date.now;
  const state = createState({ now, file: opts.dataDir ? path.join(opts.dataDir, "state.json") : "" });
  state.load();
  const live = createLive({ snapshot: () => ({ v: 1, type: "snapshot", data: state.shown() }), origins: opts.origins || [], maxClients: opts.maxClients, maxPerAddress: opts.livePerAddress, perAddressPerMinute: opts.livePerMinute, trustProxy: Boolean(opts.trustProxy), now, log: opts.log || ((line) => console.log(line)) });
  let saveTimer = null;
  const onMessage = (m) => {
    if (!state.apply(m)) return;
    live.broadcast({ v: 1, type: m.type, at: m.at, data: m.data });
    // Written at most every 2 s: the file is only the restart's memory.
    if (!saveTimer) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        state.save();
      }, 2_000);
      saveTimer.unref();
    }
  };
  const ingest = createIngest({ ...opts, send: sendJson, lastSeq: state.lastSeq, onMessage });
  const html = page(opts.youtubeChannel || "");
  const htmlHeaders = securityHeaders(html);
  const routes = { ...ROUTES, "/": { GET: (req, res) => send(req, res, 200, html, "text/html; charset=utf-8", htmlHeaders) }, "/ingest": { POST: ingest.handle }, "/api/state": { GET: (req, res) => sendJson(req, res, 200, state.shown()) } };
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
  server.on("upgrade", (req, socket) => {
    if ((req.url || "").split("?")[0] !== "/live") return socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    live.upgrade(req, socket);
  });
  // Closing drops the browsers first (their upgraded sockets would keep the server open), writes the state and ends
  // every connection left: node's close waits without end for one that never sent a request, as a browser's preconnect.
  const closeServer = server.close.bind(server);
  server.close = (cb) => {
    live.close();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    state.save();
    closeServer(cb);
    server.closeAllConnections();
    return server;
  };
  server.snapshot = ingest.snapshot;
  server.shown = state.shown;
  server.liveClients = live.clients;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  // WEBSITE_SITE_NAME is set on App Service, whose front end appends the client's address to X-Forwarded-For.
  const dataDir = process.env.FM_SITE_DATA_DIR || (process.env.WEBSITE_SITE_NAME ? "/home/data/diluxone-site" : "");
  createSite({ token: process.env.FM_PUBLIC_FEED_TOKEN || "", youtubeChannel: process.env.FM_SITE_YOUTUBE_CHANNEL || "", trustProxy: Boolean(process.env.WEBSITE_SITE_NAME), dataDir }).listen(port, () => console.log(`site: listening on ${port}`));
}
