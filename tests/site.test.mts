// site/: the public site's server (issue #330), run on an ephemeral port of 127.0.0.1 through its factory, without
// the network: the placeholder page, the health route and the radio's ingest.
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";

type SiteOpts = { token?: string; now?: () => number; limits?: Record<string, number>; log?: (line: string) => void };

async function site(t: test.TestContext, opts: SiteOpts = {}) {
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
