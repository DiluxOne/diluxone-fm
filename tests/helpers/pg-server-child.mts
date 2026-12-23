// A PostgreSQL reachable over the wire for a test that runs a CLI script as a child process (#594): it starts
// e2e/helpers/pg-server.mts (an in-memory PGlite) on a free port and returns the env the child needs. Start one per
// test file and stop it in after(); it holds nothing once stopped.
import { spawn } from "node:child_process";
import path from "node:path";
import { retryOnTakenPort } from "./free-ports.mjs";

const SERVER = path.join(import.meta.dirname, "..", "..", "e2e", "helpers", "pg-server.mts");

export type PgServer = { url: string; env: { FM_DATABASE_URL: string; FM_DATABASE_POOL_MAX: string }; stop(): Promise<void> };

export function startPgServer(): Promise<PgServer> {
  return retryOnTakenPort(
    ([port]: number[]) =>
      new Promise<PgServer>((resolve, reject) => {
        const child = spawn(process.execPath, [SERVER, String(port)], { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        const fail = (why: string) => reject(new Error(`pg-server: ${why}\n${out}`));
        child.stdout.on("data", (d) => {
          out += d;
          if (!out.includes("pg-server: listening")) return;
          const url = `postgres://postgres@127.0.0.1:${port}/postgres`;
          resolve({
            url,
            env: { FM_DATABASE_URL: url, FM_DATABASE_POOL_MAX: "1" },
            stop: () =>
              new Promise<void>((done) => {
                if (child.exitCode !== null || child.signalCode !== null) return done();
                child.once("exit", () => done());
                child.kill("SIGTERM");
              }),
          });
        });
        child.stderr.on("data", (d) => (out += d));
        child.once("exit", (code) => fail(`exited with ${code}`));
        child.once("error", (err) => fail(String(err)));
      }),
    3,
    1,
  );
}
