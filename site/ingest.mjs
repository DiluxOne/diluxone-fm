// POST /ingest: the one way the radio pushes data to the public site (issue #330). Each push is one HTTPS POST with
// `Authorization: Bearer <FM_PUBLIC_FEED_TOKEN>` and a JSON object; the site never connects to the radio.
//   503  the site has no token, or one under 32 characters: every push is refused rather than any accepted
//   429  this address failed auth 10 times this minute, or the minute's 60 pushes are spent (with Retry-After)
//   401  no token or a wrong one (compared in constant time over SHA-256 digests, so no length leaks)
//   415  not application/json
//   413  a body over 64 KiB, by its Content-Length or counted while it streams (the socket is cut; never buffered whole)
//   400  not a JSON object
//   202  accepted: kept in memory as the latest snapshot (what the site shows from it is another feature)
// The log gets only counts and reasons, never the token, the payload or an address.
import { createHash, timingSafeEqual } from "node:crypto";

export const MIN_TOKEN_LENGTH = 32;
export const DEFAULT_LIMITS = Object.freeze({ maxBytes: 64 * 1024, perMinute: 60, failedAuthPerMinute: 10, windowMs: 60_000, maxAddresses: 10_000 });

const digest = (s) => createHash("sha256").update(String(s)).digest();

// A fixed window: counts reset when the window rolls over.
function fixedWindow(now, windowMs) {
  let start = now();
  let total = 0;
  const byKey = new Map();
  const roll = () => {
    const t = now();
    if (t - start >= windowMs) {
      start = t - ((t - start) % windowMs);
      total = 0;
      byKey.clear();
    }
  };
  return {
    retryAfter: () => Math.max(1, Math.ceil((start + windowMs - now()) / 1000)),
    total: () => (roll(), total),
    add: () => (roll(), ++total),
    count: (key) => (roll(), byKey.get(key) || 0),
    addKey: (key, maxKeys) => {
      roll();
      // A flood of addresses shares one bucket past maxKeys, so the map stays bounded.
      const k = byKey.has(key) || byKey.size < maxKeys ? key : "(overflow)";
      byKey.set(k, (byKey.get(k) || 0) + 1);
    },
  };
}

// The client's address: the socket's, or behind App Service's front end (trustProxy) the last X-Forwarded-For entry,
// the one the front end appended (a client can only prepend its own).
function clientAddress(req, trustProxy) {
  const forwarded = trustProxy ? String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean) : [];
  const last = forwarded.at(-1);
  if (!last) return req.socket.remoteAddress || "unknown";
  // "1.2.3.4:5678" (App Service adds the port) → "1.2.3.4"; an IPv6 address is kept as it is.
  return /^\d+\.\d+\.\d+\.\d+:\d+$/.test(last) ? last.replace(/:\d+$/, "") : last;
}

export function createIngest({ token = "", now = Date.now, limits = {}, trustProxy = false, log = (line) => console.log(line), send }) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const configured = typeof token === "string" && token.length >= MIN_TOKEN_LENGTH;
  const expected = configured ? digest(token) : null;
  const window = fixedWindow(now, L.windowMs);
  const counts = {};
  let latest = null;

  const outcome = (req, res, status, reason, extra) => {
    counts[reason] = (counts[reason] || 0) + 1;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    log(`ingest: ${status} ${reason} (${counts[reason]} of ${total} pushes)`);
    send(req, res, status, status === 202 ? { ok: true } : { error: reason }, extra);
  };

  const authorized = (req) => {
    const m = /^Bearer (\S+)$/i.exec(String(req.headers.authorization || ""));
    return Boolean(m) && timingSafeEqual(digest(m[1]), expected);
  };

  function handle(req, res) {
    if (!configured) return outcome(req, res, 503, "not configured");
    const address = clientAddress(req, trustProxy);
    if (window.count(address) >= L.failedAuthPerMinute) return outcome(req, res, 429, "too many failed auths", { "Retry-After": String(window.retryAfter()) });
    if (!authorized(req)) {
      window.addKey(address, L.maxAddresses);
      return outcome(req, res, 401, "unauthorized");
    }
    if (window.total() >= L.perMinute) return outcome(req, res, 429, "too many pushes", { "Retry-After": String(window.retryAfter()) });
    window.add();
    const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return outcome(req, res, 415, "not json");
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > L.maxBytes) return tooLarge(req, res);

    const chunks = [];
    let size = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > L.maxBytes) {
        done = true;
        chunks.length = 0;
        return tooLarge(req, res);
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        data = undefined;
      }
      if (data === null || typeof data !== "object") return outcome(req, res, 400, "bad json");
      latest = { at: new Date(now()).toISOString(), data };
      return outcome(req, res, 202, "accepted");
    });
    req.on("error", () => {
      done = true;
    });
  }

  // 413, then the connection is closed: the rest of the body is never read.
  function tooLarge(req, res) {
    res.on("finish", () => req.destroy());
    return outcome(req, res, 413, "too large", { Connection: "close" });
  }

  return { handle, snapshot: () => latest, counts: () => ({ ...counts }) };
}
