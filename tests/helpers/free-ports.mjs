// Test servers bind port 0 and read the port they got, so test files running in parallel never collide (#503).
// The one exception is a child process that needs its ports in its environment before it starts: it gets ports
// the system says are free right now, and starts again on fresh ones when one was taken in between.
import net from "node:net";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function pick(count) {
  const ports = new Set();
  while (ports.size < count) ports.add(await freePort());
  return [...ports];
}

// A failure that means a port was taken between the pick and the bind.
export function isTakenPort(error) {
  return error?.code === "EADDRINUSE" || /EADDRINUSE/.test(String(error?.message ?? error ?? ""));
}

// Calls `start(ports)` with `count` fresh, distinct ports, and again on new ones only when it failed because a port
// was taken, at most `attempts` times; any other failure, or the last one, goes through.
export async function retryOnTakenPort(start, attempts = 3, count = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await start(await pick(count));
    } catch (error) {
      if (attempt >= attempts || !isTakenPort(error)) throw error;
    }
  }
}
