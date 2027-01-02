import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { modeFrom, requireMode } from "../controller/mode.ts";
import { sceneEnv } from "../controller/scene-env.ts";
import { loadEnvLocal } from "../controller/env-local.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { startControlServer } from "../controller/control-server.ts";
import { UsageLog } from "../controller/usage.ts";

const ROOT = path.join(import.meta.dirname, "..");

test("production is the default: only FM_MODE=development opts into emulation", () => {
  assert.equal(modeFrom({}), "production");
  assert.equal(modeFrom({ FM_MODE: "" }), "production");
  assert.equal(modeFrom({ FM_MODE: "dev" }), "production");
  assert.equal(modeFrom({ FM_MODE: "DEVELOPMENT" }), "production");
  assert.equal(modeFrom({ FM_MODE: "production" }), "production");
  assert.equal(modeFrom({ FM_MODE: "development" }), "development");
});

test("each entry point refuses the other mode", () => {
  assert.equal(requireMode("development", {}), "development");
  assert.equal(requireMode("development", { FM_MODE: "development" }), "development");
  assert.throws(() => requireMode("development", { FM_MODE: "production" }), /FM_MODE=production/);
  assert.equal(requireMode("production", {}), "production");
  assert.throws(() => requireMode("production", { FM_MODE: "development" }), /FM_MODE=development/);
});

test("npm run dev refuses to start when the environment says production, and control refuses development", () => {
  const dev = spawnSync(process.execPath, [path.join(ROOT, "controller/simulate.ts")], { env: { ...process.env, FM_MODE: "production" }, encoding: "utf8", timeout: 15000 });
  assert.notEqual(dev.status, 0);
  assert.match(dev.stderr, /FM_MODE=production/);
  const control = spawnSync(process.execPath, [path.join(ROOT, "controller/control.ts")], { env: { ...process.env, FM_MODE: "development" }, encoding: "utf8", timeout: 15000 });
  assert.notEqual(control.status, 0);
  assert.match(control.stderr, /FM_MODE=development/);
  // The admin on its own (#598) is production's too.
  const admin = spawnSync(process.execPath, [path.join(ROOT, "controller/admin-server.ts")], { env: { ...process.env, FM_MODE: "development" }, encoding: "utf8", timeout: 15000 });
  assert.notEqual(admin.status, 0);
  assert.match(admin.stderr, /FM_MODE=development/);
});

test("the scene server is spawned with PATH and its port only, never a secret", () => {
  const parent = {
    PATH: process.env.PATH,
    HOME: "/home/someone",
    FM_MODE: "production",
    ANTHROPIC_API_KEY: "sk-ant-secret",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth-secret",
    YT_CLIENT_ID: "id",
    YT_CLIENT_SECRET: "secret",
    YT_REFRESH_TOKEN: "refresh",
  };
  const env = sceneEnv(parent, 8080);
  assert.deepEqual(env, { PATH: process.env.PATH, FM_SCENE_PORT: "8080" });
  assert.deepEqual(sceneEnv({}, 1), { FM_SCENE_PORT: "1" });
  // The scene's public socket on the home target is not a secret: it goes through, for the scene's CSP (C1).
  assert.deepEqual(sceneEnv({ ...parent, FM_SCENE_PUBLIC_WS: "wss://home.ts.net:8445" }, 8080), { PATH: process.env.PATH, FM_SCENE_PORT: "8080", FM_SCENE_PUBLIC_WS: "wss://home.ts.net:8445" });

  // A real child spawned with it sees none of the secrets.
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(JSON.stringify(Object.keys(process.env)))"], { env, encoding: "utf8", timeout: 15000 });
  assert.equal(child.status, 0, child.stderr);
  const keys: string[] = JSON.parse(child.stdout);
  assert.ok(keys.includes("FM_SCENE_PORT"));
  for (const key of keys) {
    assert.ok(!["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"].includes(key) && !key.startsWith("YT_"), key);
  }

  // Both entry points spawn the scene with sceneEnv, never with a copy of their own environment.
  for (const file of ["controller/control.ts", "controller/simulate.ts"]) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const call = /spawn\(process\.execPath, \[path\.join\(ROOT, "scripts\/serve-scene\.js"\)\],\s*\{([^}]*)\}/.exec(source);
    assert.ok(call, file);
    assert.match(call[1], /env: sceneEnv\(env, scenePort\)/, file);
    assert.doesNotMatch(source, /\.\.\.env\b/, file);
  }
});

const envLocalDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "envlocal-mode-"));
  fs.writeFileSync(path.join(dir, ".env.local"), 'ANTHROPIC_API_KEY="sk-ant-local"\nYT_REFRESH_TOKEN=local\n');
  return dir;
};

test("production never loads .env.local, and the control entry point says production", () => {
  const env: Record<string, string | undefined> = { FM_MODE: "production" };
  assert.deepEqual(loadEnvLocal(envLocalDir(), env, "production"), []);
  assert.deepEqual(env, { FM_MODE: "production" });
  const source = fs.readFileSync(path.join(ROOT, "controller/control.ts"), "utf8");
  assert.match(source, /loadEnvLocal\(.*, "production"\);/);
  assert.doesNotMatch(source, /"development"\)/);
});

test("development loads .env.local as before, never over the environment, and the dev entry point says development", () => {
  const env: Record<string, string | undefined> = { YT_REFRESH_TOKEN: "shell" };
  assert.deepEqual(loadEnvLocal(envLocalDir(), env, "development"), ["ANTHROPIC_API_KEY"]);
  assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-local");
  assert.equal(env.YT_REFRESH_TOKEN, "shell");
  const source = fs.readFileSync(path.join(ROOT, "controller/simulate.ts"), "utf8");
  assert.match(source, /loadEnvLocal\(.*, "development"\);/);
});

const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
const settle = () => new Promise((r) => setTimeout(r, 80));

test("in production the controller says so, sends no dev commands and ignores the scene's reports", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production" });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(String(d))));
    await new Promise((r) => ws.on("open", r));
    await settle();
    assert.deepEqual(got[0], { type: "hello", mode: "production" });

    assert.throws(() => controller.sendToScene({ type: "dev", command: "life", kind: "dog" }), /production/);
    assert.throws(() => controller.reset(), /production/);
    assert.throws(() => controller.setWeather({ temperature: 30, description: "despejado" }), /production/);
    assert.throws(() => controller.addVisit("greet", "Rogelio"), /production/);
    await settle();
    assert.ok(!got.some((m) => m.type === "dev"), "no dev command reached the scene");

    const heard: string[] = [];
    controller.on("activity", () => heard.push("activity"));
    controller.on("scene", () => heard.push("scene"));
    ws.send(JSON.stringify({ type: "activity", kind: "dog", text: "Pasa un perro" }));
    ws.send(JSON.stringify({ type: "scene_state", estelita: { manual: true, state: "sleeping" }, music: { manual: false, genre: "lofi", vibe: "night", bpm: 70 }, clock: { forced: false, hour: null, speed: 1 }, mode: "normal" }));
    await settle();
    assert.deepEqual(heard, []);
    ws.close();
  } finally {
    controller.close();
  }
});

test("in development the hello says development", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "development" });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(String(d))));
    await new Promise((r) => ws.on("open", r));
    await settle();
    assert.deepEqual(got[0], { type: "hello", mode: "development" });
    ws.close();
  } finally {
    controller.close();
  }
});

test("the production control server has none of the emulation routes", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production" });
  // The emergency door lets a test from loopback in, as an SSH tunnel would.
  const guard = createAdminGuard({ mode: "production", localUntil: Date.now() + 3_600_000 });
  const server = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), guard });
  await new Promise((r) => server.server.once("listening", r));
  const post = (route: string) =>
    new Promise<number>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: (server.server.address() as { port: number }).port, path: route, method: "POST", headers: { "content-type": "application/json" } }, (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      });
      req.end("{}");
    });
  try {
    for (const route of ["/api/dev", "/api/messages", "/api/crowd/start", "/api/crowd/stop", "/api/reset", "/api/weather", "/api/brain-down", "/api/visit"]) {
      assert.equal(await post(route), 404, route);
    }
    const config = await new Promise<any>((resolve) => http.get({ host: "127.0.0.1", port: (server.server.address() as { port: number }).port, path: "/api/config" }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve(JSON.parse(body)));
    }));
    assert.equal(config.mode, "production");
    assert.equal(config.dev, undefined);
  } finally {
    server.close();
    controller.close();
  }
});

test("the control server serves only the page's own files, and reports health for Inicio", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production" });
  const guard = createAdminGuard({ mode: "production", localUntil: Date.now() + 3_600_000 }); // the emergency door, as an SSH tunnel
  const server = startControlServer({ mode: "production", port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), chatInfo: { source: "youtube", connected: false }, guard });
  await new Promise((r) => server.server.once("listening", r));
  const get = (route: string) =>
    new Promise<{ status: number; body: string }>((resolve) => {
      http.get({ host: "127.0.0.1", port: (server.server.address() as { port: number }).port, path: route }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body }));
      });
    });
  try {
    assert.equal((await get("/")).status, 200);
    assert.equal((await get("/styles.css")).status, 200);
    assert.equal((await get("/app.js")).status, 200);
    for (const route of ["/package.json", "/../package.json", "/%2e%2e/package.json", "/controller/mode.ts", "/admin/app.js", "/.env", "/missing.js"]) {
      assert.equal((await get(route)).status, 404, route);
    }
    const config = JSON.parse((await get("/api/config")).body);
    // The kiosk's music (#347): no kiosk has reported yet; the public feed (#331) is off without its settings; with no
    // library the radio composes and says why (#569).
    assert.deepEqual(config.health, { sceneConnected: false, chat: { source: "youtube", connected: false }, music: { state: "unknown", since: null, lastRecovery: null, onAir: null, onAirSilentSince: null, lastRestart: null, lateNotes: null, render: null }, musicSource: { setting: "library", playing: "composed", title: "Estelita persigue la espuma", reason: "library_error" }, publicFeed: null, librarySync: null });
    // Each genre with its Argentine name and its mood, for the music panel.
    assert.equal(config.catalog.genreLabels.rock, "rock");
    assert.match(config.catalog.genreMoods.cuarteto, /tunga/);
    // Monitor drops the bot's every prefix, today's and the old ones (#531, LEGACY_BOT_PREFIXES).
    assert.deepEqual(config.botPrefixes, ["🤖 Dilo Radio (IA): ", "🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): "]);
  } finally {
    server.close();
    controller.close();
  }
});
