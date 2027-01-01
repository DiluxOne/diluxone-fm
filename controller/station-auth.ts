// Which stations may connect to the admin (#598): the station's machine sends the access token its managed identity
// gets for the admin's app, and the admin checks it before it accepts the link: RS256, signed by one of the tenant's
// published keys, for the admin's audience, issued by the tenant and inside its validity window (controller/jwks.ts),
// then the pair of the token's object id and the station it says it is, in FM_STATION_IDENTITIES. A signed-in user's
// token has an object id that is not there, so it opens nothing.
import { GUID } from "./entra.ts";
import { createJwtVerifier, type Fetch } from "./jwks.ts";
import { STATION_ID } from "./paths.ts";

export type StationCheck = { ok: true; expiresAt: number } | { ok: false; status: 401 | 403; reason: string };
export type StationVerifier = { verify(token: string | undefined, station: string | undefined): Promise<StationCheck> };

// FM_STATION_IDENTITIES: "<object id>=<station id>", separated by commas. One object id may name two stations, since
// the stations of one machine share its managed identity. None: no station may connect. A bad entry throws, so the
// admin does not start with a list that says something else than what was meant; the reason never holds the value.
export function stationIdentities(value: string | undefined): ReadonlySet<string> {
  const pairs = new Set<string>();
  for (const entry of (value || "").split(",").map((e) => e.trim()).filter(Boolean)) {
    const [oid, station, ...rest] = entry.split("=").map((p) => p.trim());
    if (!GUID.test(oid) || !station || !STATION_ID.test(station) || rest.length) throw new Error("FM_STATION_IDENTITIES must be <object id>=<station id>, separated by commas");
    pairs.add(`${oid.toLowerCase()}=${station}`);
  }
  return pairs;
}

// The audiences a token for the admin's app may carry: its App ID URI in a v1 token, its client id in a v2 one. Which
// version a managed identity gets depends on how the app is registered, so both forms of the same app are taken.
export function adminAudiences(audience: string): string[] {
  const id = audience.replace(/^api:\/\//, "");
  return GUID.test(id) ? [id.toLowerCase(), `api://${id.toLowerCase()}`] : [audience];
}

export function createStationVerifier(o: { tenantId: string; audience: string; identities: ReadonlySet<string>; station: string; fetch?: Fetch; now?: () => number }): StationVerifier {
  if (!GUID.test(o.tenantId)) throw new Error("the Entra tenant id must be a GUID");
  const tenant = o.tenantId.toLowerCase();
  const jwt = createJwtVerifier({
    keysUrl: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
    issuer: [`https://login.microsoftonline.com/${tenant}/v2.0`, `https://sts.windows.net/${tenant}/`],
    aud: adminAudiences(o.audience),
    reasons: { aud: "aud: not this admin", iss: "iss: not this tenant" },
    fetch: o.fetch,
    now: o.now,
  });
  return {
    async verify(token, station) {
      const result = await jwt.verify(token);
      // The algorithm's name comes from the token: only that it is another one is said.
      if (!result.ok) return { ok: false, status: 401, reason: result.reason.startsWith("alg:") ? "alg: not RS256" : result.reason };
      const { oid, exp } = result.claims;
      if (typeof oid !== "string" || !station || !o.identities.has(`${oid.toLowerCase()}=${station}`)) return { ok: false, status: 403, reason: "identity: not allowed for this station" };
      if (station !== o.station) return { ok: false, status: 403, reason: "station: not the one this admin serves" };
      return { ok: true, expiresAt: (exp as number) * 1000 };
    },
  };
}
