// site/: the public site's server (issue #330), run on an ephemeral port of 127.0.0.1 through its factory, without
// the network: the placeholder page, the health route and the radio's ingest.
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";

type SiteOpts = { token?: string; now?: () => number; limits?: Record<string, number>; log?: (line: string) => void; youtubeChannel?: string };

async function site(t: test.TestContext, opts: SiteOpts = {}) {
  // The server's absence fails on an assertion, not on the import.
  const path = fileURLToPath(new URL("../site/server.mjs", import.meta.url));
  assert.ok(existsSync(path), "the site's server site/server.mjs exists");
  const { createSite } = await import("../site/server.mjs");
  const server = createSite({ token: TOKEN, log: () => {}, ...opts });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, server };
}

test("GET / serves the Spanish live page with the AI disclosure, its own script and strict security headers (C2)", async (t) => {
  const { base } = await site(t);
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") || "", /^text\/html; charset=utf-8/);
  const html = await r.text();
  assert.match(html, /<html lang="es">/);
  assert.match(html, /Una radio con IA: escribís en el chat de YouTube y la música cambia/);
  assert.match(html, /radio con IA/, "the AI disclosure");
  assert.match(html, /<script src="\/site.js" defer><\/script>/, "its own script only");
  assert.match(html, /<script src="\/tabs.js" defer><\/script>/, "the five tabs (#477)");
  assert.match(html, /<script src="\/stats.js" defer><\/script>\s*<script src="\/site.js" defer>/, "the statistics before the page's script (#491)");
  assert.doesNotMatch(html, /<script>/i, "no inline script");
  assert.doesNotMatch(html, /<iframe/, "no channel configured: no embed");
  const csp = r.headers.get("content-security-policy") || "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(r.headers.get("strict-transport-security") || "", /max-age=\d{8,}/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(r.headers.get("x-powered-by"), null);
  for (const [file, type] of [["/site.js", /^text\/javascript/], ["/theme.js", /^text\/javascript/], ["/tabs.js", /^text\/javascript/], ["/stats.js", /^text\/javascript/], ["/site.css", /^text\/css/]]) {
    const f = await fetch(`${base}${file}`);
    assert.equal(f.status, 200, file);
    assert.match(f.headers.get("content-type") || "", type);
    assert.equal(f.headers.get("content-security-policy"), csp, `${file} carries the same CSP`);
    assert.ok((await f.text()).length > 100);
  }
});

test("with FM_SITE_YOUTUBE_CHANNEL the page embeds that live from youtube-nocookie, and the CSP frames only it (C2)", async (t) => {
  const channel = "UC" + "a".repeat(22);
  const { base } = await site(t, { youtubeChannel: channel } as SiteOpts);
  const r = await fetch(`${base}/`);
  const html = await r.text();
  assert.ok(html.includes(`<iframe src="https://www.youtube-nocookie.com/embed/live_stream?channel=${channel}"`));
  assert.match(r.headers.get("content-security-policy") || "", /frame-src https:\/\/www\.youtube-nocookie\.com(;|$)/);
  // Anything that is not a channel id never reaches the page.
  const { base: other } = await site(t, { youtubeChannel: '"><script>alert(1)</script>' } as SiteOpts);
  const bad = await (await fetch(`${other}/`)).text();
  assert.doesNotMatch(bad, /<iframe|alert/);
});

// #421, #578: the radio is Dilo Radio on its public site too: the title, the header's brand with its tag line (#445), the meta
// description and the footer, with or without the embed, and no text with the old name.
test("the page says Dilo Radio in its title, tag, meta and footer, and never DiloFM or DiluxOne (C2, #421, #578)", async (t) => {
  for (const opts of [{}, { youtubeChannel: "UC" + "b".repeat(22) }] as SiteOpts[]) {
    const { base } = await site(t, opts);
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<title>Dilo Radio · Música y Contenido con IA<\/title>/);
    assert.match(html, /<meta name="description" content="Dilo Radio, música y contenido con IA desde Mar de Ajó/);
    assert.match(html, /<header class="site-header">[\s\S]*<span class="brand-name"><span class="flourish">Dilo<\/span> Radio<\/span> <span class="tag">Música y Contenido con IA<\/span>[\s\S]*<\/header>/);
    assert.match(html, /<footer class="site-footer">\s*<div>\s*<p>Dilo Radio · Música y Contenido con IA desde Mar de Ajó\./);
    assert.doesNotMatch(html, /diluxone|dilofm/i);
  }
});

test("GET /healthz answers 200 with {ok:true}, HEAD / answers without a body (C2)", async (t) => {
  const { base } = await site(t);
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const head = await fetch(`${base}/`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("everything else is 404, with the same headers, and a known path with another method is 405 (C2)", async (t) => {
  const { base } = await site(t);
  for (const p of ["/admin", "/api/control", "/index.html/../server.mjs", "/public/index.html", "/../package.json"]) {
    const r = await fetch(`${base}${p}`);
    assert.equal(r.status, 404, p);
    assert.match(r.headers.get("content-security-policy") || "", /default-src 'self'/);
    await r.arrayBuffer();
  }
  const r = await fetch(`${base}/`, { method: "DELETE" });
  assert.equal(r.status, 405);
  assert.match(r.headers.get("allow") || "", /GET/);
  await r.arrayBuffer();
});

// A feed body (controller/public-feed.ts, #331) with one message and a seq that always grows.
let seq = 1_000;
const feedBody = (data: Record<string, unknown> = { status: "on", reason: null }, at = Date.now()) => JSON.stringify({ v: 1, messages: [{ v: 1, type: "brain", at, seq: ++seq, data }] });

// One push to the ingest, signed like the radio signs it (the token as the HMAC key over timestamp "." body):
// { status, headers, body }.
async function push(base: string, opts: { token?: string | null; type?: string; body?: string; ip?: string; now?: number } = {}) {
  const headers: Record<string, string> = { "Content-Type": opts.type ?? "application/json" };
  const token = opts.token === undefined ? TOKEN : opts.token;
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (opts.ip) headers["X-Forwarded-For"] = opts.ip;
  const body = opts.body ?? feedBody(undefined, opts.now);
  const ts = String(opts.now ?? Date.now());
  headers["X-FM-Timestamp"] = ts;
  headers["X-FM-Signature"] = "sha256=" + createHmac("sha256", TOKEN).update(`${ts}.${body}`).digest("hex");
  const r = await fetch(`${base}/ingest`, { method: "POST", headers, body });
  return { status: r.status, headers: r.headers, body: await r.text() };
}

test("a signed push with the right token, a feed body and within limits is accepted (202) and shown (C3)", async (t) => {
  const { base, server } = await site(t);
  const r = await push(base);
  assert.equal(r.status, 202, r.body);
  assert.deepEqual((server as any).shown().brain, { status: "on", reason: null });
  assert.equal((server as any).snapshot().messages, 1);
  const charset = await push(base, { type: "application/json; charset=utf-8", body: feedBody({ status: "off", reason: "budget" }) });
  assert.equal(charset.status, 202);
  assert.deepEqual((server as any).shown().brain, { status: "off", reason: "budget" });
});

test("a push without the token, or with a wrong one, is refused with 401 and not kept (C3)", async (t) => {
  const { base, server } = await site(t);
  for (const token of [null, "", "nope", TOKEN.slice(0, -1), TOKEN + "x", TOKEN.toUpperCase()]) {
    const r = await push(base, { token });
    assert.equal(r.status, 401, String(token));
    assert.ok(!r.body.includes(TOKEN));
  }
  const basic = await fetch(`${base}/ingest`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Basic ${TOKEN}` }, body: "{}" });
  assert.equal(basic.status, 401);
  assert.equal((server as any).snapshot(), null);
});

test("a site with no token configured, or one under 32 characters, refuses every push with 503 (C3)", async (t) => {
  for (const token of ["", undefined, "short-token-0123456789"]) {
    const { base } = await site(t, { token });
    assert.equal((await push(base)).status, 503, String(token));
    assert.equal((await push(base, { token: token ?? "" })).status, 503);
  }
});

test("a push that is not application/json is refused with 415 (C3)", async (t) => {
  const { base } = await site(t);
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""]) {
    assert.equal((await push(base, { type })).status, 415, type);
  }
});

test("a body over 64 KiB is refused with 413, by its length or while it streams, and 64 KiB is accepted (C3)", async (t) => {
  const { base, server } = await site(t);
  // A feed body padded with JSON whitespace to exactly n bytes.
  const json = (n: number) => {
    const body = feedBody();
    return body + " ".repeat(n - body.length);
  };
  assert.equal(json(64 * 1024).length, 64 * 1024);
  assert.equal((await push(base, { body: json(64 * 1024) })).status, 202);
  assert.equal((await push(base, { body: json(64 * 1024 + 1) })).status, 413);
  // Chunked, with no Content-Length: counted as it arrives and cut past the limit.
  const { port } = (server.address() as AddressInfo);
  const http = await import("node:http");
  const status = await new Promise<number | string>((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/ingest", method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, "Transfer-Encoding": "chunked" } }, (res) => {
      res.resume();
      resolve(res.statusCode as number);
    });
    req.on("error", (e: NodeJS.ErrnoException) => resolve(e.code as string));
    req.write('{"pad":"');
    for (let i = 0; i < 20; i++) req.write("y".repeat(8 * 1024));
    req.end('"}');
  });
  assert.ok(status === 413 || status === "ECONNRESET" || status === "EPIPE", String(status));
  assert.equal((server as any).snapshot().messages, 1, "the oversized body is never kept");
});

test("a body that is not a JSON object is refused with 400 (C3)", async (t) => {
  const { base } = await site(t);
  for (const body of ["{", "not json", "", "null", "42", '"text"']) {
    assert.equal((await push(base, { body })).status, 400, body);
  }
});

test("the 61st push in a minute is refused with 429 and Retry-After, and the next minute accepts again (C3)", async (t) => {
  let now = 1_000_000;
  const { base } = await site(t, { now: () => now });
  for (let i = 1; i <= 60; i++) assert.equal((await push(base, { now })).status, 202, `push ${i}`);
  const r = await push(base, { now });
  assert.equal(r.status, 429);
  const retry = Number(r.headers.get("retry-after"));
  assert.ok(retry >= 1 && retry <= 60, String(retry));
  now += 60_000;
  assert.equal((await push(base, { now })).status, 202);
});

test("ten failed auths a minute from one address get 429, even with the right token; other addresses go on (C3)", async (t) => {
  let now = 5_000_000;
  const { base } = await site(t, { now: () => now, trustProxy: true } as SiteOpts);
  for (let i = 0; i < 10; i++) assert.equal((await push(base, { token: "wrong", ip: "198.51.100.7", now })).status, 401);
  const blocked = await push(base, { ip: "198.51.100.7", now });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  assert.equal((await push(base, { ip: "203.0.113.9", now })).status, 202, "another address");
  now += 60_000;
  assert.equal((await push(base, { ip: "198.51.100.7", now })).status, 202, "the next minute");
});

test("without trustProxy the address is the socket's, never X-Forwarded-For (C3)", async (t) => {
  const { base } = await site(t);
  for (let i = 0; i < 10; i++) assert.equal((await push(base, { token: "wrong", ip: `198.51.100.${i}` })).status, 401);
  assert.equal((await push(base, { ip: "203.0.113.9" })).status, 429, "all from 127.0.0.1");
});

test("the ingest logs only counts and reasons, never the token or the payload; GET /ingest is 405 (C3)", async (t) => {
  const lines: string[] = [];
  const { base } = await site(t, { log: (l: string) => lines.push(l) });
  await push(base);
  await push(base, { body: '{"secret":"payload-marker"}' });
  await push(base, { token: "wrong-token-marker" });
  const log = lines.join("\n");
  assert.match(log, /accepted/);
  assert.match(log, /unauthorized/);
  for (const leak of [TOKEN, "payload-marker", "wrong-token-marker"]) assert.ok(!log.includes(leak), leak);
  const r = await fetch(`${base}/ingest`);
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "POST");
});

// #445: the blog's fonts are self-hosted. The CSS and the page load nothing from another origin (only the YouTube
// iframe and the link to the blog leave it), each font answers from a fixed allow-list with the bytes fonts/README.md
// pins, and the CSP is the same string as before.
const PUBLIC = fileURLToPath(new URL("../site/public/", import.meta.url));
const FONTS = ["inter-latin-400-normal.woff2", "space-grotesk-latin-400-normal.woff2", "space-grotesk-latin-700-normal.woff2"];
const LICENSES = ["OFL-Inter.txt", "OFL-SpaceGrotesk.txt"];
const CSP_BEFORE = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

test("every url() in site.css and every href/src in the page is a same-origin path, but the iframe and the blog (C2)", async (t) => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(`${PUBLIC}site.css`, "utf8");
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 3, "the fonts' urls");
  for (const u of urls) assert.match(u, /^\/(?!\/)/, `site.css url(${u})`);
  assert.doesNotMatch(css, /@import/);
  const { base } = await site(t, { youtubeChannel: "UC" + "c".repeat(22) });
  const html = await (await fetch(`${base}/`)).text();
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    if (ref.startsWith("https://www.youtube-nocookie.com/embed/") || ref === "https://pablodiloreto.com" || ref === "https://www.youtube.com/channel/UC" + "c".repeat(22) + "/live") continue;
    // The live numbers' "Ver más" links (#491) go to a section of this same page.
    if (/^#(?:vote|block|spend|blocked)$/.test(ref)) continue;
    assert.match(ref, /^\/(?!\/)/, `the page's ${ref}`);
  }
});

test("each allow-listed font answers 200 font/woff2 with its pinned bytes and the page's CSP, each license text/plain (C2)", async (t) => {
  const { readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const readme = readFileSync(`${PUBLIC}fonts/README.md`, "utf8");
  const { base } = await site(t);
  const csp = (await fetch(`${base}/`)).headers.get("content-security-policy");
  assert.equal(csp, CSP_BEFORE, "the CSP is unchanged");
  for (const file of FONTS) {
    const r = await fetch(`${base}/fonts/${file}`);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get("content-type"), "font/woff2");
    assert.equal(r.headers.get("content-security-policy"), csp);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.equal(bytes.subarray(0, 4).toString("latin1"), "wOF2", `${file} is a woff2`);
    const sum = createHash("sha256").update(bytes).digest("hex");
    assert.ok(readme.includes(`\`${file}\``) && readme.includes(sum), `${file}'s sha256 ${sum} is pinned in fonts/README.md`);
    const head = await fetch(`${base}/fonts/${file}`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
  }
  for (const file of LICENSES) {
    const r = await fetch(`${base}/fonts/${file}`);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(r.headers.get("content-security-policy"), csp);
    assert.match(await r.text(), /SIL Open Font License, Version 1\.1/);
  }
});

test("any other /fonts/ path is 404: no folder is served (C2)", async (t) => {
  const { base } = await site(t);
  for (const p of ["/fonts/", "/fonts", "/fonts/README.md", "/fonts/inter-latin-700-normal.woff2", "/fonts/../server.mjs", "/fonts/%2e%2e/server.mjs", "/fonts/inter-latin-400-normal.woff2/", "/public/fonts/inter-latin-400-normal.woff2"]) {
    const r = await fetch(`${base}${p}`);
    assert.equal(r.status, 404, p);
    await r.arrayBuffer();
  }
  const r = await fetch(`${base}/fonts/${FONTS[0]}`, { method: "POST" });
  assert.equal(r.status, 405);
  await r.arrayBuffer();
});

// #445, #477: the page keeps its content: the live, the sections in five tabs, the AI disclosure, the weather's CC
// BY credit, and the header links to the blog.
test("the page keeps the live, every section in its tab, the AI disclosure and the credits, and the header links to the blog (C5)", async (t) => {
  const channel = "UC" + "d".repeat(22);
  const { base } = await site(t, { youtubeChannel: channel });
  const html = await (await fetch(`${base}/`)).text();
  assert.ok(html.includes(`<iframe src="https://www.youtube-nocookie.com/embed/live_stream?channel=${channel}"`), "the YouTube live");
  const panels = [...html.matchAll(/<section id="([a-z]+)" class="panel" role="tabpanel" aria-labelledby="tab-\1"/g)].map((m) => m[1]);
  assert.deepEqual(panels, ["how", "beach", "music", "ai", "today"], "the five panels, in order");
  const parts = [...html.matchAll(/<div id="([a-z]+)" class="part">\s*<h2 id="\1-title"(?: tabindex="-1")?>/g)].map((m) => m[1]);
  assert.deepEqual(parts, ["vote", "block", "passes", "spend", "blocked", "daily", "history"], "the sections inside them, in order");
  for (const id of ["live-status", "weather-body", "beach-body", "vote-body", "passes-body", "block-body", "spend-body", "blocked-body", "daily-body", "history-body"]) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /radio con IA/);
  assert.match(html, /inteligencia artificial en tiempo real/);
  const header = /<header\b[\s\S]*?<\/header>/.exec(html)?.[0] || "";
  assert.match(header, /<a\b[^>]*\bhref="https:\/\/pablodiloreto\.com"/, "the header links to the blog");
  assert.match(header, /Música y Contenido con IA/, "the AI disclosure in the header");
  const footer = /<footer\b[\s\S]*?<\/footer>/.exec(html)?.[0] || "";
  assert.ok(footer.includes("Clima: Open-Meteo.com (CC BY 4.0)"), "the weather's CC BY credit in the footer");
  assert.match(footer, /inteligencia artificial en tiempo real/);
});
