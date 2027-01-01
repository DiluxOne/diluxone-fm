// Boots the whole radio for a spec: the scene server, the round controller and the control center, in production
// mode (npm run control) wired to the fake YouTube, or in development mode (npm run dev). The brain is the fake
// `claude` in e2e/bin unless FM_E2E_REAL_BRAIN=1. Everything listens on 127.0.0.1, on ports of its own.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { retryOnPortClash } from "./helpers/ports";

export const ROOT = path.join(__dirname, "..");
export const REAL_BRAIN = process.env.FM_E2E_REAL_BRAIN === "1";
// The fake credentials the stack runs with: none of them may ever show in its log (e2e/production.spec.ts).
export const FAKE_SECRETS = { ANTHROPIC_API_KEY: "e2e-fake-key-never-sent", YT_CLIENT_SECRET: "fake-secret", YT_REFRESH_TOKEN: "fake-refresh" };
const BIN = path.join(ROOT, "e2e", "bin");

export type Mode = "production" | "development";
export type BrainMode = "ok" | "fail" | "usage-limit";

const DEFAULT_SETTINGS = {
  version: 1,
  brain: { enabled: true, schedule: { enabled: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "18:00", to: "24:00" }] }, override: null },
  // Passes only when a test asks for one (POST /api/round-now): the timers are as far away as they go.
  rounds: { repliesPerDay: 300 },
  blocks: { blockMinutes: 120, passMinutes: 30, closeMinutes: 5 },
  onScreen: { greetings: true, kind: true, dedications: false },
  moderation: { blockedAuthors: [], blockedChannels: [], blockedWords: [] },
  // The vote announcements (#518) are off unless a spec turns them on (e2e/announcements.spec.ts): the specs that
  // count the bot's posts or chat lines expect only its replies.
  announcements: { opening: { enabled: false }, reminder: { enabled: false }, result: { enabled: false } },
  // The default split; reading's paces at 1 s, so the fake's 200 ms interval rules and the stream always costs less
  // than the list (#513): a long spec's chat is never slowed to the real 20 s or 90 s.
  youtube: { marginUnits: 1_000, messagesUnits: 3_000, activeSeconds: 1, quietSeconds: 1, emptySeconds: 1 },
};

// Free ports from the OS: several CI jobs share one runner machine, and fixed ports made their stacks collide.
async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  })));
  const ports = servers.map((server) => (server.address() as net.AddressInfo).port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}

// The admin on its own (#598, e2e/helpers/admin-app.mts) in a child process: its page's address, the tokens of a
// signed-in user and of a station, and its database's URL.
export type AdminProcess = { url: string; linkUrl: string; databaseUrl: string; station: string; userToken: string; stationToken: string; logs: string[]; stop(): Promise<void> };
export async function startAdminProcess(): Promise<AdminProcess> {
  try {
    return await bootAdmin();
  } catch (err) {
    if (!(err instanceof StartError) || !retryOnPortClash(err.logs)) throw err;
    return bootAdmin();
  }
}

async function bootAdmin(): Promise<AdminProcess> {
  const [port] = await freePorts(1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diluxone-e2e-admin-"));
  const infoFile = path.join(dir, "info.json");
  const env: Record<string, string | undefined> = { ...process.env, FM_E2E_ADMIN_PORT: String(port) };
  delete env.FM_MODE;
  const logs: string[] = [];
  const child = spawn(process.execPath, ["e2e/helpers/admin-app.mts", infoFile], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const keep = (d: Buffer) => logs.push(...d.toString().split("\n").filter(Boolean));
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  const stop = async () => {
    await stopChildren([child]);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    await until(() => fs.existsSync(infoFile), 30_000);
  } catch (err) {
    await stop();
    throw new StartError(`${(err as Error).message} waiting for the admin\n${logs.slice(-40).join("\n")}`, logs);
  }
  return { ...JSON.parse(fs.readFileSync(infoFile, "utf8")), logs, stop };
}

export type Stack = Awaited<ReturnType<typeof bootStack>>;

// `seed` writes into the data directory before anything starts (what a radio that ran before left behind); `extraEnv`
// adds to the control center's environment (in either mode), from the stack's ports (e.g. the home target's public
// scene addresses, or the local public site the development radio pushes its feed to, #463).
// Several workers start stacks at once: a start that lost one of its ports to another worker (EADDRINUSE in its
// output) is retried once with fresh ports, after killing what it started.
// Where a stack's records database writes its URL: next to its data folder, never inside it.
export function databaseUrlFile(dataDir: string): string {
  return `${dataDir}.db-url`;
}

export async function startStack(mode: Mode, settings: Record<string, unknown> = {}, seed?: (dataDir: string) => void, extraEnv?: (ports: Record<string, number>) => Record<string, string>) {
  try {
    return await bootStack(mode, settings, seed, extraEnv);
  } catch (err) {
    if (!(err instanceof StartError) || !retryOnPortClash(err.logs)) throw err;
    return bootStack(mode, settings, seed, extraEnv);
  }
}

// A stack that did not come up: what it logged, to decide whether a retry can help.
class StartError extends Error {
  logs: string[];
  constructor(message: string, logs: string[]) {
    super(message);
    this.logs = logs;
  }
}

async function bootStack(mode: Mode, settings: Record<string, unknown>, seed?: (dataDir: string) => void, extraEnv?: (ports: Record<string, number>) => Record<string, string>) {
  const free = await freePorts(5);
  const ports = { scene: free[0], ws: free[1], control: free[2], youtube: free[3], grpc: free[4] };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `diluxone-e2e-${mode}-`));
  // The machine's runtime folder (#504, the watchdog's trigger files), apart from the data volume.
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), `diluxone-e2e-run-${mode}-`));
  const brainDir = path.join(dataDir, "fake-claude");
  fs.mkdirSync(brainDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ ...DEFAULT_SETTINGS, ...settings }));
  const logs: string[] = [];
  const children: ChildProcess[] = [];

  function run(name: string, args: string[], env: Record<string, string>) {
    // Each entry point picks its own mode; an inherited FM_MODE would make one of them refuse to start.
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    delete merged.FM_MODE;
    // Its own process group: stopping it also stops what it spawned (npm run control starts the scene server).
    const child = spawn(process.execPath, args, { cwd: ROOT, env: merged, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const keep = (d: Buffer) => logs.push(...d.toString().split("\n").filter(Boolean).map((l) => `[${name}] ${l}`));
    child.stdout!.on("data", keep);
    child.stderr!.on("data", keep);
    children.push(child);
    return child;
  }

  // The records (#594): a throwaway PostgreSQL of this stack's own, up before the seed, which writes into it
  // (e2e/helpers/records.mts finds it by the data folder: databaseUrlFile).
  const urlFile = databaseUrlFile(dataDir);
  run("db", ["e2e/helpers/db-server.mts", urlFile], {});
  for (let i = 0; !fs.existsSync(urlFile); i++) {
    if (i > 300) throw new StartError(`the records' database did not start\n${logs.slice(-20).join("\n")}`, [...logs]);
    await new Promise((r) => setTimeout(r, 100));
  }
  const databaseEnv = { FM_DATABASE_URL: fs.readFileSync(urlFile, "utf8"), FM_DATABASE_POOL_MAX: "1" };
  seed?.(dataDir);
  // A library seeded as library.json and bucket folders moves to the records and flat <sha256>.mp3 files before the
  // radio starts, as infra/provision.sh runs npm run library:migrate (#596).
  if (fs.existsSync(path.join(dataDir, "library", "library.json"))) execFileSync(process.execPath, ["e2e/helpers/library-seed.mts", "migrate", dataDir], { cwd: ROOT, stdio: "pipe" });

  // The fake CLI is spawned like the real one; production's API billing needs a key, which only the fake sees.
  // A process that does not come up fails the spec with its own output, not just a timeout.
  const started = (url: string) =>
    waitFor(url).catch((err: Error) => {
      for (const child of children) killGroup(child, "SIGKILL");
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(databaseUrlFile(dataDir), { force: true });
      fs.rmSync(runDir, { recursive: true, force: true });
      throw new StartError(`${err.message} waiting for ${url}\n${logs.slice(-40).join("\n")}`, [...logs]);
    });

  const brainEnv: Record<string, string> = REAL_BRAIN
    ? {}
    : { PATH: `${BIN}${path.delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: brainDir, ANTHROPIC_API_KEY: FAKE_SECRETS.ANTHROPIC_API_KEY };
  const env: Record<string, string> = {
    FM_SCENE_PORT: String(ports.scene),
    FM_WS_PORT: String(ports.ws),
    FM_DATA_DIR: dataDir,
    FM_RUN_DIR: runDir,
    ...databaseEnv,
    // A fixed breezy reading from the fake: real Mar de Ajó wind would cap the waves a test expects.
    FM_WEATHER_API_BASE: `http://127.0.0.1:${ports.youtube}/v1/forecast`,
    // NOAA's lightning mapper, asked only in a storm (#634): the fake's, never the real bucket.
    FM_GLM_BASE: `http://127.0.0.1:${ports.youtube}/glm`,
    // The measured sun (#659), asked with each reading: the fake's, an empty series unless the scenario has a
    // radiation of its own (#660), never the real satellite.
    FM_SATELLITE_API_BASE: `http://127.0.0.1:${ports.youtube}/v1/archive`,
    ...brainEnv,
  };

  // Both modes read the fake's weather; only production reads its YouTube.
  run("youtube", ["tests/fake-youtube/server.mjs", "--port", String(ports.youtube), "--grpc-port", String(ports.grpc), "--polling", "200"], {});
  await started(`http://127.0.0.1:${ports.youtube}/__fake/stats`);
  if (mode === "production") {
    run("control", ["controller/control.ts"], {
      ...env,
      FM_CONTROL_PORT: String(ports.control),
      // No Cloudflare Access here: the tests come in through the audited emergency door (loopback, no CF headers),
      // open for the next hour.
      FM_ALLOW_LOCAL_UNTIL: new Date(Date.now() + 3_600_000).toISOString(),
      YT_CLIENT_ID: "fake-client",
      YT_CLIENT_SECRET: FAKE_SECRETS.YT_CLIENT_SECRET,
      YT_REFRESH_TOKEN: FAKE_SECRETS.YT_REFRESH_TOKEN,
      YT_QUOTA_PER_DAY: "100000000", // polling follows the fake's 200 ms, not the daily pacing
      FM_YOUTUBE_API_BASE: `http://127.0.0.1:${ports.youtube}/youtube/v3`,
      FM_YOUTUBE_TOKEN_URL: `http://127.0.0.1:${ports.youtube}/token`,
      // Read with liveChatMessages.streamList, as in production, against the fake's gRPC server.
      FM_YOUTUBE_GRPC_TARGET: `127.0.0.1:${ports.grpc}`,
      FM_YOUTUBE_GRPC_INSECURE: "1",
      ...(extraEnv?.(ports) ?? {}),
    });
  } else {
    run("dev", ["controller/simulate.ts"], { ...env, FM_SIM_PORT: String(ports.control), FM_PASS_MINUTES: "30", FM_SIM_RATE_PER_MINUTE: "100000", ...(extraEnv?.(ports) ?? {}) });
  }
  const controlUrl = `http://127.0.0.1:${ports.control}`;
  await started(`${controlUrl}/api/config`);
  // The control server starts the scene server; on a cold runner it can answer before the scene does.
  await started(`http://127.0.0.1:${ports.scene}/`);

  const youtube = `http://127.0.0.1:${ports.youtube}/__fake`;
  async function api(method: string, url: string, body?: unknown) {
    const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  const stack = {
    mode,
    ports,
    dataDir,
    // FM_RUN_DIR: the watchdog's trigger files and infra/deploy.sh's status (#584).
    runDir,
    controlUrl,
    // The scene as the VM's Chromium opens it, pointed at this stack's WebSocket.
    sceneUrl: `http://127.0.0.1:${ports.scene}/?ws=${encodeURIComponent(`ws://127.0.0.1:${ports.ws}`)}`,
    logs,
    get: (p: string) => api("GET", `${controlUrl}${p}`),
    // A settings save carries the revision it read (#597): one with no `rev` reads the current one first.
    post: async (p: string, body?: unknown) => {
      const value = (body ?? {}) as Record<string, unknown>;
      const needsRev = p === "/api/settings" && typeof value === "object" && !Array.isArray(value) && !("rev" in value);
      const sent = needsRev ? { ...value, rev: (await api("GET", `${controlUrl}/api/config`)).data.rev } : value;
      return api("POST", `${controlUrl}${p}`, sent);
    },
    config: async () => (await api("GET", `${controlUrl}/api/config`)).data,

    // The first event of the control center's stream: chat history, round reports, activity and state.
    async hello(): Promise<any> {
      const controller = new AbortController();
      const res = await fetch(`${controlUrl}/api/events`, { signal: controller.signal });
      const reader = res.body!.getReader();
      let text = "";
      while (!text.includes("\n\n")) {
        const { value, done } = await reader.read();
        if (done) break;
        text += Buffer.from(value!).toString();
      }
      controller.abort();
      const data = text.split("\n").find((l) => l.startsWith("data: "))!;
      return JSON.parse(data.slice(6));
    },

    // Ends the block now (development only): the music the vote chose goes on air.
    async endBlock(): Promise<void> {
      await stack.post("/api/block-now");
    },

    // Runs a pass now and returns its report.
    async round(): Promise<any> {
      const before = (await stack.hello()).reports.length;
      await stack.post("/api/round-now");
      let reports: any[] = [];
      await until(async () => (reports = (await stack.hello()).reports).length > before, REAL_BRAIN ? 90_000 : 15_000);
      return reports.at(-1);
    },

    // Viewers writing: in production through the fake YouTube (and read back by the controller), in development
    // through the dev center's emulated chat.
    async chat(messages: { author: string; text: string }[]) {
      if (mode === "production") {
        // On a busy runner the controller can still be connecting to the live chat when a spec starts writing.
        await until(async () => (await stack.config()).youtube?.state === "live", 30_000);
        const before = (await stack.config()).youtube?.received ?? 0;
        await api("POST", `${youtube}/messages`, { messages });
        await until(async () => ((await stack.config()).youtube?.received ?? 0) >= before + messages.length);
      } else {
        for (const m of messages) await stack.post("/api/messages", m);
      }
    },
    youtube: {
      posts: async () => (await api("GET", `${youtube}/posts`)).data as { text: string; author: string }[],
      stats: async () => (await api("GET", `${youtube}/stats`)).data,
      // The fake's weather (#634, #660): "default", "2026-12-25-storm", "2026-12-25-showers" or "2026-12-29-storm".
      weather: (scenario: string) => api("POST", `${youtube}/weather`, { scenario }),
      fail: (mode: string, times = 1, on?: string) => api("POST", `${youtube}/fail`, { mode, times, on }),
      dropStreams: () => api("POST", `${youtube}/drop-streams`),
      revokeTokens: () => api("POST", `${youtube}/revoke-tokens`),
      endBroadcast: () => api("POST", `${youtube}/end-broadcast`),
      startBroadcast: () => api("POST", `${youtube}/start-broadcast`),
    },

    // The fake brain: what it answers, and every round input it received (the composer's calls are left out).
    brain: {
      set(m: BrainMode) {
        fs.writeFileSync(path.join(brainDir, "mode"), m);
      },
      calls(): any[] {
        const file = path.join(brainDir, "calls.jsonl");
        const all = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).input) : [];
        return all.filter((input) => Array.isArray(input?.messages));
      },
    },

    async stop() {
      await stopChildren(children);
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(databaseUrlFile(dataDir), { force: true });
      fs.rmSync(runDir, { recursive: true, force: true });
    },
  };
  return stack;
}

async function stopChildren(children: ChildProcess[]) {
  for (const child of [...children].reverse()) killGroup(child, "SIGTERM");
  // Each process exits on SIGTERM; with NODE_V8_COVERAGE set it writes its coverage on the way out, so wait for
  // it (up to a few seconds) before forcing it.
  const exited = (c: ChildProcess) => (c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise((r) => c.once("exit", r)));
  await Promise.race([Promise.all(children.map(exited)), new Promise((r) => setTimeout(r, process.env.NODE_V8_COVERAGE ? 5000 : 300))]);
  for (const child of children) killGroup(child, "SIGKILL");
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    if (child.pid) process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

export async function until(check: () => boolean | Promise<boolean>, ms = 10_000, every = 100) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms`);
    await new Promise((r) => setTimeout(r, every));
  }
}

async function waitFor(url: string, ms = 20_000) {
  await until(async () => {
    try {
      return (await fetch(url)).ok;
    } catch {
      return false;
    }
  }, ms);
}
