// npm run admin: the admin on its own (#598), as Azure App Service runs it: the control center's page over the records'
// database, away from the machine that streams. It listens on the port the platform gives (PORT) on every address, so
// it starts only in production and only with Entra ID behind App Service Authentication complete
// (FM_ADMIN_IDENTITY=entra); it has no emergency door and never reads FM_ALLOW_LOCAL_UNTIL. It serves the one station
// FM_STATION_ID names, which connects to it (controller/station-hub.ts). What it needs is in infra/README.md.
import { startAdmin } from "./admin-app.ts";
import { adminIdentityFromEnv, type AdminIdentitySource } from "./admin-guard.ts";
import { blobStoreFromEnv } from "./blob-store.ts";
import { startDatabase } from "./data-dir.ts";
import { requireMode } from "./mode.ts";
import { stationIdentities } from "./station-auth.ts";
import { targetDefaults, targetFromEnv, type Target } from "./settings.ts";
import { useSecurityLog } from "./store/events.ts";

const env = process.env;

// Everything a bad environment can get wrong is said in one line before anything listens; names only, never values.
let identity: Extract<AdminIdentitySource, { kind: "entra" }>;
let target: Target;
let port: number;
let identities: ReadonlySet<string>;
try {
  requireMode("production", env);
  const source = adminIdentityFromEnv(env);
  if (source.kind !== "entra") throw new Error("npm run admin listens on a public address: it needs FM_ADMIN_IDENTITY=entra");
  identity = source;
  target = targetFromEnv(env);
  identities = stationIdentities(env.FM_STATION_IDENTITIES);
  port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT is not a port");
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const records = await startDatabase(env);
if (records.line) {
  console.log(records.line);
  process.exit(1);
}
const storage = records.storage!;
useSecurityLog(storage.security);
const blobs = await blobStoreFromEnv(env).catch((err) => (console.log(JSON.stringify({ storage: "refused", reason: (err as Error).message })), null));

const admin = await startAdmin({ storage, port, identity, publicOrigin: env.FM_PUBLIC_ORIGIN as string, audience: env.FM_ADMIN_AUDIENCE || undefined, identities, blobs, target, defaults: targetDefaults(env) });
console.log(`admin (production) on port ${admin.port} · station ${storage.station} · ${identity.allowed.length} user(s) allowed`);
if (!identities.size) console.log("FM_STATION_IDENTITIES is empty: no station may connect");

function shutdown() {
  void admin.close().finally(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
