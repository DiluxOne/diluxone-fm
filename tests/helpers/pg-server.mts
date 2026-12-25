// A throwaway PostgreSQL that another process reaches by URL (#594): an in-process PGlite with every migration
// applied, served on 127.0.0.1 by @electric-sql/pglite-socket, for the tests and the E2E stack that spawn the
// controller (it reads FM_DATABASE_URL like the radio). Never a shared database. The spawned pool keeps one
// connection (FM_DATABASE_POOL_MAX=1): PGlite is one session, and the server multiplexes clients onto it.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { wrapDb } from "../../controller/store/db.ts";
import { migrate } from "../../controller/store/migrations.ts";

export type TestDatabaseServer = { url: string; env: Record<string, string>; close: () => Promise<void> };

export async function startTestDatabaseServer(): Promise<TestDatabaseServer> {
  const pg = await PGlite.create({ parsers: { 20: Number, 1700: Number } });
  const db = wrapDb({
    query: async (sql, params) => {
      const r = await pg.query<Record<string, any>>(sql, params as any[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    exec: async (sql) => void (await pg.exec(sql)),
    tx: (fn) => fn(db),
    close: () => pg.close(),
  });
  await migrate(db);
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1", maxConnections: 16 });
  await server.start();
  const url = `postgres://postgres:test@${server.getServerConn()}/postgres`;
  return {
    url,
    env: { FM_DATABASE_URL: url, FM_DATABASE_POOL_MAX: "1" },
    close: async () => {
      await server.stop().catch(() => {});
      await pg.close().catch(() => {});
    },
  };
}
