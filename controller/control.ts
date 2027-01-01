// npm run control: the control center in production mode, as it will run on the VM. Only the key controls:
// status, Claude on/off and its schedule, round settings, what goes on screen, moderation and the daily usage
// summary. No emulation and no scene commands. The chat is YouTube's (controller/youtube.ts) when its credentials
// are set, and a placeholder that receives nothing otherwise.
// With FM_ADMIN_URL set the admin runs on its own somewhere else (#598, controller/admin-server.ts): this process serves
// no control center and connects to that one instead (controller/station-link.ts). Without it the control center is here.
// It listens on 127.0.0.1 only; on the VM it is reached through Cloudflare Tunnel + Access, and on the home target
// through `tailscale serve` (FM_ADMIN_IDENTITY=tailscale, infra/README.md), and behind App Service Authentication
// through Entra ID (FM_ADMIN_IDENTITY=entra).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { createAccessVerifier } from "./access.ts";
import { createEntraVerifier } from "./entra.ts";
import { adminIdentityFromEnv, createAdminGuard, localDoorUntil, type AdminIdentitySource } from "./admin-guard.ts";
import { createConfiguredBrain } from "./brain.ts";
import { engineDefaults } from "./engine-settings.ts";
import { loadEnvLocal } from "./env-local.ts";
import { sceneEnv, sceneOrigins } from "./scene-env.ts";
import { PendingYouTubeChat } from "./chat.ts";
import { YouTubeChat, youTubeOptionsFromEnv } from "./youtube.ts";
import { startControlServer } from "./control-server.ts";
import { blobStoreFromEnv } from "./blob-store.ts";
import { openLibrary } from "./library.ts";
import { offsiteUpload } from "./offsite-backup.ts";
import { deployStatusFile, libraryDir, restartFiles, runHealthFile, streamRestarter } from "./paths.ts";
import { deployEvents, readDeployStatus } from "./deploy-status.ts";
import { startDataDir, startDatabase } from "./data-dir.ts";
import { adminLinkFromEnv, managedToken, startStationLink } from "./station-link.ts";
import { streamKeyCheck, streamKeysOf, watchTransmission } from "./stream-config.ts";
import { claudeComposer } from "./composer.ts";
import { startController } from "./controller.ts";
import { requireMode } from "./mode.ts";
import { musicFromSettings } from "./music-settings.ts";
import { publicFeedConfig } from "./public-feed.ts";
import { SettingsStore, targetDefaults, targetFromEnv, youtubeLive, type Target } from "./settings.ts";
import { startRunHealth } from "./run-health.ts";
import { recordSecurityEvent, useSecurityLog } from "./store/events.ts";
import { UsageLog } from "./usage.ts";

const { publicWsOrigin } = createRequire(import.meta.url)("../scripts/serve-scene.js") as { publicWsOrigin: (value: string) => string | null };

// Production never reads .env.local: on the VM systemd loads secrets.env, and on a laptop the key is exported in the shell.
loadEnvLocal(path.join(import.meta.dirname, ".."), process.env, "production");

// Production, always: an environment that says development is a mistake and stops it cold.
let mode;
try {
  mode = requireMode("production", process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

// The admin that runs on its own (#598): FM_ADMIN_URL and FM_ADMIN_AUDIENCE. A bad address stops the start: the station
// would hand its token to whoever answers there.
let adminLink: ReturnType<typeof adminLinkFromEnv>;
try {
  adminLink = adminLinkFromEnv(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

// Who may get in (docs/SPEC.md 4.7): Cloudflare Access (the default), Tailscale or Entra ID. A bad configuration stops
// the start before anything listens; the logins themselves are never printed, only how many. A station whose admin is
// elsewhere serves no control center, so nobody gets in here and there is no identity to check.
let identity: AdminIdentitySource | null;
try {
  identity = adminLink ? null : adminIdentityFromEnv(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
// Which of the two this station is, with no address or identity in the line.
if (!adminLink) console.log("the admin is still local: this station serves its own control center (FM_ADMIN_URL is not set)");

// Where it runs (FM_TARGET, from provision.sh --home's drop-in): the home target starts with zero infra rates.
let target: Target;
try {
  target = targetFromEnv(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const HOST = "127.0.0.1";
const ROOT = path.join(import.meta.dirname, "..");
const env = process.env;
const scenePort = Number(env.FM_SCENE_PORT || 8080);
const wsPort = Number(env.FM_WS_PORT || 8081);
const controlPort = Number(env.FM_CONTROL_PORT || 8083);
// The station's data folder (controller/paths.ts, #599): FM_DATA_DIR on the VM for mar-de-ajo, FM_DATA_DIR/stations/<id>/
// for another station; everything below but the library is kept there, and on the VM the scene runs as its own service (FM_SPAWN_SCENE=0).
// It is checked before anything opens it (#504): a folder that is missing, read-only or where a file cannot be written and read back stops
// the start with its reason.
const data = startDataDir(env, path.join(ROOT, "data"));
if (data.line) {
  console.log(data.line);
  process.exit(1);
}
const dataDir = data.dir;

const scene =
  env.FM_SPAWN_SCENE === "0"
    ? null
    : spawn(process.execPath, [path.join(ROOT, "scripts/serve-scene.js")], { env: sceneEnv(env, scenePort), stdio: "inherit" });

// How Claude is reached: FM_BRAIN_ENGINE (claude-code or api) and always an API key in production.
const engine = engineDefaults(env, mode);
const brain = createConfiguredBrain({
  promptFile: path.join(ROOT, "prompts/round.md"),
  schemaFile: path.join(ROOT, "schema/brain.schema.json"),
  mode,
  config: () => ({ engine: engine.engine, billing: engine.billing, model: engine.roundModel, effort: engine.roundEffort, thinking: engine.thinking }),
});
// Records in PostgreSQL (controller/storage.ts, FM_DATABASE_URL's database, the station FM_STATION_ID): checked and
// migrated before anything else uses them (#594); the daily summary's older JSON files are imported once.
const records = await startDatabase(env);
if (records.line) {
  console.log(records.line);
  process.exit(1);
}
const storage = records.storage!;
// The station's settings live in station_settings (#597): the old settings.json is imported once when the table has no
// row for the station, and never read again.
const settings = await SettingsStore.open({ db: storage.db, station: storage.station, legacyFile: path.join(dataDir, "settings.json"), defaults: targetDefaults(env), target, log: console.log, check: streamKeyCheck(env) });
// What fm-stream sends (#597): FM_RUN_DIR/<station>/stream.json now and after every transmission change, which restarts the stream
// through the watchdog's trigger files (the browser step, or the stack step for a new resolution).
watchTransmission(settings, env, { log: console.log });
await storage.importStatsDir(path.join(dataDir, "stats"));
const usage = new UsageLog({ store: storage.dailyStore() });
await usage.preload();
// The library of recorded tracks (#485, #596): rows in the records' database, files in FM_DATA_DIR/library named by
// their sha256, brought from the storage's `library` container (FM_STORAGE_ACCOUNT) by the sync and checked before they
// play. A storage configuration that fails leaves the radio on what is on its disk.
const blobs = await blobStoreFromEnv(env).catch((err) => (console.log(JSON.stringify({ storage: "refused", reason: (err as Error).message })), null));
// The library's folder is shared by every station on the machine (#599): FM_DATA_DIR/library/, whatever the station.
const library = await openLibrary({ dir: libraryDir(env, path.join(ROOT, "data")), db: storage.db, station: storage.station, blobs });
useSecurityLog(storage.security); // recordSecurityEvent() from any module lands in the database
for (const entry of settings.loadAudit()) await storage.audit(entry); // what loading the settings changed on its own (#373)
// YouTube when its credentials are set (/etc/diluxone/secrets.env on the VM); the placeholder otherwise.
const youTubeOptions = youTubeOptionsFromEnv(env);
const chat = youTubeOptions
  ? new YouTubeChat({
      ...youTubeOptions,
      cacheFile: path.join(dataDir, "youtube-chat.json"),
      replyReserve: () => settings.get().rounds.repliesPerDay,
      // "Avisar si el chat calla" on Inicio (#531): read on every check, so a saved value applies live.
      silentWarnMs: () => settings.get().youtube.silentWarnHours * 3600_000,
      // At most one reply a pass: the reserve counts the passes left until Google's reset (issue #513).
      passMs: () => settings.get().blocks.passMinutes * 60_000,
      // The day's shares and reading's paces from Administración > Chat, read live (issue #513).
      quotaShares: () => {
        const yt = settings.get().youtube;
        return { marginUnits: yt.marginUnits, messagesUnits: yt.messagesUnits };
      },
      paces: () => {
        const yt = settings.get().youtube;
        return { activeMs: yt.activeSeconds * 1000, quietMs: yt.quietSeconds * 1000, emptyMs: yt.emptySeconds * 1000 };
      },
      // The broadcast recovery (issue #412): an ended broadcast with the stream still pushing is recreated, and when
      // auto-start does not fire the stream reconnects through the music watchdog's trigger file
      // (fm-browser-restart@<station>.path); the controller never signals fm-stream. Its events are `high`, ids only.
      restartStream: streamRestarter(env, console.log),
      recordSecurityEvent,
      // Al aire > YouTube (#597): the recovery's times, the privacy of a recreated broadcast, the channel guard and the
      // quota per day, read at every check.
      live: () => youtubeLive(settings.get()),
    })
  : new PendingYouTubeChat();
// Read on every call: the creative controls and the composer model saved in Administración apply to the next track.
const musicSettings = () => musicFromSettings(settings.get().music);
const composer = claudeComposer(ROOT, musicSettings, () => engine, mode, (genre, vibe, style) => storage.ratedSheets(genre, vibe, style), {}, (q) => storage.repertoire(q)); // learns from the Sala de escucha's ratings, and replays its best (#333)
// The scene's public socket on the home target (`tailscale serve`, infra/README.md): a bare wss:// origin or nothing.
const sceneWs: string | null = env.FM_SCENE_PUBLIC_WS ? publicWsOrigin(env.FM_SCENE_PUBLIC_WS) : null;
if (env.FM_SCENE_PUBLIC_WS && !sceneWs) console.error("FM_SCENE_PUBLIC_WS is not a bare wss:// origin: ignored, Monitor's scene connects to 127.0.0.1");
// The scene's socket opens only to the scene's and the control center's own pages, local or public (F-07).
// The music watchdog's last resort writes FM_RUN_DIR/<station>/<step>-restart (browser, audio, stack, #414, #599);
// fm-<step>-restart@<station>.path runs that step's restart of the station's own units.
// FM_ONAIR_DEVICE (the station's sink monitor, fm.monitor for mar-de-ajo, from its env file) turns on the read of what goes on air (#359).
// The public site's feed (#331): on only with FM_SITE_INGEST_URL (https) and FM_PUBLIC_FEED_TOKEN; a bad value stops the start.
let publicFeed;
try {
  publicFeed = publicFeedConfig(env, "production") ?? undefined;
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
console.log(publicFeed ? "public feed: on" : "public feed: off (FM_SITE_INGEST_URL or FM_PUBLIC_FEED_TOKEN missing)");
const controller = await startController({ publicFeed, chat, sink: chat, brain, wsPort, sceneOrigins: sceneOrigins(env, scenePort, controlPort), settings, usage, storage, backupDir: path.join(dataDir, "backups"), backupUpload: blobs ? offsiteUpload({ blobs, settings: () => settings.get() }) : undefined, mode, composer, musicSettings, engine: () => engine, restartFiles: restartFiles(env), onAirDevice: env.FM_ONAIR_DEVICE || undefined, library });

// The deploy's status (infra/deploy.sh, #584): FM_RUN_DIR/deploy-status.json, read for Inicio.
const deployFile = deployStatusFile(env);

// The control center on this machine, on 127.0.0.1 behind its door; with the admin elsewhere (#598) there is none: no
// page, no route and no emergency door, only the link below.
const control = identity ? serveControlCenter(identity) : null;
const pushState = () => control?.push("state", control.state());
function serveControlCenter(identity: AdminIdentitySource) {
  // The door (docs/SPEC.md 4.7): Cloudflare Access's JWT on every request, or on the home target Tailscale's login from
  // `tailscale serve`, or behind App Service Authentication Entra ID's token. In Cloudflare mode, without FM_CF_ACCESS_TEAM_DOMAIN and FM_CF_ACCESS_AUD nothing gets in, except
  // the audited emergency door until FM_ALLOW_LOCAL_UNTIL (4 hours at most).
  const team = env.FM_CF_ACCESS_TEAM_DOMAIN;
  const aud = env.FM_CF_ACCESS_AUD;
  if (identity.kind === "tailscale") console.log(`admin identity: Tailscale, ${identity.allowedLogins.length} login(s) allowed`);
  else if (identity.kind === "entra") console.log(`admin identity: Entra ID, ${identity.allowed.length} user(s) allowed`);
  else if (!team || !aud) console.error("FM_CF_ACCESS_TEAM_DOMAIN or FM_CF_ACCESS_AUD missing: the control center refuses every request but the local emergency door");
  const localUntil = localDoorUntil(env.FM_ALLOW_LOCAL_UNTIL, Date.now(), (reason) => console.error(`${reason}: the local emergency door stays closed`));
  if (localUntil !== null) console.error(`the local emergency door is open until ${new Date(localUntil).toISOString()}: any local process gets in without Access`);
  if (env.FM_ALLOW_LOCAL) console.error("FM_ALLOW_LOCAL is no longer read: the local emergency door opens only with FM_ALLOW_LOCAL_UNTIL");
  const guard = createAdminGuard({
    mode,
    identity,
    verifier: identity.kind === "cloudflare" && team && aud ? createAccessVerifier({ teamDomain: team, aud }) : undefined,
    entraVerifier: identity.kind === "entra" ? createEntraVerifier({ tenantId: identity.tenantId, clientId: identity.clientId }) : undefined,
    storage,
    localUntil: localUntil ?? undefined,
    publicOrigin: env.FM_PUBLIC_ORIGIN,
    frameOrigins: env.FM_SCENE_PUBLIC_ORIGIN ? [env.FM_SCENE_PUBLIC_ORIGIN] : [],
  });

  return startControlServer({
    // Production's engine settings come from the environment (FM_BRAIN_ENGINE; always billing api) and stay fixed.
    engine: { get: () => engine },
    mode,
    host: HOST,
    port: controlPort,
    scenePort,
    wsPort,
    controller,
    usage,
    storage,
    library,
    chat,
    chatInfo: { source: "youtube", connected: chat instanceof YouTubeChat },
    // Where the page may frame the scene from (the CSP allows only that origin); without it, no scene on the page.
    // On the home target, also the scene's public wss:// socket, which the framed scene is told to use (`?ws=`).
    extraConfig: () => ({ sceneOrigin: env.FM_SCENE_PUBLIC_ORIGIN || null, sceneWs }),
    // The chat connection's state and the day's quota, for the status tab; the emergency door and the deploy, for Inicio.
    // The stream keys as present or missing on this station (#597), never their values.
    extraState: () => ({ streamKeys: streamKeysOf(env), youtube: chat instanceof YouTubeChat ? chat.status() : null, localDoor: localUntil !== null && Date.now() < localUntil ? { until: localUntil } : null, deploy: readDeployStatus(deployFile) }),
    guard,
    // Monitor's on-air picture (#392): the JPEG fm-stream writes of what it encodes (fm-stream.service and
    // fm-round.service set the same path). Unset in development, where Monitor says it exists only on air.
    onAirFrame: env.FM_ONAIR_FRAME || undefined,
  });
}

// The container's health (#505): FM_RUN_DIR/<station>/health.json (controller/paths.ts), states only, every 10 s, for the image's HEALTHCHECK.
const healthFile = runHealthFile(env);
const health = healthFile ? startRunHealth({ file: healthFile, source: controller, log: console.log }) : null;

chat.on("status", pushState);
// The day's YouTube quota moves with every call: Inicio gets it fresh every minute.
if (chat instanceof YouTubeChat) setInterval(pushState, 60_000).unref();
// A new split of the day's quota (Administración > Chat, #513) shows on Inicio at once, not at the next minute.
if (chat instanceof YouTubeChat) settings.on("change", pushState);
// New recovery times reach a recovery already waiting at once (#597).
if (chat instanceof YouTubeChat) settings.on("change", () => chat.liveChanged());

// The station calls the admin, never the other way (#598): what the page shows live goes out over one outbound
// WebSocket, and the radio never waits on it.
const link = adminLink
  ? startStationLink({
      url: adminLink.url,
      station: storage.station,
      token: managedToken(adminLink.audience),
      controller,
      chat,
      usage,
      library,
      frame: env.FM_ONAIR_FRAME || undefined,
      extras: () => ({
        chat: { source: "youtube", connected: chat instanceof YouTubeChat },
        youtube: chat instanceof YouTubeChat ? chat.status() : null,
        streamKeys: streamKeysOf(env),
        engine,
        credentials: { api: Boolean(env.ANTHROPIC_API_KEY), subscription: Boolean(env.CLAUDE_CODE_OAUTH_TOKEN) },
        deploy: readDeployStatus(deployFile),
        librarySync: library?.sync.status() ?? null,
        lastBackup: storage.lastBackup(),
      }),
    })
  : null;

// Every 30 s: a deploy or a rollback deploy.sh reported becomes one `high` event, and a new status reaches Inicio.
const recordDeploy = deployEvents({ file: deployFile, security: storage.security });
let deploySeen = JSON.stringify(readDeployStatus(deployFile));
const deployFailed = (err: unknown) => console.error(JSON.stringify({ deployEventError: (err as Error)?.name || "Error" }));
recordDeploy().catch(deployFailed);
setInterval(() => {
  recordDeploy().catch(deployFailed);
  const now = JSON.stringify(readDeployStatus(deployFile));
  if (now !== deploySeen) {
    deploySeen = now;
    pushState();
  }
}, 30_000).unref();

if (control) console.log(`control center (production) on http://${HOST}:${controlPort} · scene :${scenePort} · ws :${wsPort} · data ${dataDir}`);
else console.log(`station (production) on the air · admin at ${adminLink!.url} · scene :${scenePort} · ws :${wsPort} · data ${dataDir}`);

function shutdown() {
  health?.stop();
  link?.stop();
  controller.close();
  control?.close();
  scene?.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
