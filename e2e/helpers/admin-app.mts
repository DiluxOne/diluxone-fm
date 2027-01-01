// The E2E's admin on its own (#598): controller/admin-app.ts in a process of its own, over a throwaway PostgreSQL and
// an in-memory storage, with a test tenant's key (tests/helpers/admin-app.mts), so nothing goes to the network. Its
// library holds one approved track, one pending and their files in the storage only. It writes what the spec needs to
// the file it is given and serves until it is stopped.
//   node e2e/helpers/admin-app.mts <info file>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { memoryBlobStore, LIBRARY_CONTAINER } from "../../controller/blob-store.ts";
import { Storage } from "../../controller/storage.ts";
import { LibraryRepo } from "../../controller/store/repos.ts";
import { useSecurityLog } from "../../controller/store/events.ts";
import { startTestAdmin, stationToken, userToken } from "../../tests/helpers/admin-app.mts";
import { libraryTrack, trackBytes } from "../../tests/helpers/library-fixtures.mjs";
import { startTestDatabaseServer } from "../../tests/helpers/pg-server.mts";

const [infoFile] = process.argv.slice(2);
const database = await startTestDatabaseServer();
const storage = await Storage.connect({ ...database.env, FM_DATABASE_POOL_MAX: "1" });
useSecurityLog(storage.security);

const blobs = memoryBlobStore();
const repo = new LibraryRepo(storage.db);
for (const [id, status] of [["cumbia-arriba-01", "approved"], ["cumbia-arriba-02", "pending"]] as const) {
  const { file: _, ...track } = libraryTrack(id);
  const bytes = trackBytes(id);
  await repo.insert({ ...track, sizeBytes: bytes.length, status: "pending", rating: null }, null);
  if (status === "approved") await repo.setStation(storage.station, id, status, null, null);
  await blobs.upload(LIBRARY_CONTAINER, `${track.sha256}.mp3`, bytes);
}

// The page's own origin is the test's address: the CSRF check compares with it.
const port = Number(process.env.FM_E2E_ADMIN_PORT);
const url = `http://127.0.0.1:${port}`;
const admin = await startTestAdmin({ storage, blobs, port, publicOrigin: url, log: console.log });
const info = { url, linkUrl: admin.linkUrl, databaseUrl: database.url, station: storage.station, userToken: userToken(), stationToken: stationToken() };
const tmp = path.join(os.tmpdir(), `fm-e2e-admin-${process.pid}.json`);
fs.writeFileSync(tmp, JSON.stringify(info), { mode: 0o600 });
fs.renameSync(tmp, infoFile);

const stop = () => void admin.close().then(() => storage.close()).then(() => database.close()).finally(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
