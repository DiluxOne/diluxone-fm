// The JWT check shared by the admin guard's token sources (Cloudflare Access in controller/access.ts, Entra ID in
// controller/entra.ts): RS256 only, signed by one of the issuer's published keys (a JWKS URL, cached for an hour and
// refetched at once, at most once a minute, on an unknown key id), for our application (aud), from the expected
// issuer (iss), and inside its validity window (exp, nbf, with 30 s of leeway). It returns the verified claims; what
// identity they name is the caller's to decide.
import crypto from "node:crypto";

export type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type JwtResult = { ok: true; claims: Record<string, unknown> } | { ok: false; reason: string };
export type JwtVerifier = { verify(token: string | undefined): Promise<JwtResult> };
// The reasons the caller words for its own source (the issuer's and the audience's failure).
export type JwtReasons = { aud: string; iss: string };

const KEYS_TTL_MS = 3_600_000;
const REFRESH_MIN_MS = 60_000; // an unknown key id refetches the keys at most this often
const LEEWAY_S = 30; // clock skew allowed on exp and nbf
const TIMEOUT_MS = 10_000;

const fail = (reason: string): JwtResult => ({ ok: false, reason });

export function createJwtVerifier(o: { keysUrl: string; issuer: string | string[]; aud: string | string[]; reasons: JwtReasons; fetch?: Fetch; now?: () => number }): JwtVerifier {
  const fetcher = o.fetch || fetch;
  const now = o.now || Date.now;
  // One value, or the few forms of the same one (a tenant's v1 and v2 issuers, #598).
  const issuers = [o.issuer].flat();
  const audiences = [o.aud].flat();
  let keys = new Map<string, crypto.KeyObject>();
  let fetchedAt = -Infinity;
  let unknownRefreshAt = -Infinity;

  async function loadKeys(): Promise<void> {
    fetchedAt = now();
    const res = await fetcher(o.keysUrl, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`keys: HTTP ${res.status}`);
    const body = (await res.json()) as { keys?: (crypto.JsonWebKey & { kid?: string })[] };
    const next = new Map<string, crypto.KeyObject>();
    for (const k of body.keys || []) {
      if (k.kid && k.kty === "RSA") next.set(k.kid, crypto.createPublicKey({ key: k, format: "jwk" }));
    }
    keys = next;
  }

  async function keyFor(kid: string): Promise<crypto.KeyObject | null> {
    const stale = now() - fetchedAt > KEYS_TTL_MS;
    // A key id we don't know may be a rotation: refresh right away, but not more than once a minute.
    const unknown = !stale && !keys.has(kid) && now() - unknownRefreshAt > REFRESH_MIN_MS;
    if (unknown) unknownRefreshAt = now();
    if (stale || unknown) {
      try {
        await loadKeys();
      } catch {
        // Keep the keys we had; a request signed by an unknown key fails below.
      }
    }
    return keys.get(kid) || null;
  }

  return {
    async verify(token) {
      if (!token) return fail("missing token");
      const parts = token.split(".");
      if (parts.length !== 3) return fail("malformed token");
      let header: any;
      let claims: any;
      try {
        header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
        claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      } catch {
        return fail("malformed token");
      }
      if (!claims || typeof claims !== "object") return fail("malformed token");
      if (header?.alg !== "RS256") return fail(`alg: ${String(header?.alg)} is not RS256`);
      if (typeof header.kid !== "string") return fail("key: no kid");
      const key = await keyFor(header.kid);
      if (!key) return fail("key: unknown kid");
      const signed = crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
      if (!signed) return fail("signature: invalid");

      const t = now() / 1000;
      const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!auds.some((a) => audiences.includes(a))) return fail(o.reasons.aud);
      if (!issuers.includes(claims.iss)) return fail(o.reasons.iss);
      if (typeof claims.exp !== "number" || claims.exp + LEEWAY_S < t) return fail("exp: expired");
      if (typeof claims.nbf === "number" && claims.nbf - LEEWAY_S > t) return fail("nbf: not valid yet");
      return { ok: true, claims };
    },
  };
}
