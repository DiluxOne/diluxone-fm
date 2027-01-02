// The container's init (#505, infra/README.md "Container"): starts the processes the systemd units run on a host, in
// their order, each once the one before is ready (the X socket, the Pulse socket, the scene's and the controller's
// ports), and brings back any that exits 5 s later, like Restart=always with RestartSec=5. It is the on-air
// watchdog's path units too: a change of FM_RUN_DIR/<station>/<step>-restart's mtime (PathModified, #599) restarts that step's fixed
// processes (STEP_PROCESSES), at most 2 times per step every 15 minutes (StartLimitBurst); the file's content is
// never read. In production it starts nothing without one complete admin identity source (requireAdminIdentity), or the
// address of an admin that runs on its own (#598, FM_ADMIN_URL: this station then serves no control center), nor
// without a database the controller could open (#594: the records live in PostgreSQL). Its log lines name a process or a step and what happened; it never prints the environment.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { RESTART_STEPS, type RestartStep } from "../../controller/music-health.ts";
import { requireAdminIdentity } from "../../controller/admin-guard.ts";
import { adminLinkFromEnv } from "../../controller/station-link.ts";
import { modeFrom } from "../../controller/mode.ts";
import { restartFiles, stationRunDir } from "../../controller/paths.ts";
import { databaseConfigured, databaseTarget } from "../../controller/store/connect.ts";
import { APP_DIR, START_ORDER, STEP_PROCESSES, processTable, type ProcessName, type ProcessTable, type Readiness } from "./processes.ts";

export const RESTART_MS = 5_000;
export const STEP_WINDOW_MS = 15 * 60_000; // StartLimitIntervalSec=900
export const STEP_BURST = 2; // StartLimitBurst=2
const POLL_MS = 1_000; // how often the trigger files are looked at
const READY_MS = 30_000; // how long a process may take to be ready before the next starts anyway
const STOP_MS = 10_000; // how long a process gets to end on SIGTERM before SIGKILL

type Slot = { child: ChildProcess | null; stopping: boolean; timer: NodeJS.Timeout | null };

export type Supervisor = {
  start(): Promise<void>;
  restart(names: readonly ProcessName[]): Promise<void>;
  stop(): Promise<void>;
};

export function log(event: string, details: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ supervisor: event, at: new Date().toISOString(), ...details }));
}

function isReady(ready: Readiness): Promise<boolean> {
  if ("socket" in ready) return Promise.resolve(fs.existsSync(ready.socket));
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: ready.port });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}

export function createSupervisor(table: ProcessTable, o: { restartMs?: number; readyMs?: number } = {}): Supervisor {
  const slots = Object.fromEntries(START_ORDER.map((name) => [name, { child: null, stopping: false, timer: null }])) as Record<ProcessName, Slot>;
  let closing = false;

  function launch(name: ProcessName) {
    const spec = table[name];
    const slot = slots[name];
    slot.timer = null;
    try {
      spec.prepare?.();
    } catch (err) {
      log("prepare_failed", { process: name, reason: (err as NodeJS.ErrnoException).code || "error" });
    }
    const child = spawn(spec.command, spec.args, { cwd: APP_DIR, env: spec.env, stdio: ["ignore", "inherit", "inherit"] });
    slot.child = child;
    log("start", { process: name, pid: child.pid ?? null });
    let ended = false;
    const end = (details: Record<string, unknown>) => {
      if (ended) return;
      ended = true;
      if (slot.child === child) slot.child = null;
      log("exit", { process: name, ...details });
      if (closing || slot.stopping) return;
      slot.timer = setTimeout(() => launch(name), o.restartMs ?? RESTART_MS);
    };
    // A command that cannot start (missing, not executable) may never emit "exit": it ends here, and comes back
    // 5 s later like any other.
    child.once("error", (err) => {
      log("spawn_failed", { process: name, reason: (err as NodeJS.ErrnoException).code || "error" });
      if (child.pid === undefined) end({ code: null, signal: null });
    });
    child.once("exit", (code, signal) => end({ code, signal }));
  }

  async function waitReady(name: ProcessName) {
    const ready = table[name].ready;
    if (!ready) return;
    const until = Date.now() + (o.readyMs ?? READY_MS);
    while (Date.now() < until) {
      if (await isReady(ready)) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    log("not_ready", { process: name });
  }

  async function halt(name: ProcessName) {
    const slot = slots[name];
    slot.stopping = true;
    if (slot.timer) clearTimeout(slot.timer), (slot.timer = null);
    const child = slot.child;
    if (child && child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      const late = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
      await exited;
      clearTimeout(late);
    }
    slot.child = null;
    slot.stopping = false;
  }

  // Like `systemctl restart a b c`: all stopped (the last first), then started again in the units' order.
  async function restart(names: readonly ProcessName[]) {
    const order = START_ORDER.filter((n) => names.includes(n));
    for (const name of [...order].reverse()) await halt(name);
    for (const name of order) {
      if (closing) return;
      launch(name);
      await waitReady(name);
    }
  }

  return {
    async start() {
      for (const name of START_ORDER) {
        if (closing) return;
        launch(name);
        await waitReady(name);
      }
    },
    restart,
    async stop() {
      closing = true;
      for (const name of [...START_ORDER].reverse()) {
        slots[name].stopping = true;
        await halt(name);
      }
    },
  };
}

function mtime(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

// Watches each step's trigger file (FM_RUN_DIR/<station>/<step>-restart, controller/paths.ts restartFiles): a new mtime, once it holds for a poll, asks for that step, run one at a time, each step at most
// STEP_BURST times in STEP_WINDOW_MS. A file there before the watch starts is no request.
export function watchTriggers(files: Record<RestartStep, string>, run: (step: RestartStep) => Promise<void>, o: { pollMs?: number; now?: () => number } = {}): { stop(): void } {
  const now = o.now || Date.now;
  const seen = Object.fromEntries(RESTART_STEPS.map((step) => [step, mtime(files[step])])) as Record<RestartStep, number | null>;
  const moving: Record<RestartStep, number | null> = { browser: null, audio: null, stack: null };
  const done: Record<RestartStep, number[]> = { browser: [], audio: [], stack: [] };
  let queue = Promise.resolve();
  const timer = setInterval(() => {
    for (const step of RESTART_STEPS) {
      const m = mtime(files[step]);
      if (m === null || m === seen[step]) continue;
      // One write can move the mtime twice (a shell truncates, then writes): a new mtime counts once it holds
      // for one poll, so a single request is a single restart.
      if (m !== moving[step]) {
        moving[step] = m;
        continue;
      }
      seen[step] = m;
      const at = now();
      done[step] = done[step].filter((t) => at - t < STEP_WINDOW_MS);
      if (done[step].length >= STEP_BURST) {
        log("restart_refused", { step, reason: `${STEP_BURST} restarts in 15 minutes` });
        continue;
      }
      done[step].push(at);
      log("restart", { step, processes: STEP_PROCESSES[step] });
      queue = queue.then(() => run(step)).catch(() => {});
    }
  }, o.pollMs ?? POLL_MS);
  return { stop: () => clearInterval(timer) };
}

// FM_SUPERVISOR_TABLE (tests only): a JSON file whose { command, args } replace each process's, with no readiness
// to wait for and nothing to prepare. Refused in production.
function testTable(file: string, table: ProcessTable): ProcessTable {
  const fakes = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { command: string; args: string[] }>;
  return Object.fromEntries(START_ORDER.map((name) => [name, { command: fakes[name].command, args: fakes[name].args, env: table[name].env }])) as ProcessTable;
}

// The records' database (#594): FM_DATABASE_URL (a postgres:// URL) or FM_DATABASE_AUTH=entra with its variables, as
// the controller reads them. Throws with a reason that names variables, never the URL or its password.
export function requireDatabase(env: Record<string, string | undefined>): void {
  if (!databaseConfigured(env)) throw new Error("no database: set FM_DATABASE_URL (a postgres:// URL) or FM_DATABASE_AUTH=entra");
  databaseTarget(env);
}

export async function main(env: Record<string, string | undefined> = process.env) {
  const production = modeFrom(env) === "production";
  // Production starts only with one complete admin identity source: the image never runs a control center nobody
  // can reach, or one anyone could. A station whose admin is elsewhere serves none, so it needs the admin's address
  // instead. The reason names variables only.
  if (production) {
    try {
      if (!adminLinkFromEnv(env)) requireAdminIdentity(env);
    } catch (err) {
      console.error(`${(err as Error).message}: the container refuses to start`);
      process.exit(1);
    }
  }
  if (env.FM_SUPERVISOR_TABLE && production) {
    console.error("FM_SUPERVISOR_TABLE is for the tests only: the supervisor refuses to start with it in production");
    process.exit(1);
  }
  if (production) {
    try {
      requireDatabase(env);
    } catch (err) {
      console.error(`${(err as Error).message}: the container refuses to start`);
      process.exit(1);
    }
  }
  let real: ProcessTable;
  try {
    real = processTable(env);
  } catch (err) {
    console.error(`${(err as Error).message}: the container refuses to start`);
    process.exit(1);
  }
  // The station's run folder (FM_RUN_DIR/<station>/): its trigger files and stream.json, as tmpfiles.d makes it on a host.
  fs.mkdirSync(stationRunDir(env), { recursive: true, mode: 0o750 });
  const supervisor = createSupervisor(env.FM_SUPERVISOR_TABLE ? testTable(env.FM_SUPERVISOR_TABLE, real) : real);
  const triggers = watchTriggers(restartFiles(env), (step) => supervisor.restart(STEP_PROCESSES[step]));
  const shutdown = async (signal: string) => {
    log("shutdown", { signal });
    triggers.stop();
    await supervisor.stop();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  await supervisor.start();
  log("started");
}

if (import.meta.main) await main();
