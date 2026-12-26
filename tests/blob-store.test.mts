// The storage behind the library and the backups (#596, controller/blob-store.ts): no FM_STORAGE_ACCOUNT, no store;
// the managed identity (entra) by default; the connection string (key) only in development and only with
// FM_STORAGE_CONNECTION_STRING; and a blob name is only a library file or a backup's.
import test from "node:test";
import assert from "node:assert/strict";
import { blobStoreFromEnv, memoryBlobStore, storageConfig } from "../controller/blob-store.ts";

test("the storage's configuration: none without an account, entra by default, key only in development", async () => {
  assert.equal(storageConfig({}), null);
  assert.equal(await blobStoreFromEnv({}), null);
  assert.deepEqual(storageConfig({ FM_STORAGE_ACCOUNT: "fmstore01" }), { account: "fmstore01", auth: "entra" });
  assert.throws(() => storageConfig({ FM_STORAGE_ACCOUNT: "Bad_Name" }), /FM_STORAGE_ACCOUNT/);
  assert.throws(() => storageConfig({ FM_STORAGE_ACCOUNT: "fmstore01", FM_STORAGE_AUTH: "sas" }), /entra or key/);
  assert.throws(() => storageConfig({ FM_STORAGE_ACCOUNT: "fmstore01", FM_STORAGE_AUTH: "key", FM_STORAGE_CONNECTION_STRING: "x=y" }), /development only/);
  assert.throws(() => storageConfig({ FM_MODE: "development", FM_STORAGE_ACCOUNT: "fmstore01", FM_STORAGE_AUTH: "key" }), /FM_STORAGE_CONNECTION_STRING/);
  assert.deepEqual(storageConfig({ FM_MODE: "development", FM_STORAGE_ACCOUNT: "fmstore01", FM_STORAGE_AUTH: "key", FM_STORAGE_CONNECTION_STRING: "x=y" }), { account: "fmstore01", auth: "key" });
  // The real client is built without a network call.
  const store = await blobStoreFromEnv({ FM_STORAGE_ACCOUNT: "fmstore01" });
  assert.equal(typeof store?.upload, "function");
  await assert.rejects(store!.exists("library", "../escape"), /not a blob name/);
});

test("the in-memory store keeps, gives back and removes blobs by name, and refuses any other name", async () => {
  const store = memoryBlobStore();
  await store.upload("backups", "db/2026-12-24.jsonl.gz", Buffer.from("x"));
  assert.equal(await store.exists("backups", "db/2026-12-24.jsonl.gz"), true);
  await store.remove("backups", "db/2026-12-24.jsonl.gz");
  assert.equal(await store.exists("backups", "db/2026-12-24.jsonl.gz"), false);
  await assert.rejects(store.upload("library", "cumbia-tranqui-01.mp3", Buffer.from("x")), /not a blob name/);
  await assert.rejects(store.download("library", `${"a".repeat(64)}.mp3`, "/tmp/never"), /no such blob/);
});
