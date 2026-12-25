// Azure Blob Storage behind a small interface (#596): the library's master copy (container `library`, one blob per
// track named <sha256>.mp3) and the off-site backups (container `backups`). Built from the environment:
// FM_STORAGE_ACCOUNT names the account; FM_STORAGE_AUTH says how to sign in, `entra` (the machine's managed identity,
// DefaultAzureCredential, the default) or `key` (FM_STORAGE_CONNECTION_STRING from secrets.env, development only).
// No account, no store: the radio plays what is on its disk. The tests pass an in-memory fake.
import fs from "node:fs";
import { modeFrom } from "./mode.ts";

export const LIBRARY_CONTAINER = "library";
export const BACKUPS_CONTAINER = "backups";
// A blob's name: a library file (<sha256>.mp3) or a backup (db/<day>.jsonl.gz, settings/<day>.json). Nothing else.
export const BLOB_NAME = /^(?:[0-9a-f]{64}\.mp3|db\/\d{4}-\d{2}-\d{2}\.jsonl\.gz|settings\/\d{4}-\d{2}-\d{2}\.json)$/;

export interface BlobStore {
  exists(container: string, name: string): Promise<boolean>;
  // A file's path or the bytes themselves.
  upload(container: string, name: string, data: string | Buffer): Promise<void>;
  // Written to `file` (the caller names a temporary one and checks it before it is used).
  download(container: string, name: string, file: string): Promise<void>;
  // Only what this radio uploaded in the same run (a migration rolled back).
  remove(container: string, name: string): Promise<void>;
}

export type StorageConfig = { account: string; auth: "entra" | "key" } | null;

// What the environment asks for, or null with no account. Throws on a bad account name or auth, and on `key` in
// production (the connection string is for development only).
export function storageConfig(env: Record<string, string | undefined>): StorageConfig {
  const account = (env.FM_STORAGE_ACCOUNT || "").trim();
  if (!account) return null;
  if (!/^[a-z0-9]{3,24}$/.test(account)) throw new Error("FM_STORAGE_ACCOUNT: 3 to 24 lowercase letters and digits");
  const auth = (env.FM_STORAGE_AUTH || "entra").trim();
  if (auth !== "entra" && auth !== "key") throw new Error("FM_STORAGE_AUTH: entra or key");
  if (auth === "key") {
    if (modeFrom(env) === "production") throw new Error("FM_STORAGE_AUTH=key is for development only: production signs in with its managed identity (entra)");
    if (!env.FM_STORAGE_CONNECTION_STRING) throw new Error("FM_STORAGE_AUTH=key needs FM_STORAGE_CONNECTION_STRING in secrets.env");
  }
  return { account, auth };
}

const checkName = (name: string) => {
  if (!BLOB_NAME.test(name)) throw new RangeError("not a blob name of the radio's");
};

// The real store over @azure/storage-blob, or null with no FM_STORAGE_ACCOUNT. Loaded only when an account is set.
export async function blobStoreFromEnv(env: Record<string, string | undefined>): Promise<BlobStore | null> {
  const config = storageConfig(env);
  if (!config) return null;
  const { BlobServiceClient } = await import("@azure/storage-blob");
  let service: InstanceType<typeof BlobServiceClient>;
  if (config.auth === "key") service = BlobServiceClient.fromConnectionString(env.FM_STORAGE_CONNECTION_STRING as string);
  else {
    const { DefaultAzureCredential } = await import("@azure/identity");
    service = new BlobServiceClient(`https://${config.account}.blob.core.windows.net`, new DefaultAzureCredential());
  }
  const blob = (container: string, name: string) => {
    checkName(name);
    return service.getContainerClient(container).getBlockBlobClient(name);
  };
  return {
    async exists(container, name) {
      return blob(container, name).exists();
    },
    async upload(container, name, data) {
      const client = blob(container, name);
      if (typeof data === "string") await client.uploadFile(data);
      else await client.uploadData(data);
    },
    async download(container, name, file) {
      await blob(container, name).downloadToFile(file);
    },
    async remove(container, name) {
      await blob(container, name).deleteIfExists();
    },
  };
}

// An in-memory store (tests, and a development run with no account): what it holds is a Map per container.
export function memoryBlobStore(): BlobStore & { containers: Map<string, Map<string, Buffer>> } {
  const containers = new Map<string, Map<string, Buffer>>();
  const of = (c: string) => {
    if (!containers.has(c)) containers.set(c, new Map());
    return containers.get(c) as Map<string, Buffer>;
  };
  return {
    containers,
    async exists(container, name) {
      return of(container).has(name);
    },
    async upload(container, name, data) {
      checkName(name);
      of(container).set(name, typeof data === "string" ? fs.readFileSync(data) : Buffer.from(data));
    },
    async download(container, name, file) {
      const data = of(container).get(name);
      if (!data) throw new Error("no such blob");
      fs.writeFileSync(file, data);
    },
    async remove(container, name) {
      of(container).delete(name);
    },
  };
}
