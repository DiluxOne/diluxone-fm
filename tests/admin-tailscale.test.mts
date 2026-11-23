// The admin guard's second identity source: Tailscale on the home target (#325). `tailscale serve` in HTTPS mode on
// the same machine forwards a tailnet request to 127.0.0.1 with Tailscale-User-Login; the guard trusts that header
// only from a loopback peer with no sign of Cloudflare, and only for a login in FM_TS_ALLOWED_LOGINS.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { adminIdentityFromEnv, createAdminGuard, type AdminGuardOptions } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { Storage } from "../controller/storage.ts";
import { UsageLog } from "../controller/usage.ts";

const NOW = Date.parse("2026-11-23T21:00:00-03:00");
const ORIGIN = "https://home.tail1234.ts.net:8443";
const TAILSCALE = { kind: "tailscale" as const, allowedLogins: ["dilo@example.com", "pablo@github"] };

// A production control server on 127.0.0.1 with a guard in the given identity mode, a real controller and
// in-memory storage.
async function production(guardOptions: Partial<AdminGuardOptions> = {}) {
  const storage = Storage.open(":memory:");
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", storage });
  const guard = createAdminGuard({ mode: "production", storage, publicOrigin: ORIGIN, now: () => NOW, identity: TAILSCALE, ...guardOptions });
  const control = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const request = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text }));
      });
      req.end(body);
    });
  return {
    storage,
    request,
    close() {
      control.close();
      controller.close();
    },
  };
}

test("C1: Tailscale mode: an allowed login from loopback gets in, and its changes are audited with that login", async () => {
  const p = await production();
  try {
    const ok = await p.request("GET", "/api/config", { "tailscale-user-login": "dilo@example.com" });
    assert.equal(ok.status, 200);
    // The allow-list compares case-insensitively.
    assert.equal((await p.request("GET", "/api/config", { "tailscale-user-login": "Pablo@GitHub" })).status, 200);

    const json = { "tailscale-user-login": "dilo@example.com", "content-type": "application/json", origin: ORIGIN };
    const changed = await p.request("POST", "/api/settings", json, JSON.stringify({ blocks: { blockMinutes: 45 } }));
    assert.equal(changed.status, 200);
    assert.equal(JSON.parse(changed.body).settings.blocks.blockMinutes, 45);

    const audit = p.storage.auditPage({}, NOW).items;
    const settings = audit.find((a) => a.action === "settings.update")!;
    assert.equal(settings.actor, "dilo@example.com");
    assert.equal(settings.ip, "127.0.0.1");
    // The first request of the day is the login, audited once, with its security event.
    assert.equal(audit.filter((a) => a.action === "login" && a.actor === "dilo@example.com").length, 1);
    assert.equal(p.storage.security.page({ type: "admin_login" }, NOW).total, 2);

    // CSRF still holds: a change from another origin is refused even with a good login.
    const evil = await p.request("POST", "/api/settings", { ...json, origin: "https://evil.example" }, "{}");
    assert.equal(evil.status, 403);
  } finally {
    p.close();
  }
});
