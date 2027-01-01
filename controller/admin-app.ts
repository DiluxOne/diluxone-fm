// The admin on its own (#598): the control center's page and routes (controller/control-server.ts, production's, behind
// the same guard) in a process with no scene, no brain, no composer, no chat client and no stream. The records, the
// settings and the library are the database's; what the page shows live is what the station says over its link
// (controller/station-hub.ts), and without a station the page still loads and saves. controller/admin-server.ts starts
// it from the environment; the tests start it with a key, a database and a storage of their own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createAdminGuard, type AdminIdentitySource } from "./admin-guard.ts";
import type { BlobStore } from "./blob-store.ts";
import { startControlServer, type LiveHistory } from "./control-server.ts";
import { createEntraVerifier } from "./entra.ts";
import { engineDefaults } from "./engine-settings.ts";
import type { Fetch } from "./jwks.ts";
import { openLibrary } from "./library.ts";
import type { SecurityInput } from "./security.ts";
import { RemoteRadio } from "./remote-radio.ts";
import { createStationHub } from "./station-hub.ts";
import { createStationVerifier } from "./station-auth.ts";
import { SettingsStore, type Settings, type Target } from "./settings.ts";
import type { Storage } from "./storage.ts";
import { streamKeyCheck } from "./stream-config.ts";
import { UsageLog } from "./usage.ts";

// The tracks listened to stay on the App Service's disk while they are among the last ones: each is brought from the
// storage and checked before it plays, so dropping one only costs a download.
const AUDIO_KEPT = 40;
const AUDIO_CLEAN_MS = 10 * 60_000;

export type AdminAppOptions = {
  storage: Storage; // the records' database, with the one station this admin serves
  port: number;
  host?: string; // every address by default: App Service reaches the process from outside it
  identity: Extract<AdminIdentitySource, { kind: "entra" }>;
  publicOrigin: string; // FM_PUBLIC_ORIGIN
  audience?: string; // FM_ADMIN_AUDIENCE: the app a station's token is for; this admin's own by default
  identities?: ReadonlySet<string>; // FM_STATION_IDENTITIES (stationIdentities); none: no station may connect
  blobs?: BlobStore | null; // the library's master copy
  defaults?: Partial<Settings>;
  target?: Target;
  fetch?: Fetch; // the tenant's keys
  link?: { pingMs?: number; silentMs?: number }; // the link's heartbeat, shorter in the tests
  now?: () => number;
  log?: (line: string) => void;
};
export type AdminApp = Awaited<ReturnType<typeof startAdmin>>;

export async function startAdmin(o: AdminAppOptions) {
  const { storage } = o;
  const log = o.log ?? console.log;
  const now = o.now ?? Date.now;
  let remote: RemoteRadio | null = null;
  const store = await SettingsStore.open({ db: storage.db, station: storage.station, defaults: o.defaults as never, target: o.target, log, check: streamKeyCheck(() => remote?.values()?.streamKeys ?? null) });
  const radio = (remote = new RemoteRadio({ store, station: storage.station, now, log }));

  // The station counts the day; this process reads what it wrote and never writes it.
  const daily = storage.dailyStore();
  const usage = new UsageLog({ store: { load: (date) => daily.load(date), save: async () => {} }, now });
  await usage.preload();

  // A folder of this process alone for the tracks being listened to: no sync, each one brought when it is played.
  const audioDir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-admin-library-"));
  const library = await openLibrary({ dir: audioDir, db: storage.db, station: storage.station, blobs: o.blobs ?? null, background: false, log });
  library?.onChange(() => void radio.libraryChanged());
  const cleaner = setInterval(() => cleanAudio(audioDir), AUDIO_CLEAN_MS);
  cleaner.unref();

  const guard = createAdminGuard({
    mode: "production",
    identity: o.identity,
    entraVerifier: createEntraVerifier({ tenantId: o.identity.tenantId, clientId: o.identity.clientId, fetch: o.fetch, now: o.now }),
    storage,
    publicOrigin: o.publicOrigin,
    now: o.now,
    // No emergency door here, whatever the environment says: this process listens on a public address.
  });

  const said = () => radio.values();
  const engine = engineDefaults({}, "production");
  const control = startControlServer({
    mode: "production",
    host: o.host ?? "0.0.0.0",
    port: o.port,
    scenePort: null,
    wsPort: null,
    controller: radio,
    station: radio,
    usage,
    usageFromRecords: true,
    storage,
    library,
    chat: radio.chat,
    chatInfo: {
      get source() {
        return said()?.chat.source ?? "unknown";
      },
      get connected() {
        return said()?.chat.connected ?? false;
      },
    },
    engine: { get: () => said()?.engine ?? engine },
    credentials: () => said()?.credentials ?? null,
    librarySync: () => said()?.librarySync ?? null,
    lastBackup: () => said()?.lastBackup,
    guard,
    onAirFrame: radio.lastFrame,
    extraConfig: () => ({ sceneOrigin: null, sceneWs: null, command: "npm run admin" }),
    extraState: () => {
      const v = said();
      return { station: { id: radio.station, connected: v !== null }, youtube: v?.youtube ?? null, streamKeys: v?.streamKeys ?? null, deploy: v?.deploy ?? null, localDoor: null };
    },
  });
  const pushState = () => control.push("state", control.state());
  radio.on("session", (history: LiveHistory) => control.restore(history));
  radio.on("away", () => {
    control.forgetScene();
    pushState();
  });
  radio.on("values", pushState);

  // The station's link (#598), on this same server and port, with its own check instead of the guard's.
  const verifier = createStationVerifier({ tenantId: o.identity.tenantId, audience: o.audience ?? o.identity.clientId, identities: o.identities ?? new Set(), station: storage.station, fetch: o.fetch, now: o.now });
  const record = (event: SecurityInput) => void storage.security.record(event).catch((err) => log(JSON.stringify({ records_failed: "security", error: (err as Error)?.name || "Error" })));
  const hub = createStationHub({ verifier, radio, record, now: o.now, log, ...o.link });
  hub.attach(control.server);

  await new Promise<void>((resolve, reject) => {
    control.server.once("listening", resolve);
    control.server.once("error", reject);
  });
  return {
    server: control.server,
    port: (control.server.address() as AddressInfo).port,
    radio,
    store,
    library,
    async close() {
      clearInterval(cleaner);
      library?.stop();
      hub.close();
      control.close();
      control.server.closeAllConnections();
      await store.flush();
      fs.rmSync(audioDir, { recursive: true, force: true });
    },
  };
}

// Only the last tracks brought stay; one being streamed goes on from its open file.
export function cleanAudio(dir: string, keep = AUDIO_KEPT): void {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".mp3")).map((f) => path.join(dir, f));
    const newest = files.map((file) => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const { file } of newest.slice(keep)) fs.rmSync(file, { force: true });
  } catch {
    // The folder is gone (a close), or a file went meanwhile: the next pass looks again.
  }
}
