// What a production station listens on (#598): controller/control.ts itself, started as the radio's units start it with
// the admin's address set, and the listening sockets of its process and its children read from the kernel. Only the
// scene and the scene's socket, on 127.0.0.1; the control center's page is not served on any of them, and the
// emergency door opens nothing. A station with no FM_ADMIN_URL keeps its control center, on 127.0.0.1 behind its guard,
// and says so in its log; half a configuration starts neither.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { retryOnTakenPort } from "./helpers/free-ports.mjs";
import { startTestDatabaseServer } from "./helpers/pg-server.mts";

const ROOT = path.join(import.meta.dirname, "..");
type Ctx = { after(fn: () => unknown): void };

// The process and everything it started.
function family(pid: number): number[] {
  const kids = fs.readdirSync(`/proc/${pid}/task`).flatMap((t) => fs.readFileSync(`/proc/${pid}/task/${t}/children`, "utf8").split(" ").filter(Boolean).map(Number));
  return [pid, ...kids.flatMap(family)];
}
// The listening TCP sockets of those processes: the address as the kernel writes it, and the port.
function listening(pid: number): { address: string; port: number }[] {
  const inodes = new Set(family(pid).flatMap((p) => fs.readdirSync(`/proc/${p}/fd`).flatMap((fd) => {
    try {
      return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${p}/fd/${fd}`))?.[1] ?? [];
    } catch {
      return [];
    }
  })));
  return ["tcp", "tcp6"].flatMap((f) => fs.readFileSync(`/proc/net/${f}`, "utf8").trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)))
    .filter((c) => c[3] === "0A" && inodes.has(c[9]))
    .map((c) => ({ address: c[1].split(":")[0], port: parseInt(c[1].split(":")[1], 16) }));
}
const LOOPBACK = "0100007F"; // 127.0.0.1
const STARTED = /on the air|control center \(production\)/; // the last line of a start, with the admin elsewhere or here

// The process needs its ports before it starts: again on fresh ones when another test file took one meanwhile (#503).
const aStation = (t: Ctx, extra: Record<string, string>) => retryOnTakenPort((ports: number[]) => startStation(t, extra, ports), 3, 4);
async function startStation(t: Ctx, extra: Record<string, string>, [scene, ws, control, nobody]: number[]) {
  const database = await startTestDatabaseServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-station-listening-"));
  const run = path.join(dir, "run");
  fs.mkdirSync(path.join(run, "mar-de-ajo"), { recursive: true });
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH, HOME: dir, NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE, ...database.env, FM_DATA_DIR: dir, FM_RUN_DIR: run,
    FM_SCENE_PORT: String(scene), FM_WS_PORT: String(ws), FM_CONTROL_PORT: String(control),
    // Nobody answers the weather, the lightning or the sun there: nothing goes to the network.
    FM_WEATHER_API_BASE: `http://127.0.0.1:${nobody}/`, FM_GLM_BASE: `http://127.0.0.1:${nobody}/`, FM_SATELLITE_API_BASE: `http://127.0.0.1:${nobody}/`,
    ...extra,
  };
  const child: ChildProcess = spawn(process.execPath, [path.join(ROOT, "controller/control.ts")], { cwd: ROOT, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  child.stdout!.on("data", (d) => (said += d));
  child.stderr!.on("data", (d) => (said += d));
  const exited = new Promise<number | null>((r) => child.once("exit", r));
  t.after(async () => {
    child.kill("SIGTERM");
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))]);
    child.kill("SIGKILL");
    await database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const up = new Promise<void>((r) => child.stdout!.on("data", () => STARTED.test(said) && r()));
  await Promise.race([up, exited, new Promise((r) => setTimeout(r, 30_000))]);
  if (/EADDRINUSE/.test(said)) throw new Error("EADDRINUSE");
  return { child, exited, ports: { scene, ws, control, nobody }, said: () => said };
}
async function until(what: string, check: () => boolean | Promise<boolean>, said: () => string) {
  const end = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}\n${said()}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("C6: a production station with its admin elsewhere listens on 127.0.0.1 only, and serves no control page", { skip: process.platform !== "linux" && "reads /proc" }, async (t) => {
  // The door and an identity are still in its environment, as on a machine that has just moved: neither opens anything.
  const door = new Date(Date.now() + 3_600_000).toISOString();
  const s = await aStation(t, { FM_ADMIN_URL: "wss://127.0.0.1:9", FM_ADMIN_AUDIENCE: "api://dilo-admin", FM_ALLOW_LOCAL_UNTIL: door });
  await until("the station", () => /on the air/.test(s.said()), s.said);
  await until("the scene", () => listening(s.child.pid!).some((l) => l.port === s.ports.scene), s.said);

  const open = listening(s.child.pid!);
  assert.deepEqual([...new Set(open.map((l) => l.address))], [LOOPBACK], JSON.stringify(open));
  assert.deepEqual(open.map((l) => l.port).sort((a, b) => a - b), [s.ports.scene, s.ports.ws].sort((a, b) => a - b));
  await assert.rejects(fetch(`http://127.0.0.1:${s.ports.control}/`), "nothing answers where the control center was");
  for (const port of [s.ports.scene, s.ports.ws]) {
    for (const url of ["/api/config", "/api/events", "/admin.js", "/admin/index.html"]) {
      const res = await fetch(`http://127.0.0.1:${port}${url}`);
      await res.body?.cancel();
      assert.notEqual(res.status, 200, `${port}${url}`);
    }
  }
  assert.doesNotMatch(s.said(), /emergency door is open/);
});

test("C6: a station with no FM_ADMIN_URL keeps its control center, on 127.0.0.1 behind its guard, and its log says so", { skip: process.platform !== "linux" && "reads /proc" }, async (t) => {
  const s = await aStation(t, { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "someone@example.com" });
  await until("the station", () => STARTED.test(s.said()), s.said);
  await until("the three ports", () => listening(s.child.pid!).length >= 3, s.said);

  const open = listening(s.child.pid!);
  assert.deepEqual([...new Set(open.map((l) => l.address))], [LOOPBACK], JSON.stringify(open));
  assert.deepEqual(open.map((l) => l.port).sort((a, b) => a - b), [s.ports.scene, s.ports.ws, s.ports.control].sort((a, b) => a - b));
  const page = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${s.ports.control}/`, { headers });
  const stranger = await page({});
  await stranger.body?.cancel();
  assert.equal(stranger.status, 403, "its guard is today's");
  const admin = await page({ "tailscale-user-login": "someone@example.com" });
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /<html/);

  const lines = s.said().split("\n").filter((l) => /admin is still local/.test(l));
  assert.equal(lines.length, 1, s.said());
  assert.doesNotMatch(lines[0], /\d+\.\d+\.\d+\.\d+|localhost|https?:|wss?:|:\d+|@|tailscale|cloudflare|entra/i, "no address and no identity in the line");
});

// Never the control center in silence instead: with a complete identity at hand, it stops all the same.
for (const [what, half, missing] of [
  ["an address that is not wss://", { FM_ADMIN_URL: "http://admin.example.com", FM_ADMIN_AUDIENCE: "api://dilo-admin" }, /FM_ADMIN_URL must be a bare wss:\/\/ origin/],
  ["no FM_ADMIN_AUDIENCE", { FM_ADMIN_URL: "wss://admin.example.com" }, /FM_ADMIN_URL needs FM_ADMIN_AUDIENCE/],
] as [string, Record<string, string>, RegExp][]) {
  test(`C6: half a configuration of the admin (${what}) stops the station before anything listens, naming what is missing`, async (t) => {
    const s = await aStation(t, { ...half, FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "someone@example.com" });
    assert.equal(await s.exited, 1);
    assert.match(s.said(), missing);
    assert.doesNotMatch(s.said(), /control center \(production\)|admin is still local|on the air/);
    for (const port of [s.ports.scene, s.ports.ws, s.ports.control]) await assert.rejects(fetch(`http://127.0.0.1:${port}/`), "nothing was left listening");
  });
}
