// The public feed in development (#444): `npm run dev` pushes to a local site (`npm run dev:site`,
// scripts/dev-site.mjs) the same feed production pushes to radio.pablodiloreto.com. The URL is always explicit
// (FM_SITE_INGEST_URL); the token is FM_PUBLIC_FEED_TOKEN or, when that is unset, the dev site's own token file
// (data/dev/site/feed-token). Without the URL there is no feed, token file or not, so `npm run dev` starts as before.
// publicFeedConfig checks both in development mode: http: is allowed, a bad URL or a short token throws.
import { existsSync, readFileSync } from "node:fs";
import { publicFeedConfig } from "./public-feed.ts";

export function devFeedConfig(env: Record<string, string | undefined>, tokenFile: string): { url: string; token: string } | null {
  if (!(env.FM_SITE_INGEST_URL || "").trim()) return null;
  let token = (env.FM_PUBLIC_FEED_TOKEN || "").trim();
  if (!token && existsSync(tokenFile)) token = readFileSync(tokenFile, "utf8").trim();
  return publicFeedConfig({ FM_SITE_INGEST_URL: env.FM_SITE_INGEST_URL, FM_PUBLIC_FEED_TOKEN: token }, "development");
}
