// The control center's door. In production it sits behind Cloudflare Tunnel + Access, and every request must
// carry a valid Access JWT (controller/access.ts); the only exception is an emergency door for an SSH tunnel
// (FM_ALLOW_LOCAL_UNTIL, at most 4 hours ahead; straight from loopback, never through Cloudflare), always
// audited. On top of that, in both modes: security headers on every answer, a body size limit, a rate limit per
// person, and CSRF protection for state changes (same origin only, and JSON only); in development, only our own
// Host (127.0.0.1 or localhost on our port), against DNS rebinding. Every change is written to the admin audit
// with who made it.
import type http from "node:http";
import type { AccessVerifier } from "./access.ts";
import type { Mode } from "./mode.ts";
import type { Storage } from "./storage.ts";
import { argentinaDate } from "./usage.ts";

export type AdminIdentity = { actor: string; ip: string; local: boolean };
export type AdminGuard = {
  maxBody: number;
  now: () => number; // the guard's clock, for every admin record
  // Sets the security headers; returns who is asking, or null after answering the request itself.
  check(req: http.IncomingMessage, res: http.ServerResponse): Promise<AdminIdentity | null>;
  audit(who: AdminIdentity, action: string, o?: { target?: string; details?: Record<string, unknown> }): void;
};
export type AdminGuardOptions = {
  mode: Mode;
  verifier?: AccessVerifier; // production; without it only the emergency door can open
  storage?: Storage;
  localUntil?: number; // the emergency door is open until then (localDoorUntil of FM_ALLOW_LOCAL_UNTIL)
  publicOrigin?: string; // FM_PUBLIC_ORIGIN, e.g. https://fm.example.com
  frameOrigins?: string[]; // where the scene's iframe comes from
  rateLimit?: { perMinute: number; changesPerMinute: number };
  maxBodyBytes?: number;
  now?: () => number;
};

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MAX_BODY = 64 * 1024;
const FAILURE_LOG_MS = 60_000; // at most one auth_failure event per address per minute
const LOCAL_LOG_MS = 3_600_000; // the emergency door is audited at most once an hour
const WINDOW_MS = 60_000;
export const LOCAL_DOOR_MAX_MS = 4 * 3_600_000; // the emergency door opens for 4 hours at most

// FM_ALLOW_LOCAL_UNTIL (an ISO time) as the emergency door's closing time in ms: only a time in the future and at
// most 4 hours ahead opens it; anything else (missing, unparsable, past, too far) keeps it closed, and `why`
// hears the reason when a value was given.
export function localDoorUntil(value: string | undefined, now: number, why: (reason: string) => void = () => {}): number | null {
  if (!value) return null;
  const until = Date.parse(value);
  if (!Number.isFinite(until)) return why("FM_ALLOW_LOCAL_UNTIL is not an ISO time"), null;
  if (until <= now) return why("FM_ALLOW_LOCAL_UNTIL is in the past"), null;
  if (until - now > LOCAL_DOOR_MAX_MS) return why("FM_ALLOW_LOCAL_UNTIL is more than 4 hours ahead"), null;
  return until;
}

export function createAdminGuard(o: AdminGuardOptions): AdminGuard {
  const now = o.now || Date.now;
  const maxBody = o.maxBodyBytes ?? MAX_BODY;
  const limits = o.rateLimit ?? { perMinute: 600, changesPerMinute: 60 };
  const lastFailure = new Map<string, number>();
  const seenToday = new Map<string, string>(); // actor → the Argentina day of their last login event
  let lastLocal = -Infinity;
  const windows = new Map<string, { start: number; all: number; changes: number }>();
  const production = o.mode === "production";

  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    `frame-src 'self'${(o.frameOrigins || []).map((f) => ` ${f}`).join("")}`,
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");

  function headers(res: http.ServerResponse) {
    res.setHeader("content-security-policy", csp);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("x-frame-options", "SAMEORIGIN");
    res.setHeader("cross-origin-opener-policy", "same-origin");
    res.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (production) res.setHeader("strict-transport-security", "max-age=31536000");
  }

  const refuse = (res: http.ServerResponse, status: number, error: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...extra }).end(JSON.stringify({ error }));
    return null;
  };

  const event = (type: string, e: { author?: string; details?: Record<string, unknown> }) => o.storage?.security.record({ type, at: now(), ...e });

  // The emergency door open at start: one high event with its closing time, for Seguridad and Inicio's alerts.
  if (o.localUntil !== undefined && now() < o.localUntil) event("local_door_open", { details: { until: new Date(o.localUntil).toISOString() } });

  function audit(who: AdminIdentity, action: string, a: { target?: string; details?: Record<string, unknown> } = {}) {
    o.storage?.audit({ at: now(), actor: who.actor, action, ip: who.ip, target: a.target, details: a.details });
  }

  // Development has no login, so it answers only to its own addresses: a page that re-binds its DNS name to
  // 127.0.0.1 still sends its own name as Host, and gets nothing (F-07). The port is the one the server listens on.
  function ownHost(req: http.IncomingMessage): string | null {
    const host = String(req.headers.host || "");
    const port = req.socket.localPort;
    return host === `127.0.0.1:${port}` || host === `localhost:${port}` ? host : null;
  }

  async function identify(req: http.IncomingMessage, res: http.ServerResponse): Promise<AdminIdentity | null> {
    const remote = req.socket.remoteAddress || "";
    const ip = String(req.headers["cf-connecting-ip"] || remote);
    if (!production) return { actor: "dev-local", ip, local: true };

    const token = req.headers["cf-access-jwt-assertion"];
    if (typeof token === "string" && token) {
      const result = o.verifier ? await o.verifier.verify(token) : { ok: false as const, reason: "Access is not configured" };
      if (!result.ok) return deny(res, ip, req, result.reason);
      const who = { actor: result.email, ip, local: false };
      const today = argentinaDate(now());
      if (seenToday.get(who.actor) !== today) {
        seenToday.set(who.actor, today);
        audit(who, "login");
        event("admin_login", { author: who.actor, details: { ip } });
      }
      return who;
    }

    // The emergency door: an SSH tunnel to loopback, with no sign of having come through Cloudflare.
    const throughCloudflare = Boolean(req.headers["cf-ray"] || req.headers["cf-connecting-ip"]);
    if (o.localUntil !== undefined && now() < o.localUntil && LOOPBACK.has(remote) && !throughCloudflare) {
      const who = { actor: "local", ip: remote, local: true };
      if (now() - lastLocal > LOCAL_LOG_MS) {
        lastLocal = now();
        audit(who, "local_access", { details: { path: req.url } });
        event("local_access", { details: { ip: remote } });
      }
      return who;
    }
    return deny(res, ip, req, "missing Access token");
  }

  function deny(res: http.ServerResponse, ip: string, req: http.IncomingMessage, reason: string) {
    const last = lastFailure.get(ip) ?? -Infinity;
    if (now() - last > FAILURE_LOG_MS) {
      lastFailure.set(ip, now());
      event("auth_failure", { details: { ip, reason, path: (req.url || "").slice(0, 200) } });
    }
    return refuse(res, 403, "forbidden");
  }

  function limited(who: AdminIdentity, change: boolean): boolean {
    const key = who.actor === "local" || who.actor === "dev-local" ? `${who.actor}|${who.ip}` : who.actor;
    let w = windows.get(key);
    if (!w || now() - w.start >= WINDOW_MS) windows.set(key, (w = { start: now(), all: 0, changes: 0 }));
    w.all++;
    if (change) w.changes++;
    return w.all > limits.perMinute || (change && w.changes > limits.changesPerMinute);
  }

  // State changes only from our own page: the browser's Origin (or Sec-Fetch-Site) must say so, and the body
  // must be JSON, which a cross-site form cannot send.
  function csrfProblem(req: http.IncomingMessage): string | null {
    const origin = req.headers.origin;
    const allowed = o.publicOrigin ? [o.publicOrigin] : production ? [`http://${req.headers.host}`, `https://${req.headers.host}`] : [`http://${ownHost(req)}`];
    if (typeof origin === "string" && !allowed.includes(origin)) return `origin ${origin.slice(0, 100)}`;
    const site = req.headers["sec-fetch-site"];
    if (typeof site === "string" && site !== "same-origin" && site !== "none") return `sec-fetch-site ${site}`;
    return null;
  }

  return {
    maxBody,
    now,
    audit,
    async check(req, res) {
      headers(res);
      if (!production && !ownHost(req)) {
        const host = String(req.headers.host || "").slice(0, 100);
        if (now() - (lastFailure.get(`host ${host}`) ?? -Infinity) > FAILURE_LOG_MS) {
          lastFailure.set(`host ${host}`, now());
          event("host_blocked", { details: { ip: req.socket.remoteAddress || "", host, path: (req.url || "").slice(0, 200) } });
        }
        return refuse(res, 421, "misdirected request");
      }
      const change = CHANGES.has(req.method || "");
      const who = await identify(req, res);
      if (!who) return null;
      if (limited(who, change)) return refuse(res, 429, "too many requests", { "retry-after": "60" });
      if (Number(req.headers["content-length"] || 0) > maxBody) return refuse(res, 413, "request too large");
      if (change) {
        const problem = csrfProblem(req);
        if (problem) {
          event("csrf_blocked", { author: who.actor, details: { ip: who.ip, problem, path: (req.url || "").slice(0, 200) } });
          return refuse(res, 403, "forbidden");
        }
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) return refuse(res, 415, "JSON only");
      }
      return who;
    },
  };
}
