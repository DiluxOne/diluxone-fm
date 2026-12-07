// The public site (site/server.mjs, #330/#331) for the production E2E: the real createSite behind a local HTTPS
// listener with a self-signed certificate for 127.0.0.1 (the controller only pushes over https in production). The
// controller trusts it through NODE_EXTRA_CA_CERTS; the test reads what the site shows from the same process.
import { execFileSync } from "node:child_process";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export type PublicSite = Awaited<ReturnType<typeof startPublicSite>>;

export async function startPublicSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diluxone-e2e-site-"));
  const key = path.join(dir, "key.pem");
  const cert = path.join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const token = "e2e-public-feed-token-0123456789abcdef";
  // The site is plain ESM (site/package.json): loaded at run time, not through the spec's transform.
  const serverUrl = pathToFileURL(path.join(__dirname, "..", "site", "server.mjs")).href;
  const { createSite } = await import(serverUrl);
  const site = createSite({ token, log: () => {} });
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => site.emit("request", req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    token,
    env: { FM_SITE_INGEST_URL: `https://127.0.0.1:${port}/ingest`, FM_PUBLIC_FEED_TOKEN: token, NODE_EXTRA_CA_CERTS: cert },
    shown: () => site.shown(),
    async close() {
      await new Promise((resolve) => server.close(resolve));
      site.close(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
