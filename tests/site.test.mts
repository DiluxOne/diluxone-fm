// site/: the public site's server (issue #330), run on an ephemeral port of 127.0.0.1 through its factory, without
// the network: the placeholder page, the health route and the radio's ingest.
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";

type SiteOpts = { token?: string; now?: () => number; limits?: Record<string, number>; log?: (line: string) => void };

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

test("GET / serves the Spanish placeholder page with the AI disclosure and strict security headers (C2)", async (t) => {
  const { base } = await site(t);
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") || "", /^text\/html; charset=utf-8/);
  const html = await r.text();
  assert.match(html, /<html lang="es">/);
  assert.match(html, /El sitio de DiluxOne FM está en camino/);
  assert.match(html, /radio con IA/, "the AI disclosure");
  assert.doesNotMatch(html, /<script/i, "a static page, no script");
  const csp = r.headers.get("content-security-policy") || "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(r.headers.get("strict-transport-security") || "", /max-age=\d{8,}/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(r.headers.get("x-powered-by"), null);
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

// One push to the ingest: { status, headers, body }.
async function push(base: string, opts: { token?: string | null; type?: string; body?: string; ip?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": opts.type ?? "application/json" };
  const token = opts.token === undefined ? TOKEN : opts.token;
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (opts.ip) headers["X-Forwarded-For"] = opts.ip;
  const r = await fetch(`${base}/ingest`, { method: "POST", headers, body: opts.body ?? JSON.stringify({ kind: "snapshot", votes: { cumbia: 3 } }) });
  return { status: r.status, headers: r.headers, body: await r.text() };
}

test("a push with the right token, JSON and within limits is accepted (202) and kept as the latest snapshot (C3)", async (t) => {
  const { base, server } = await site(t);
  const r = await push(base);
  assert.equal(r.status, 202, r.body);
  assert.deepEqual((server as any).snapshot().data, { kind: "snapshot", votes: { cumbia: 3 } });
  const charset = await push(base, { type: "application/json; charset=utf-8", body: '{"n":2}' });
  assert.equal(charset.status, 202);
  assert.deepEqual((server as any).snapshot().data, { n: 2 });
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
  const json = (n: number) => JSON.stringify({ pad: "x".repeat(n - 10) });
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
  assert.notEqual((server as any).snapshot().data.pad[0], "y", "the oversized body is never kept");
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
  for (let i = 1; i <= 60; i++) assert.equal((await push(base)).status, 202, `push ${i}`);
  const r = await push(base);
  assert.equal(r.status, 429);
  const retry = Number(r.headers.get("retry-after"));
  assert.ok(retry >= 1 && retry <= 60, String(retry));
  now += 60_000;
  assert.equal((await push(base)).status, 202);
});

test("ten failed auths a minute from one address get 429, even with the right token; other addresses go on (C3)", async (t) => {
  let now = 5_000_000;
  const { base } = await site(t, { now: () => now, trustProxy: true } as SiteOpts);
  for (let i = 0; i < 10; i++) assert.equal((await push(base, { token: "wrong", ip: "198.51.100.7" })).status, 401);
  const blocked = await push(base, { ip: "198.51.100.7" });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  assert.equal((await push(base, { ip: "203.0.113.9" })).status, 202, "another address");
  now += 60_000;
  assert.equal((await push(base, { ip: "198.51.100.7" })).status, 202, "the next minute");
});

test("without trustProxy the address is the socket's, never X-Forwarded-For (C3)", async (t) => {
  const { base } = await site(t);
  for (let i = 0; i < 10; i++) assert.equal((await push(base, { token: "wrong", ip: `198.51.100.${i}` })).status, 401);
  assert.equal((await push(base, { ip: "203.0.113.9" })).status, 429, "all from 127.0.0.1");
});

test("the ingest logs only counts and reasons, never the token or the payload; GET /ingest is 405 (C3)", async (t) => {
  const lines: string[] = [];
  const { base } = await site(t, { log: (l: string) => lines.push(l) });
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
