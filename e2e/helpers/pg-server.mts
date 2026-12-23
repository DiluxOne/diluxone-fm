// A throwaway PostgreSQL for one E2E stack (#594): PGlite in memory, served on 127.0.0.1 over PostgreSQL's wire
// protocol (pglite-socket), so the controller connects with FM_DATABASE_URL as it does to a real server. It is gone
// when the stack stops. Run with Node: node e2e/helpers/pg-server.mts <port>
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const port = Number(process.argv[2]);
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 10 });
await server.start();
console.log(`pg-server: listening on 127.0.0.1:${port}`);
const stop = async () => {
  await server.stop().catch(() => {});
  await db.close().catch(() => {});
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
