#!/usr/bin/env node
// `npm run library:migrate` (#596): moves the library out of library.json into the records' database and one flat
// folder of <sha256>.mp3 files, uploading each file to the storage's `library` container (FM_STORAGE_ACCOUNT;
// pending when it is unset, and done by a later run). All or nothing, and a second run changes nothing
// (controller/library-migrate.ts). infra/provision.sh runs it as diluxone on every provision. It prints ids and
// counts, never a prompt; a failure exits non-zero and leaves library.json as it was.
import fs from "node:fs";
import path from "node:path";
import { blobStoreFromEnv } from "../controller/blob-store.ts";
import { libraryDir } from "../controller/library.ts";
import { migrateLibrary } from "../controller/library-migrate.ts";
import { Storage } from "../controller/storage.ts";

// Nothing to move and no storage to fill: done, without the database (a new machine whose records are not set yet).
const dir = libraryDir(process.env);
if (!fs.existsSync(path.join(dir, "library.json")) && !process.env.FM_STORAGE_ACCOUNT) {
  console.log("library: nothing to migrate");
  process.exit(0);
}
let storage;
try {
  const blobs = await blobStoreFromEnv(process.env);
  storage = await Storage.connect(process.env);
  await migrateLibrary({ dir, db: storage.db, station: storage.station, blobs, log: console.log });
} catch (err) {
  console.error(`library: ${err.message}`);
  process.exitCode = 1;
} finally {
  await storage?.close();
}
