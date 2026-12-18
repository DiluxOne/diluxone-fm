// The container's init (#505, infra/README.md "Container"): starts the processes the systemd units run on a host, in
// their order, each once the one before is ready (the X socket, the Pulse socket, the scene's and the controller's
// ports), and brings back any that exits 5 s later, like Restart=always with RestartSec=5. Its log lines name a
// process and what happened to it; it never prints the environment.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { APP_DIR, START_ORDER, processTable, type ProcessName, type ProcessTable, type Readiness } from "./processes.ts";

export const RESTART_MS = 5_000;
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
    child.once("error", (err) => log("spawn_failed", { process: name, reason: (err as NodeJS.ErrnoException).code || "error" }));
    child.once("exit", (code, signal) => {
      if (slot.child === child) slot.child = null;
      log("exit", { process: name, code, signal });
      if (closing || slot.stopping) return;
      slot.timer = setTimeout(() => launch(name), o.restartMs ?? RESTART_MS);
    });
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
    if (child && child.exitCode === null && child.signalCode === null) {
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

export async function main(env: Record<string, string | undefined> = process.env) {
  const runDir = env.FM_RUN_DIR || "/run/diluxone";
  fs.mkdirSync(runDir, { recursive: true, mode: 0o750 });
  const supervisor = createSupervisor(processTable(env));
  const shutdown = async (signal: string) => {
    log("shutdown", { signal });
    await supervisor.stop();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  await supervisor.start();
  log("started");
}

if (import.meta.main) await main();
