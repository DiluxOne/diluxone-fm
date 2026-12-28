// A production control center over a throwaway database, behind the real admin guard with a test Access key: what the
// settings tests (#597) drive over HTTP. `settings` defaults to the station's row in station_settings.
import crypto from "node:crypto";
import http from "node:http";
import { createAccessVerifier } from "../../controller/access.ts";
import { createAdminGuard } from "../../controller/admin-guard.ts";
import { SimulatedChat } from "../../controller/chat.ts";
import { startControlServer } from "../../controller/control-server.ts";
import { startController } from "../../controller/controller.ts";
import { SettingsStore, type SettingsCheck } from "../../controller/settings.ts";
import { UsageLog } from "../../controller/usage.ts";
import { openTestStorage } from "./pg.mts";

const TEAM = "diluxone.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6";
export const ADMIN_NOW = Date.parse("2026-12-24T21:00:00-03:00");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "settings-key";
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function sign(email: string) {
  const h = b64({ alg: "RS256", kid: KID, typ: "JWT" });
  const p = b64({ aud: [AUD], iss: `https://${TEAM}`, email, sub: email, iat: ADMIN_NOW / 1000 - 10, nbf: ADMIN_NOW / 1000 - 10, exp: ADMIN_NOW / 1000 + 3600 });
  return `${h}.${p}.${crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

export type AdminServerOptions = { log?: (line: string) => void; controller?: Record<string, unknown>; check?: SettingsCheck; extraState?: () => Record<string, unknown> };

export async function adminServer(o: AdminServerOptions = {}) {
  const storage = await openTestStorage();
  const settings = await SettingsStore.open({ db: storage.db, station: storage.station, log: o.log, check: o.check });
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: o.log ?? (() => {}), mode: "production", storage, settings, ...(o.controller || {}) } as never);
  const fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud: AUD, fetch, now: () => ADMIN_NOW });
  const guard = createAdminGuard({ mode: "production", verifier, storage, publicOrigin: "https://fm.example.com", rateLimit: { perMinute: 600, changesPerMinute: 60 }, now: () => ADMIN_NOW });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard, ...(o.extraState ? { extraState: o.extraState } : {}) } as never);
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const request = (method: string, url: string, body?: unknown, email = "dilo@example.com") =>
    new Promise<{ status: number; body: string; json: any }>((resolve) => {
      const headers = { "cf-access-jwt-assertion": sign(email), "cf-connecting-ip": "203.0.113.5", "cf-ray": "abc", "content-type": "application/json", origin: "https://fm.example.com" };
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => {
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode || 0, body: text, json });
        });
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  return {
    storage,
    settings,
    controller,
    request,
    post: (body: unknown, email?: string) => request("POST", "/api/settings", body, email),
    close: async () => {
      control.close();
      controller.close();
      await settings.flush();
    },
  };
}
