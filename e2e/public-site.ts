// The public site (site/server.mjs, #330/#331) for the stack's E2E: the real createSite behind a local listener on
// 127.0.0.1. In production it is HTTPS with a self-signed certificate (the controller only pushes over https there),
// which the controller trusts through NODE_EXTRA_CA_CERTS; in development (#463, as `npm run dev:site` serves it) it
// is plain http. The test reads what the site shows from the same process, or opens `base` in a browser.
import { execFileSync } from "node:child_process";
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export type PublicSite = Awaited<ReturnType<typeof startPublicSite>>;

export async function startPublicSite(mode: "production" | "development" = "production") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diluxone-e2e-site-"));
  const token = "e2e-public-feed-token-0123456789abcdef";
  // The site is plain ESM (site/package.json): loaded at run time, not through the spec's transform.
  const serverUrl = pathToFileURL(path.join(__dirname, "..", "site", "server.mjs")).href;
  const { createSite } = await import(serverUrl);
  const site = createSite({ token, log: () => {} });
  let server: http.Server | https.Server = site;
  let env: Record<string, string>;
  if (mode === "production") {
    const key = path.join(dir, "key.pem");
    const cert = path.join(dir, "cert.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
    server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => site.emit("request", req, res));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    env = { FM_SITE_INGEST_URL: `https://127.0.0.1:${(server.address() as AddressInfo).port}/ingest`, FM_PUBLIC_FEED_TOKEN: token, NODE_EXTRA_CA_CERTS: cert };
  } else {
    // The site's own server, with its /live upgrade, as the page opens it.
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    env = { FM_SITE_INGEST_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/ingest`, FM_PUBLIC_FEED_TOKEN: token };
  }
  const port = (server.address() as AddressInfo).port;
  return {
    token,
    env,
    base: `${mode === "production" ? "https" : "http"}://127.0.0.1:${port}/`,
    shown: () => site.shown(),
    async close() {
      if (server !== site) {
        await new Promise((resolve) => server.close(resolve));
        site.close(() => {});
      } else await new Promise((resolve) => site.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
