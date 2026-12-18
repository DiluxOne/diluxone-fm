// A stand-in for one of the container's processes (tests/container-supervisor.test.mts): it appends one line with
// its name to the log file when it starts, then waits until it is told to stop.
// Usage: node fake-processes.mjs <name> <log file>
import fs from "node:fs";

const [name, log] = process.argv.slice(2);
fs.appendFileSync(log, `${JSON.stringify({ name, pid: process.pid, event: "start" })}\n`);
const keep = setInterval(() => {}, 60_000);
process.on("SIGTERM", () => {
  clearInterval(keep);
  process.exit(0);
});
