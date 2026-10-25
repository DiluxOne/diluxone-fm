// Cloudflare Access: every request that reaches the control center through the tunnel carries a JWT in the
// Cf-Access-Jwt-Assertion header. This checks it: RS256 only, signed by one of the team's keys
// (https://<team>.cloudflareaccess.com/cdn-cgi/access/certs, cached), for our application (aud), issued by our
// team domain (iss), and inside its validity window (exp, nbf). The identity is the email, or a service
// token's common_name.
import crypto from "node:crypto";

type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type AccessResult = { ok: true; email: string; sub: string } | { ok: false; reason: string };
export type AccessVerifier = { verify(token: string | undefined): Promise<AccessResult> };

const KEYS_TTL_MS = 3_600_000;
const REFRESH_MIN_MS = 60_000; // an unknown key id refetches the keys at most this often
const LEEWAY_S = 30; // clock skew allowed on exp and nbf
const TIMEOUT_MS = 10_000;

const fail = (reason: string): AccessResult => ({ ok: false, reason });

export function createAccessVerifier(o: { teamDomain: string; aud: string; fetch?: Fetch; now?: () => number }): AccessVerifier {
  const fetcher = o.fetch || fetch;
  const now = o.now || Date.now;
  const issuer = `https://${o.teamDomain}`;
  let keys = new Map<string, crypto.KeyObject>();
  let fetchedAt = -Infinity;
  let unknownRefreshAt = -Infinity;

  async function loadKeys(): Promise<void> {
    fetchedAt = now();
    const res = await fetcher(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`certs: HTTP ${res.status}`);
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
      if (header?.alg !== "RS256") return fail(`alg: ${String(header?.alg)} is not RS256`);
      if (typeof header.kid !== "string") return fail("key: no kid");
      const key = await keyFor(header.kid);
      if (!key) return fail("key: unknown kid");
      const signed = crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
      if (!signed) return fail("signature: invalid");

      const t = now() / 1000;
      const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!auds.includes(o.aud)) return fail("aud: not this application");
      if (claims.iss !== issuer) return fail("iss: not this team");
      if (typeof claims.exp !== "number" || claims.exp + LEEWAY_S < t) return fail("exp: expired");
      if (typeof claims.nbf === "number" && claims.nbf - LEEWAY_S > t) return fail("nbf: not valid yet");
      const identity = claims.email || claims.common_name;
      if (typeof identity !== "string" || !identity) return fail("identity: no email or common_name");
      return { ok: true, email: identity, sub: String(claims.sub || "") };
    },
  };
}
