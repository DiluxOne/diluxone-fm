// The control center's door. In production every request must say who is asking, through one identity source
// chosen by FM_ADMIN_IDENTITY (adminIdentityFromEnv), never two at once: on the VM, Cloudflare Tunnel + Access,
// with a valid Access JWT (controller/access.ts) on every request; on the home target, Tailscale, where
// `tailscale serve` (HTTPS mode, same machine) forwards to loopback with Tailscale-User-Login, trusted only from a
// loopback peer with no sign of Cloudflare and only for a login in FM_TS_ALLOWED_LOGINS; or, behind Azure App Service
// Authentication, Entra ID, with a valid ID token (controller/entra.ts) in X-MS-TOKEN-AAD-ID-TOKEN on every request
// whose oid or email is in FM_ENTRA_ALLOWED (no X-MS-CLIENT-PRINCIPAL-* header is ever read). The only exception is an
// emergency door for an SSH tunnel (FM_ALLOW_LOCAL_UNTIL, at most 4 hours ahead; straight from loopback, never
// through Cloudflare), always audited. On top of that, in both modes: security headers on every answer, a body size limit, a rate limit per
// person, and CSRF protection for state changes (same origin only, and JSON only); in development, only our own
// Host (127.0.0.1 or localhost on our port), against DNS rebinding. Every change is written to the admin audit
// with who made it.
import type http from "node:http";
import type { AccessVerifier } from "./access.ts";
import { GUID, type EntraVerifier } from "./entra.ts";
import type { Mode } from "./mode.ts";
import type { Storage } from "./storage.ts";
import { argentinaDate } from "./usage.ts";

export type AdminIdentity = { actor: string; ip: string; local: boolean };
export type AdminGuard = {
  maxBody: number;
  now: () => number; // the guard's clock, for every admin record
  // Sets the security headers; returns who is asking, or null after answering the request itself. `sceneFile` is
  // set by the control server only for a GET or HEAD of an exact SCENE_FILES key: the Listening room's engine and
  // samples, counted in their own per-actor budget (sceneFilesPerMinute), never in the general one (#389).
  check(req: http.IncomingMessage, res: http.ServerResponse, opts?: { sceneFile?: boolean }): Promise<AdminIdentity | null>;
  audit(who: AdminIdentity, action: string, o?: { target?: string; details?: Record<string, unknown> }): Promise<void>;
  heldAudits(): number; // audit entries the records refused, held in memory until they are written
  retryAudits(): Promise<void>; // writes the held entries, oldest first
};
// Where the production guard learns who is asking: Cloudflare Access (the VM's default), Tailscale or Entra ID.
export type AdminIdentitySource =
  | { kind: "cloudflare" }
  | { kind: "tailscale"; allowedLogins: string[] }
  | { kind: "entra"; tenantId: string; clientId: string; allowed: string[] };
export type AdminGuardOptions = {
  mode: Mode;
  identity?: AdminIdentitySource; // cloudflare when missing
  verifier?: AccessVerifier; // production; without it only the emergency door can open
  entraVerifier?: EntraVerifier; // entra mode; without it only the emergency door can open
  storage?: Storage;
  localUntil?: number; // the emergency door is open until then (localDoorUntil of FM_ALLOW_LOCAL_UNTIL)
  publicOrigin?: string; // FM_PUBLIC_ORIGIN, e.g. https://fm.example.com
  frameOrigins?: string[]; // where the scene's iframe comes from
  rateLimit?: { perMinute: number; changesPerMinute: number; sceneFilesPerMinute?: number };
  maxBodyBytes?: number;
  now?: () => number;
};

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MAX_BODY = 64 * 1024;
const TS_LOGIN = "tailscale-user-login"; // set by `tailscale serve` in HTTPS mode, overwriting a client's copy
const ENTRA_TOKEN = "x-ms-token-aad-id-token"; // set by App Service Authentication; checked, never trusted alone
const FAILURE_LOG_MS = 60_000; // at most one auth_failure event per address (and, in Entra mode, kind) per minute
const LOCAL_LOG_MS = 3_600_000; // the emergency door is audited at most once an hour
// An audit entry the records refuse is held and retried (every AUDIT_RETRY_MS and before each new one); with
// MAX_HELD_AUDITS held, the guard refuses every change with 503 until they are written: no change goes unaudited.
export const MAX_HELD_AUDITS = 200;
const AUDIT_RETRY_MS = 30_000;
const WINDOW_MS = 60_000;
const SCENE_FILES_PER_MINUTE = 2000; // about six full loads of the Listening room's engine and its 311 samples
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

const list = (value: string | undefined) => [...new Set((value || "").split(",").map((l) => l.trim().toLowerCase()).filter(Boolean))];

// FM_ADMIN_IDENTITY (cloudflare, the default, tailscale or entra) with FM_TS_ALLOWED_LOGINS or FM_ENTRA_ALLOWED
// (comma-separated, trimmed, compared case-insensitively). A bad configuration throws, so the control center does
// not start: an unknown source, a source with nobody allowed (which could read as "anyone"), or two sources' variables
// at once. Entra also needs its tenant and client ids as GUIDs and FM_PUBLIC_ORIGIN as a bare https:// origin (the
// CSRF check's origin, the App Service's public address).
export function adminIdentityFromEnv(env: Record<string, string | undefined>): AdminIdentitySource {
  const kind = (env.FM_ADMIN_IDENTITY || "cloudflare").trim().toLowerCase();
  if (kind === "cloudflare") return { kind };
  if (kind === "entra") return entraFromEnv(env);
  if (kind !== "tailscale") throw new Error("FM_ADMIN_IDENTITY must be cloudflare or tailscale or entra");
  if (env.FM_CF_ACCESS_TEAM_DOMAIN || env.FM_CF_ACCESS_AUD) throw new Error("FM_ADMIN_IDENTITY=tailscale cannot be set together with FM_CF_ACCESS_TEAM_DOMAIN or FM_CF_ACCESS_AUD: one identity source only");
  const allowedLogins = list(env.FM_TS_ALLOWED_LOGINS);
  if (!allowedLogins.length) throw new Error("FM_ADMIN_IDENTITY=tailscale needs at least one login in FM_TS_ALLOWED_LOGINS");
  return { kind, allowedLogins };
}

function entraFromEnv(env: Record<string, string | undefined>): AdminIdentitySource {
  if (env.FM_CF_ACCESS_TEAM_DOMAIN || env.FM_CF_ACCESS_AUD || env.FM_TS_ALLOWED_LOGINS) {
    throw new Error("FM_ADMIN_IDENTITY=entra cannot be set together with FM_CF_ACCESS_TEAM_DOMAIN, FM_CF_ACCESS_AUD or FM_TS_ALLOWED_LOGINS: one identity source only");
  }
  const tenantId = (env.FM_ENTRA_TENANT_ID || "").trim();
  const clientId = (env.FM_ENTRA_CLIENT_ID || "").trim();
  if (!GUID.test(tenantId)) throw new Error("FM_ADMIN_IDENTITY=entra needs FM_ENTRA_TENANT_ID, the tenant's id as a GUID");
  if (!GUID.test(clientId)) throw new Error("FM_ADMIN_IDENTITY=entra needs FM_ENTRA_CLIENT_ID, the app registration's client id as a GUID");
  const allowed = list(env.FM_ENTRA_ALLOWED);
  if (!allowed.length) throw new Error("FM_ADMIN_IDENTITY=entra needs at least one object id or email in FM_ENTRA_ALLOWED");
  if (!bareHttpsOrigin(env.FM_PUBLIC_ORIGIN)) throw new Error("FM_ADMIN_IDENTITY=entra needs FM_PUBLIC_ORIGIN, the admin's public https:// origin");
  return { kind: "entra", tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase(), allowed };
}

// A bare https:// origin: no path, query, fragment or credentials, the form a browser sends as Origin.
function bareHttpsOrigin(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.origin === value;
  } catch {
    return false;
  }
}

// The container's stricter check (#505, infra/container/supervisor.ts): one complete identity source or no start at
// all. On top of adminIdentityFromEnv's refusals, Cloudflare needs both FM_CF_ACCESS_TEAM_DOMAIN and FM_CF_ACCESS_AUD
// (a host still starts without them, with only the emergency door), and Tailscale's logins next to Cloudflare are
// two sources at once; Tailscale and Entra come out of it already complete. The reasons name variables only, never
// their values.
export function requireAdminIdentity(env: Record<string, string | undefined>): AdminIdentitySource {
  const identity = adminIdentityFromEnv(env);
  if (identity.kind !== "cloudflare") return identity;
  if (!env.FM_CF_ACCESS_TEAM_DOMAIN || !env.FM_CF_ACCESS_AUD) throw new Error("FM_ADMIN_IDENTITY=cloudflare needs both FM_CF_ACCESS_TEAM_DOMAIN and FM_CF_ACCESS_AUD");
  if (env.FM_TS_ALLOWED_LOGINS) throw new Error("FM_TS_ALLOWED_LOGINS cannot be set together with Cloudflare Access: one identity source only");
  return identity;
}

export function createAdminGuard(o: AdminGuardOptions): AdminGuard {
  const now = o.now || Date.now;
  const maxBody = o.maxBodyBytes ?? MAX_BODY;
  const limits = o.rateLimit ?? { perMinute: 600, changesPerMinute: 60 };
  const sceneFilesPerMinute = limits.sceneFilesPerMinute ?? SCENE_FILES_PER_MINUTE;
  const lastFailure = new Map<string, number>();
  const seenToday = new Map<string, string>(); // actor → the Argentina day of their last login event
  let lastLocal = -Infinity;
  const windows = new Map<string, { start: number; all: number; changes: number }>();
  const sceneWindows = new Map<string, { start: number; count: number }>(); // the scene files' own budget
  const production = o.mode === "production";
  const tailscale = o.identity?.kind === "tailscale" ? new Set(o.identity.allowedLogins.map((l) => l.trim().toLowerCase())) : null;
  const entra = o.identity?.kind === "entra" ? new Set(o.identity.allowed.map((l) => l.trim().toLowerCase())) : null;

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
    "worker-src 'self' blob:", // Tone.js's clock worker, made from a blob: URL by a script already allowed (#389)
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

  // A failed write is logged by kind only; a security event is best effort, an audit entry is held (below).
  const failed = (what: string) => (err: unknown) => console.error(JSON.stringify({ records_failed: what, error: (err as Error)?.name || "Error" }));
  const event = (type: string, e: { author?: string; details?: Record<string, unknown> }) => void o.storage?.security.record({ type, at: now(), ...e }).catch(failed("security"));

  // The emergency door open at start: one high event with its closing time, for Seguridad and Inicio's alerts.
  if (o.localUntil !== undefined && now() < o.localUntil) event("local_door_open", { details: { until: new Date(o.localUntil).toISOString() } });

  // The audit fails closed (#594): an entry the records refuse keeps its time and is held, retried oldest first,
  // one retry at a time; while MAX_HELD_AUDITS are held, check() refuses every change.
  type Entry = Parameters<Storage["audit"]>[0];
  const held: Entry[] = [];
  let retrying: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  function retryAudits(): Promise<void> {
    if (!held.length || !o.storage) return Promise.resolve();
    const storage = o.storage;
    retrying ??= (async () => {
      while (held.length) {
        await storage.audit(held[0]);
        held.shift();
      }
      if (timer) clearInterval(timer), (timer = null);
    })().finally(() => {
      retrying = null;
    });
    return retrying;
  }
  async function audit(who: AdminIdentity, action: string, a: { target?: string; details?: Record<string, unknown> } = {}): Promise<void> {
    if (!o.storage) return;
    const entry: Entry = { at: now(), actor: who.actor, action, ip: who.ip, target: a.target, details: a.details };
    try {
      await retryAudits();
      await o.storage.audit(entry);
    } catch (err) {
      held.push(entry);
      failed("audit")(err);
      console.error(JSON.stringify({ audit_held: held.length }));
      timer ??= setInterval(() => void retryAudits().catch(failed("audit")), AUDIT_RETRY_MS);
      timer.unref?.();
    }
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
    if (tailscale) return identifyTailscale(req, res, remote);
    if (entra) return identifyEntra(req, res, remote);

    const token = req.headers["cf-access-jwt-assertion"];
    if (typeof token === "string" && token) {
      const result = o.verifier ? await o.verifier.verify(token) : { ok: false as const, reason: "Access is not configured" };
      if (!result.ok) return deny(res, ip, req, result.reason);
      return loggedIn({ actor: result.email, ip, local: false });
    }

    const door = emergencyDoor(req, remote, Boolean(req.headers["cf-ray"] || req.headers["cf-connecting-ip"]));
    return door ?? deny(res, ip, req, "missing Access token");
  }

  // Tailscale mode: the login header only from `tailscale serve` on this machine, that is a loopback peer that did
  // not come through Cloudflare (a local cloudflared is loopback too). From anywhere else the header is removed
  // before anything reads it, and the request refused. The Access JWT is never read here.
  function identifyTailscale(req: http.IncomingMessage, res: http.ServerResponse, remote: string): AdminIdentity | null {
    const throughCloudflare = Boolean(req.headers["cf-ray"] || req.headers["cf-connecting-ip"] || req.headers["cf-access-jwt-assertion"]);
    const header = req.headers[TS_LOGIN];
    if (header !== undefined && (!LOOPBACK.has(remote) || throughCloudflare)) {
      delete req.headers[TS_LOGIN];
      return deny(res, remote, req, throughCloudflare ? "Tailscale login through Cloudflare" : "Tailscale login from a non-loopback peer");
    }
    if (throughCloudflare) return deny(res, remote, req, "Cloudflare request in Tailscale mode");
    const login = typeof header === "string" ? header.trim().toLowerCase() : "";
    if (login) {
      if (!tailscale!.has(login)) return deny(res, remote, req, "Tailscale login not allowed");
      return loggedIn({ actor: login, ip: remote, local: false });
    }
    return emergencyDoor(req, remote, false) ?? deny(res, remote, req, "missing Tailscale login");
  }

  // Entra mode: only App Service Authentication's ID token, verified on every request; the X-MS-CLIENT-PRINCIPAL-*
  // headers, Cloudflare's JWT and Tailscale's login are never read. A missing or invalid token is 401, a valid one
  // for someone not allowed 403. The address is the socket's peer, never a forwarded header a client could forge.
  async function identifyEntra(req: http.IncomingMessage, res: http.ServerResponse, remote: string): Promise<AdminIdentity | null> {
    const token = req.headers[ENTRA_TOKEN];
    if (typeof token === "string" && token) {
      const result = o.entraVerifier ? await o.entraVerifier.verify(token) : { ok: false as const, reason: "Entra ID is not configured" };
      if (!result.ok) return deny(res, remote, req, result.reason, 401, true);
      if (!entra!.has(result.oid) && !(result.email && entra!.has(result.email))) return deny(res, remote, req, "Entra user not allowed", 403, true);
      return loggedIn({ actor: result.email || result.oid, ip: remote, local: false });
    }
    const door = emergencyDoor(req, remote, Boolean(req.headers["cf-ray"] || req.headers["cf-connecting-ip"]));
    return door ?? deny(res, remote, req, "missing Entra ID token", 401, true);
  }

  // The first request of each Argentina day is audited as a login, with its security event.
  function loggedIn(who: AdminIdentity): AdminIdentity {
    const today = argentinaDate(now());
    if (seenToday.get(who.actor) !== today) {
      seenToday.set(who.actor, today);
      void audit(who, "login");
      event("admin_login", { author: who.actor, details: { ip: who.ip } });
    }
    return who;
  }

  // The emergency door: an SSH tunnel to loopback, with no sign of having come through Cloudflare.
  function emergencyDoor(req: http.IncomingMessage, remote: string, throughCloudflare: boolean): AdminIdentity | null {
    if (o.localUntil === undefined || now() >= o.localUntil || !LOOPBACK.has(remote) || throughCloudflare) return null;
    const who = { actor: "local", ip: remote, local: true };
    if (now() - lastLocal > LOCAL_LOG_MS) {
      lastLocal = now();
      void audit(who, "local_access", { details: { path: req.url } });
      event("local_access", { details: { ip: remote } });
    }
    return who;
  }

  // At most one auth_failure a minute per address. Behind App Service every request comes from the platform's front
  // end, so with byKind the limit goes by address and kind of failure (the reason up to its colon, a fixed set,
  // never a value from the token): one failing source then never hides another kind of failure for that minute.
  function deny(res: http.ServerResponse, ip: string, req: http.IncomingMessage, reason: string, status = 403, byKind = false) {
    const key = byKind ? `${ip}|${reason.split(":")[0]}` : ip;
    const last = lastFailure.get(key) ?? -Infinity;
    if (now() - last > FAILURE_LOG_MS) {
      lastFailure.set(key, now());
      event("auth_failure", { details: { ip, reason, path: (req.url || "").slice(0, 200) } });
    }
    return refuse(res, status, status === 401 ? "unauthorized" : "forbidden");
  }

  function limited(who: AdminIdentity, change: boolean, sceneFile: boolean): boolean {
    const key = who.actor === "local" || who.actor === "dev-local" ? `${who.actor}|${who.ip}` : who.actor;
    if (sceneFile) {
      let s = sceneWindows.get(key);
      if (!s || now() - s.start >= WINDOW_MS) sceneWindows.set(key, (s = { start: now(), count: 0 }));
      return ++s.count > sceneFilesPerMinute;
    }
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
    heldAudits: () => held.length,
    retryAudits,
    async check(req, res, opts = {}) {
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
      if (limited(who, change, opts.sceneFile === true && !change)) return refuse(res, 429, "too many requests", { "retry-after": "60" });
      if (Number(req.headers["content-length"] || 0) > maxBody) return refuse(res, 413, "request too large");
      if (change && held.length >= MAX_HELD_AUDITS) {
        // Retried once more before refusing: a change goes through only when its audit can be written.
        await retryAudits().catch(failed("audit"));
        if (held.length >= MAX_HELD_AUDITS) return refuse(res, 503, "the audit log cannot be written", { "retry-after": "30" });
      }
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
