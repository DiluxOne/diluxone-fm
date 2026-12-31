// Entra ID behind App Service Authentication (Easy Auth): every request the platform forwards carries the signed-in
// user's ID token in X-MS-TOKEN-AAD-ID-TOKEN. This checks it through the shared JWT check (controller/jwks.ts):
// RS256 only, signed by one of the tenant's published keys
// (https://login.microsoftonline.com/<tenant>/discovery/v2.0/keys, cached), for our app registration (aud, the
// client id), issued by our tenant (iss, the v2 issuer), and inside its validity window. The identity is the
// token's oid, with its email claim lower-cased when there is one; preferred_username is never used, being mutable
// and unverified.
import { createJwtVerifier, type Fetch } from "./jwks.ts";

export type EntraResult = { ok: true; oid: string; email: string | null } | { ok: false; reason: string };
export type EntraVerifier = { verify(token: string | undefined): Promise<EntraResult> };

export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createEntraVerifier(o: { tenantId: string; clientId: string; fetch?: Fetch; now?: () => number }): EntraVerifier {
  // Only a GUID ever goes into the keys URL; adminIdentityFromEnv refuses anything else before this is built.
  if (!GUID.test(o.tenantId)) throw new Error("the Entra tenant id must be a GUID");
  const tenant = o.tenantId.toLowerCase();
  const jwt = createJwtVerifier({
    keysUrl: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
    issuer: `https://login.microsoftonline.com/${tenant}/v2.0`,
    aud: o.clientId.toLowerCase(),
    reasons: { aud: "aud: not this application", iss: "iss: not this tenant" },
    fetch: o.fetch,
    now: o.now,
  });
  return {
    async verify(token) {
      const result = await jwt.verify(token);
      if (!result.ok) return result;
      const { oid, email } = result.claims;
      if (typeof oid !== "string" || !oid) return { ok: false, reason: "identity: no oid" };
      return { ok: true, oid: oid.toLowerCase(), email: typeof email === "string" && email ? email.trim().toLowerCase() : null };
    },
  };
}
