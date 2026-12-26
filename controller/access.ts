// Cloudflare Access: every request that reaches the control center through the tunnel carries a JWT in the
// Cf-Access-Jwt-Assertion header. This checks it through the shared JWT check (controller/jwks.ts): RS256 only,
// signed by one of the team's keys (https://<team>.cloudflareaccess.com/cdn-cgi/access/certs, cached), for our
// application (aud), issued by our team domain (iss), and inside its validity window (exp, nbf). The identity is the
// email, or a service token's common_name.
import { createJwtVerifier, type Fetch } from "./jwks.ts";

export type AccessResult = { ok: true; email: string; sub: string } | { ok: false; reason: string };
export type AccessVerifier = { verify(token: string | undefined): Promise<AccessResult> };

export function createAccessVerifier(o: { teamDomain: string; aud: string; fetch?: Fetch; now?: () => number }): AccessVerifier {
  const issuer = `https://${o.teamDomain}`;
  const jwt = createJwtVerifier({
    keysUrl: `${issuer}/cdn-cgi/access/certs`,
    issuer,
    aud: o.aud,
    reasons: { aud: "aud: not this application", iss: "iss: not this team" },
    fetch: o.fetch,
    now: o.now,
  });
  return {
    async verify(token) {
      const result = await jwt.verify(token);
      if (!result.ok) return result;
      const claims = result.claims;
      const identity = claims.email || claims.common_name;
      if (typeof identity !== "string" || !identity) return { ok: false, reason: "identity: no email or common_name" };
      return { ok: true, email: identity, sub: String(claims.sub || "") };
    },
  };
}
