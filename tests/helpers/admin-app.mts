// The admin on its own (#598, controller/admin-app.ts) for the tests: a tenant of their own whose key signs the users'
// and the stations' tokens, so nothing goes to the network, over a throwaway database and an in-memory storage.
import crypto from "node:crypto";
import http from "node:http";
import { startAdmin, type AdminAppOptions } from "../../controller/admin-app.ts";
import { memoryBlobStore } from "../../controller/blob-store.ts";
import { stationIdentities } from "../../controller/station-auth.ts";
import type { Storage } from "../../controller/storage.ts";

export const TENANT = "11111111-2222-3333-4444-555555555555";
export const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
export const AUDIENCE = `api://${CLIENT}`;
export const ORIGIN = "https://dilofm-admin.azurewebsites.net";
export const ADMIN_EMAIL = "dilo@example.com";
export const STATION_OID = "5a5a5a5a-1111-2222-3333-444444444444";
export const V1_ISSUER = `https://sts.windows.net/${TENANT}/`;
export const V2_ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256", use: "sig" };
export const tenantKeys = async () => new Response(JSON.stringify({ keys: [jwk] }));

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
export function sign(claims: Record<string, unknown>, at = Date.now(), key: crypto.KeyObject = privateKey): string {
  const t = Math.floor(at / 1000);
  const head = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64({ iat: t - 10, nbf: t - 10, exp: t + 3600, ...claims })}`;
  return `${head}.${crypto.sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}
// The ID token App Service Authentication forwards for a signed-in user.
export const userToken = (claims: Record<string, unknown> = {}, at?: number) => sign({ aud: CLIENT, iss: V2_ISSUER, oid: "0f0f0f0f-1111-2222-3333-444444444444", email: ADMIN_EMAIL, ...claims }, at);
// The access token a machine's managed identity gets for the admin's app.
export const stationToken = (claims: Record<string, unknown> = {}, at?: number) => sign({ aud: AUDIENCE, iss: V1_ISSUER, oid: STATION_OID, ...claims }, at);

export type TestAdminOptions = { storage: Storage } & Partial<AdminAppOptions>;
export async function startTestAdmin(o: TestAdminOptions) {
  const blobs = memoryBlobStore();
  const admin = await startAdmin({
    port: 0,
    host: "127.0.0.1",
    identity: { kind: "entra", tenantId: TENANT, clientId: CLIENT, allowed: [ADMIN_EMAIL] },
    publicOrigin: ORIGIN,
    audience: AUDIENCE,
    identities: stationIdentities(`${STATION_OID}=mar-de-ajo`),
    blobs,
    fetch: tenantKeys,
    log: () => {},
    ...o,
  });
  const request = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; bytes: Buffer; json: any }>((resolve, reject) => {
      const all = { "x-ms-token-aad-id-token": userToken({}, o.now?.()), "content-type": "application/json", origin: ORIGIN, ...headers };
      const req = http.request({ host: "127.0.0.1", port: admin.port, path: url, method, headers: all }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          let json: any = null;
          try {
            json = JSON.parse(bytes.toString());
          } catch {}
          resolve({ status: res.statusCode || 0, headers: res.headers, bytes, json });
        });
      });
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  // A settings save with the revision the page would have read.
  const save = async (patch: Record<string, unknown>) => request("POST", "/api/settings", { rev: (await request("GET", "/api/config")).json.rev, ...patch });
  return { ...admin, blobs: (o.blobs as typeof blobs | undefined) ?? blobs, request, save, linkUrl: `ws://127.0.0.1:${admin.port}` };
}
