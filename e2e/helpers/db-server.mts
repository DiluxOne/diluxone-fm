// The E2E stack's records (#594): a throwaway PostgreSQL (PGlite served on 127.0.0.1, tests/helpers/pg-server.mts)
// in a process of its own, so a spec that runs the records helper synchronously never blocks it. It writes its URL to
// the file it is given (mode 600, outside the data folder) and serves until it is stopped.
//   node e2e/helpers/db-server.mts <url file>
import fs from "node:fs";
import { startTestDatabaseServer } from "../../tests/helpers/pg-server.mts";

const [urlFile] = process.argv.slice(2);
const server = await startTestDatabaseServer();
fs.writeFileSync(`${urlFile}.tmp`, server.url, { mode: 0o600 });
fs.renameSync(`${urlFile}.tmp`, urlFile);
const stop = () => void server.close().finally(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
