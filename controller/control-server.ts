// The control center's web server, shared by both modes:
// - "production" (npm run control; on the VM later behind Cloudflare Tunnel + Access): status, Claude on/off and
//   its schedule, round settings, what goes on screen, moderation and the daily usage summary.
// - "development" (npm run dev): the same, plus the routes the dev center adds (emulated chat and audience,
//   scene controls, a fresh stream).
// - the admin on its own (#598, controller/admin-app.ts): production's page and routes over a stand-in for the radio
//   (controller/remote-radio.ts), fed by the station's outbound link.
// On the radio's machine it listens on 127.0.0.1 only. Every request goes through the admin guard first (controller/admin-guard.ts):
// in production the Cloudflare Access JWT, and in both modes security headers, size and rate limits, CSRF
// protection, and the audit of every change with who made it.
import { settingsChanges } from "./settings-change.ts";
import type { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import catalog from "../scene/catalog.js";
import grouping from "../scene/group-log.js";
import genres from "../scene/genres.js";
import type { BlockInfo, MusicSource } from "./controller.ts";
import { RESTART_STEPS, type MusicHealthStatus, type RestartStep } from "./music-health.ts";
import { BOT_PREFIX, type ChatMessage, hasBotPrefix, LEGACY_BOT_PREFIXES } from "./chat.ts";
import type { AdminGuard, AdminIdentity } from "./admin-guard.ts";
import { COSTS_ROUTES, handleCosts, type EngineAccess } from "./costs-api.ts";
import { ENGINE_DEFAULTS } from "./engine-settings.ts";
import { frameStatus, readFrame, type FrameSource } from "./onair-frame.ts";
import { handleRecords } from "./records-api.ts";
import { LIBRARY_ACTIONS, LIBRARY_BATCH, handleLibrary } from "./library-api.ts";
import type { Library } from "./library.ts";
import type { RoundReport } from "./round.ts";
import type { SceneActivity, SceneState } from "./scene-report.ts";
import { RANGES, STALE_SETTINGS, StaleRevision, factoryDefaults, type BrainStatus, type Settings, type SettingsPatch, type SettingsStore } from "./settings.ts";
import type { SyncStatus } from "./library-sync.ts";
import type { Billing } from "./engine-settings.ts";
import { screenMessageDefaults } from "./screen-messages.ts";
import type { Storage } from "./storage.ts";
import type { UsageLog } from "./usage.ts";

import type { Mode } from "./mode.ts";
export type { Mode };
export type Helpers = {
  json: (status: number, data: unknown) => void;
  readBody: () => Promise<Record<string, any>>;
  push: (event: string, data: unknown) => void;
};
// What this server asks of the radio: the controller in this process, or the admin's stand-in for a station that is
// somewhere else (#598), which answers null for what nobody knows while the station is not connected.
export type RadioView = {
  on(event: string, fn: (...args: any[]) => void): unknown;
  store: SettingsStore;
  nextAt(): number;
  block(): BlockInfo | null;
  runNow(): void | Promise<boolean>; // false: the station could not be asked
  brainStatus(): BrainStatus;
  sceneClients(): number;
  musicHealth(): MusicHealthStatus | null;
  musicSource?(): MusicSource | null;
  publicFeed?(): unknown;
  visits(): unknown;
  refresh?(): Promise<void>; // the settings read again before they are answered or saved (two writers); never rejects
};
// What an admin may ask of a station that is somewhere else (#598): false when it is not connected or refused.
export type StationCommands = { musicRebuild(): Promise<boolean>; restart(step: RestartStep): Promise<boolean> };
export const STATION_AWAY = "La radio no está conectada. Probá cuando vuelva.";
// Chat history, passes and beach lines, as the page keeps them (a station's snapshot fills them, #598).
export type LiveHistory = { chat: ChatMessage[]; reports: RoundReport[]; activity: SceneActivity[]; sceneState: SceneState | null };
export type ControlServerOptions = {
  mode: Mode;
  host?: string;
  port: number;
  scenePort: number | null; // null where no scene runs (the admin's process)
  wsPort: number | null;
  controller: RadioView;
  usage: UsageLog;
  usageFromRecords?: boolean; // the daily summary read again from the records (#598): another process counts it
  storage?: Storage; // the records API: security events, rounds, stats and the audit log
  chat?: EventEmitter & { botChannel?: string }; // "message" and "reply" events, for the chat column
  chatInfo?: { source: "simulated" | "youtube" | "unknown"; connected: boolean }; // unknown: the station is not connected (#598)
  extraConfig?: () => Record<string, unknown>;
  extraState?: () => Record<string, unknown>;
  routes?: (route: string, req: http.IncomingMessage, helpers: Helpers) => Promise<boolean>;
  guard?: AdminGuard; // required in production
  engine?: EngineAccess; // how Claude is reached and paid (controller/engine-settings.ts)
  env?: Record<string, string | undefined>; // where the Claude credentials are looked up (process.env)
  library?: Library; // the recorded tracks (controller/library.ts, #485): Sala de escucha's "Temas nuevos"
  onAirFrame?: FrameSource; // FM_ONAIR_FRAME: the JPEG fm-stream writes of what goes on air, for Monitor (#392), or the station's last one (#598)
  // The admin's process (#598): what the station said instead of what this process would see of itself.
  station?: StationCommands;
  librarySync?: () => SyncStatus | null;
  lastBackup?: () => { at: number; bytes: number } | null | undefined; // undefined: nobody knows
  credentials?: () => Record<Billing, boolean> | null;
};

const ROOT = path.join(import.meta.dirname, "..");
const HISTORY = 300;
const REPORTS = 30;
const ACTIVITY = grouping.MAX_LINES; // the Actividad feed's last lines, grouped as the public beach log (#332)
const USAGE_DAYS = 7;
const TOP_REQUESTS = 10;
const USAGE_PUSH_MS = 60_000;
const SSE_KEEPALIVE_MS = 25_000; // a comment on every event stream: App Service cuts a connection idle for minutes (#598)
// The page: admin/index.html at "/", and its scripts and styles by plain file name (no folders, no dots
// beyond the extension), so nothing else in the repo can be reached.
const PAGE_DIR = "admin";
const ASSET = /^\/([a-z][a-z0-9-]*\.(js|css))$/;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".ogg": "audio/ogg", ".woff2": "font/woff2" };
// The Listening room plays a track's sheet with the scene's own music engine, in the page: a fixed list of scene
// files (the engine, Tone.js and the samples of scene/samples/INVENTORY.json), read-only, under /scene/. No
// folder is served and no path comes from the request.
const SCENE_ENGINE = ["vendor/Tone.js", "genre-data.js", "genres.js", "catalog.js", "sheet.js", "samples/samples.js", "instruments.js", "multisample.js", "music.js"];
// Mensajes en pantalla's preview (#530, admin/strip-preview.js) draws each line with the scene's own strip code,
// stylesheet and fonts.
const SCENE_STRIP = ["help.js", "strip-messages.js", "ticker.js", "styles.css", "fonts/Figtree-Variable.woff2", "fonts/BagelFatOne-Regular.woff2"];
export const SCENE_FILES: ReadonlyMap<string, string> = new Map(
  [...SCENE_ENGINE, ...SCENE_STRIP, ...JSON.parse(fs.readFileSync(path.join(ROOT, "scene/samples/INVENTORY.json"), "utf8")).files.map((f: { file: string }) => `samples/${f.file}`)].map((f: string) => [`/scene/${f}`, path.join(ROOT, "scene", f)]),
);
function staticFile(pathname: string): string | null {
  if (pathname === "/") return path.join(ROOT, PAGE_DIR, "index.html");
  const scene = SCENE_FILES.get(pathname);
  if (scene) return scene;
  const match = ASSET.exec(pathname);
  if (!match) return null;
  const file = path.join(ROOT, PAGE_DIR, match[1]);
  return fs.existsSync(file) ? file : null;
}

// The request's path as the routes read it, or "" for a URL that does not parse (it is asked before the guard).
function pathnameOf(url: string | undefined): string {
  try {
    return new URL(url || "/", "http://x").pathname;
  } catch {
    return "";
  }
}

export function readBody(req: http.IncomingMessage, max = 20_000): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > max) req.destroy();
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}");
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        resolve({});
      }
    });
  });
}

// The control center's chat column marks the bot's lines by channel and prefix together, never by name: a line
// from the radio's channel with the prefix is the bot's, one without it is the owner typing.
export function markBot(m: ChatMessage, botChannel: string | undefined): ChatMessage & { bot?: boolean; owner?: boolean } {
  if (!botChannel || m.channel !== botChannel) return m;
  return hasBotPrefix(m.text) ? { ...m, bot: true } : { ...m, owner: true };
}

// What changed in the moderation lists, for the security events.
// Names and words are compared without case; channel ids are case-sensitive.
function listChanges(before: string[], after: string[], key = (v: string) => v.toLowerCase()) {
  const was = new Set(before.map(key));
  const now = new Set(after.map(key));
  return { added: after.filter((v) => !was.has(key(v))), removed: before.filter((v) => !now.has(key(v))) };
}
const listKey = (list: string) => (list === "blockedChannels" ? (v: string) => v : undefined);

// What the audit keeps of a settings change: blocked authors and channels identify YouTube users (30 days at most,
// YouTube API data rules), so their changes go as counts, never names or ids. Blocked words are no user data and stay as they are.
function auditedPatch(patch: SettingsPatch, before: Settings, after: Settings): unknown {
  const m = patch?.moderation;
  if (!m || (m.blockedAuthors === undefined && m.blockedSince === undefined && m.blockedChannels === undefined && m.blockedChannelsSince === undefined)) return patch;
  const { blockedAuthors, blockedSince, blockedChannels, blockedChannelsSince, ...rest } = m;
  const moderation: Record<string, unknown> = { ...rest };
  for (const [list, sent] of [["blockedAuthors", blockedAuthors], ["blockedChannels", blockedChannels]] as const) {
    if (sent === undefined) continue;
    const { added, removed } = listChanges(before.moderation[list], after.moderation[list], listKey(list));
    moderation[list] = { added: added.length, removed: removed.length, total: after.moderation[list].length };
  }
  if (blockedSince !== undefined) moderation.blockedSince = { renewed: Object.keys(blockedSince || {}).length };
  if (blockedChannelsSince !== undefined) moderation.blockedChannelsSince = { renewed: Object.keys(blockedChannelsSince || {}).length };
  return { ...patch, moderation };
}

const ACTIONS: Record<string, string> = {
  "POST /api/settings": "settings.update",
  "POST /api/round-now": "round.now",
  "POST /api/station/music-rebuild": "station.music_rebuild",
  "POST /api/station/restart": "station.restart",
  "POST /api/uncovered/promote": "backlog.promote",
  "POST /api/backlog/status": "backlog.status",
  "POST /api/review": "review.add",
  "POST /api/review/delete": "review.delete",
  "POST /api/tracks/rate": "track.rate",
  "POST /api/demos/rate": "demo.rate",
  ...LIBRARY_ACTIONS,
};
// Audited by their own handler, with what changed.
const AUDITED_WITH_DETAILS = new Set(["POST /api/settings", "POST /api/station/restart", "POST /api/tracks/rate", "POST /api/demos/rate", ...Object.keys(LIBRARY_ACTIONS), LIBRARY_BATCH]);

export function startControlServer(o: ControlServerOptions) {
  if (o.mode === "production" && !o.guard) throw new Error("the production control server needs its admin guard");
  const host = o.host || "127.0.0.1";
  const { controller, usage } = o;
  const history: (ChatMessage & { bot?: boolean })[] = [];
  const reports: RoundReport[] = [];
  const activity: SceneActivity[] = [];
  let sceneState: SceneState | null = null;
  const clients = new Set<http.ServerResponse>();

  function push(event: string, data: unknown) {
    const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(text);
  }
  const keep = <T>(list: T[], item: T, max: number) => {
    list.push(item);
    if (list.length > max) list.shift();
  };
  // The daily summary: today, the last days, and today's top requests (normalized labels only).
  const usageNow = () => {
    const today = usage.today();
    // composerToday: Inicio's average cost per track (today's composer calls), when there are records.
    return { today, days: usage.lastDays(USAGE_DAYS), top: usage.topRequests(today.date, TOP_REQUESTS), composerToday: o.storage ? (records.composerToday ?? { tracks: 0, costUsd: 0 }) : null };
  };
  // What the summary reads from the records' database, refreshed in the background (state() never waits on it): the
  // composer's calls of today and the database's size.
  const records: { composerToday: { tracks: number; costUsd: number } | null; bytes: number } = { composerToday: null, bytes: 0 };
  const refreshRecords = async () => {
    if (!o.storage) return;
    try {
      if (o.usageFromRecords) await usage.refresh(USAGE_DAYS);
      records.composerToday = await o.storage.composerToday();
      records.bytes = await o.storage.size();
    } catch (err) {
      console.error(JSON.stringify({ records_failed: "summary", error: (err as Error)?.name || "Error" }));
    }
  };
  void refreshRecords();
  // The records' database, for the home tab: size, the warning threshold and the last backup.
  const storageState = () => {
    if (!o.storage) return null;
    const warnMb = controller.store.get().storage.warnMb;
    const bytes = records.bytes;
    return { bytes, warnMb, over: bytes > warnMb * 1024 * 1024, lastBackup: o.lastBackup ? o.lastBackup() : o.storage.lastBackup() };
  };
  const state = () => ({
    settings: controller.store.get(),
    // The settings' revision (#597): every save sends it back, and a stale one answers 409.
    rev: controller.store.rev(),
    screenMessageDefaults: screenMessageDefaults(),
    // What each setting's factory value is (#527): shown next to a changed setting, filled by "Valores de fábrica".
    settingsDefaults: factoryDefaults(controller.store.target),
    storage: storageState(),
    brain: controller.brainStatus(),
    block: controller.block(),
    visits: controller.visits(),
    // For the Inicio page: is a scene (the stream's browser) connected, and where the chat comes from.
    // The public site's feed (#331): its counters only, or null when it is off.
    health: { sceneConnected: controller.sceneClients() > 0, chat: o.chatInfo || { source: "none", connected: false }, music: controller.musicHealth(), musicSource: controller.musicSource?.() ?? null, publicFeed: controller.publicFeed?.() ?? null, librarySync: o.librarySync ? o.librarySync() : (o.library?.sync.status() ?? null) },
    sceneState,
    ...(o.extraState?.() || {}),
  });

  // A line is the bot's only when it comes from the radio's own channel with the prefix (the old ones too): a viewer named "Dilo Radio (IA)" is a viewer.
  const chatLine = (m: ChatMessage) => {
    const line = markBot(m, o.chat?.botChannel);
    keep(history, line, HISTORY);
    push("chat", line);
  };
  o.chat?.on("message", chatLine);
  o.chat?.on("reply", chatLine);
  // The kiosk's music changed (playing, silent, a recovery): Inicio redraws.
  controller.on("music", () => push("state", state()));
  // What plays now and from where (#569, "Qué música suena"): Música and Inicio redraw.
  controller.on("music_source", () => push("state", state()));
  controller.on("report", (r: RoundReport) => {
    keep(reports, r, REPORTS);
    push("report", r);
  });
  controller.on("usage", () => void refreshRecords().then(() => push("usage", usageNow())));
  controller.on("visits", (line) => push("visits", line));
  // The minutes and visits counters move without rounds: refresh the summary now and then.
  const usageTimer = setInterval(() => void refreshRecords().then(() => push("usage", usageNow())), USAGE_PUSH_MS);
  controller.on("next", (at: number) => push("next", { at, block: controller.block() }));
  controller.on("block", () => push("next", { at: controller.nextAt(), block: controller.block() }));
  controller.on("running", () => push("running", {}));
  controller.on("settings", (settings) => push("settings", { settings, rev: controller.store.rev(), brain: controller.brainStatus() }));
  controller.on("brain", (brain) => push("brain", brain));
  // The Actividad feed tells the same story as the public site's beach log: consecutive lines of one kind are one
  // group (scene/group-log.js). A line that joins the newest group comes with `extends`, so the page redraws that
  // group's line ("Pasaron varias personas ×3") instead of adding one; `line` is the line itself. The hello keeps
  // the raw lines too (`activity`), and the groups oldest first (`activityGroups`). A dev visit's lines are distinct
  // steps that name the visitor ("Rogelio espera a Estelita"), so `visit` folds only the same line repeated here.
  const activityGroups = () => grouping.groupLog(activity, ACTIVITY, { exact: ["visit"] }).map((g: SceneActivity & { count: number }) => ({ ...g, text: grouping.format(g) }));
  controller.on("activity", (a: SceneActivity) => {
    keep(activity, { ...a, at: Date.now() } as SceneActivity, ACTIVITY);
    const [newest] = activityGroups();
    push("activity", { ...newest, line: a.text, extends: newest.count > 1 });
  });
  controller.on("scene", (s: SceneState) => {
    sceneState = s;
    push("scene", s);
  });

  // Everything a page shows at once: the event stream's first event.
  const hello = () => ({ history, reports, activity, activityGroups: activityGroups().reverse(), next: controller.nextAt(), usage: usageNow(), ...state() });
  // A station's session starts (#598): what the page keeps is that session's, and the pages open get it at once.
  function restore(h: LiveHistory) {
    clearHistory();
    for (const m of h.chat.slice(-HISTORY)) history.push(markBot(m, o.chat?.botChannel));
    reports.push(...h.reports.slice(-REPORTS));
    activity.push(...h.activity.slice(-ACTIVITY));
    sceneState = h.sceneState;
    push("hello", hello());
  }
  // The station went away (#598): nobody knows what the scene does now.
  function forgetScene() {
    sceneState = null;
  }

  // For a fresh stream: what the page keeps is cleared too.
  function clearHistory() {
    history.length = 0;
    reports.length = 0;
    activity.length = 0;
  }

  // A request whose records failed (the database lost) answers 500 with the error's kind: never a crash, never its text.
  const server = http.createServer((req, res) =>
    handle(req, res).catch((err) => {
      console.error(JSON.stringify({ request_failed: (err as Error)?.name || "Error" }));
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      if (!res.writableEnded) res.end(JSON.stringify({ error: "the records could not be read or written" }));
    }),
  );
  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<unknown> {
    // The Listening room's scene files (an exact key of the map, GET or HEAD only) have their own budget (#389).
    const sceneFile = (req.method === "GET" || req.method === "HEAD") && SCENE_FILES.has(pathnameOf(req.url));
    const who: AdminIdentity | null = o.guard ? await o.guard.check(req, res, { sceneFile }) : { actor: "dev-local", ip: req.socket.remoteAddress || "", local: true };
    if (!who) return;
    const maxBody = o.guard?.maxBody;
    const body = () => readBody(req, maxBody);
    const url = new URL(req.url || "/", `http://${host}`);
    const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    const route = `${req.method} ${url.pathname}`;
    // Every change that went through is audited with who made it (settings with what changed, below).
    if (req.method !== "GET" && !AUDITED_WITH_DETAILS.has(route) && !COSTS_ROUTES.has(route)) {
      res.once("finish", () => {
        if (res.statusCode < 400) void o.guard?.audit(who, ACTIONS[route] || route);
      });
    }

    const file = req.method === "GET" ? staticFile(url.pathname) : null;
    if (file) {
      // The scene files are read-only and versioned with the deploy: a reload may take them from the browser's cache.
      res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": SCENE_FILES.has(url.pathname) ? "private, max-age=3600" : "no-cache" });
      res.end(fs.readFileSync(file));
      return;
    }

    switch (route) {
      case "GET /api/config":
        await controller.refresh?.();
        return json(200, {
          mode: o.mode,
          scenePort: o.scenePort,
          wsPort: o.wsPort,
          // Monitor drops them from the bot's lines, whose badge already says who wrote them (#531).
          botPrefixes: [BOT_PREFIX, ...LEGACY_BOT_PREFIXES],
          ranges: { ...RANGES, bpm: [catalog.BPM_MIN, catalog.BPM_MAX] },
          catalog: {
            estelita: catalog.ESTELITA,
            timesOfDay: catalog.TIMES_OF_DAY,
            genres: catalog.GENRES,
            vibes: catalog.VIBES,
            genreLabels: catalog.GENRE_LABELS,
            genreMoods: catalog.GENRE_MOODS,
            vibeLabels: catalog.VIBE_LABELS,
            // A genre's styles (#461) and their labels; the first is the genre alone and carries its name.
            styles: catalog.STYLES,
            styleLabels: Object.fromEntries(Object.entries(catalog.STYLES as Record<string, string[]>).map(([g, list]) => [g, Object.fromEntries(list.map((st, i) => [st, i === 0 ? catalog.GENRE_LABELS[g] : genres.get(g, st).name]))])),
            // Each genre's bpm range and the real tempo of one engine bpm (a bossa at 66 is ♩ = 132).
            tempo: Object.fromEntries(catalog.GENRES.map((g: string) => [g, { range: genres.get(g).tempo.range, real: genres.realTempo(g, 1) }])),
          },
          usage: usageNow(),
          ...(o.extraConfig?.() || {}),
          ...state(),
        });

      case "GET /api/events":
        await controller.refresh?.();
        if (res.destroyed) return; // the page left while the settings were read
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        clients.add(res);
        res.on("close", () => clients.delete(res));
        res.write(`event: hello\ndata: ${JSON.stringify(hello())}\n\n`);
        return;

      // Monitor (#392): the on-air frame's state, and the frame itself while it is live or stale. Only the one
      // FM_ONAIR_FRAME file, fixed at start: the query (the page's cache-buster) is ignored.
      case "GET /api/monitor/frame-status":
        return res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(frameStatus(o.onAirFrame)));

      case "GET /api/monitor/frame": {
        const frame = readFrame(o.onAirFrame);
        if (!frame) return res.writeHead(404, { "cache-control": "no-store" }).end();
        return res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "content-length": frame.length }).end(frame);
      }

      case "GET /api/usage":
        await refreshRecords();
        return json(200, usageNow());

      case "GET /api/storage":
        await refreshRecords();
        return json(200, storageState());

      case "POST /api/settings": {
        // Every save carries the revision it read (#597): a missing or stale one changes nothing and answers 409, so two
        // admins never overwrite each other.
        const { rev, ...patch } = ((await body()) || {}) as SettingsPatch & { rev?: unknown };
        await controller.refresh?.();
        if (typeof rev !== "number" || rev !== controller.store.rev()) return json(409, { error: STALE_SETTINGS, rev: controller.store.rev() });
        const before = controller.store.get();
        let after;
        try {
          after = await controller.store.save(patch, { rev, by: who.actor });
        } catch (err) {
          if (err instanceof StaleRevision) return json(409, { error: STALE_SETTINGS, rev: controller.store.rev() });
          if (err instanceof RangeError) return json(400, { error: (err as Error).message });
          return json(503, { error: "No se pudieron guardar los ajustes. Probá de nuevo en un rato.", rev: controller.store.rev() });
        }
        await o.guard?.audit(who, "settings.update", { target: Object.keys(patch).join(",").slice(0, 200), details: { changed: auditedPatch(patch, before, after) } });
        await o.storage?.security.record({ at: o.guard?.now() ?? Date.now(), type: "admin_settings", author: who.actor, details: { sections: Object.keys(patch), changes: settingsChanges(patch, before, after) } });
        for (const list of ["blockedAuthors", "blockedChannels", "blockedWords"] as const) {
          const { added, removed } = listChanges(before.moderation[list], after.moderation[list], listKey(list));
          // Handles and channels only as a count; words as they are.
          const what = (items: string[]) => (list === "blockedWords" ? { list, items } : { list, count: items.length });
          if (added.length) await o.storage?.security.record({ at: o.guard?.now() ?? Date.now(), type: "admin_block_added", author: who.actor, details: what(added) });
          if (removed.length) await o.storage?.security.record({ at: o.guard?.now() ?? Date.now(), type: "admin_block_removed", author: who.actor, details: what(removed) });
        }
        return json(200, state());
      }

      case "POST /api/round-now":
        if ((await controller.runNow()) === false) return json(503, { error: STATION_AWAY });
        return json(200, { ok: true });

      // The admin on its own (#598): the two steps an admin may ask a station for, run there through the music
      // watchdog's own paths. Development and the radio's own control server have none.
      case "POST /api/station/music-rebuild":
        if (!o.station) break;
        return (await o.station.musicRebuild()) ? json(200, { ok: true }) : json(503, { error: STATION_AWAY });
      case "POST /api/station/restart": {
        if (!o.station) break;
        const { step } = await body();
        if (!(RESTART_STEPS as readonly unknown[]).includes(step)) return json(400, { error: `step: ${RESTART_STEPS.join(", ")}` });
        if (!(await o.station.restart(step))) return json(503, { error: STATION_AWAY });
        await o.guard?.audit(who, ACTIONS[route], { target: step, details: { step } });
        return json(200, { ok: true });
      }

      // "Pasar al backlog": the name, its kind and its total go to the catalog backlog; then its status.
      case "POST /api/uncovered/promote": {
        if (!o.storage) break;
        const { kind, name } = await body();
        try {
          return json(200, await o.storage.promoteUncovered(String(kind || ""), String(name || "")));
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
      }
      // "Lo entendió mal": only while the control center has it on (it stores chat text, without the author).
      case "POST /api/review": {
        if (!o.storage) break;
        if (!controller.store.get().review.enabled) return json(403, { error: "review is off: turn it on in Configuración" });
        const { text, understood, expected, note } = await body();
        try {
          return json(200, await o.storage.addReview({ at: Date.now(), text, understood, expected, note }));
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
      }
      case "POST /api/review/delete": {
        if (!o.storage) break;
        const { id } = await body();
        return (await o.storage.deleteReview(Number(id))) ? json(200, { items: await o.storage.reviews() }) : json(404, { error: "no such case" });
      }
      // Sala de escucha: a track's rating, 1 to 5 or null to clear it, audited with the old and the new one.
      case "POST /api/tracks/rate": {
        if (!o.storage) break;
        const { id, rating } = await body();
        // A library track's rating is the manifest's (#485): one per recorded track, whichever play is rated.
        const libraryId = o.library && Number.isInteger(id) ? await o.storage.libraryIdOf(id) : null;
        if (libraryId && o.library) {
          let changed;
          try {
            changed = await o.library.rate(libraryId, rating === undefined ? null : rating);
          } catch (err) {
            return json(400, { error: (err as Error).message });
          }
          if (!changed) return json(404, { error: "no such track" });
          await o.guard?.audit(who, ACTIONS[route], { target: `track ${id}`, details: { id, libraryId, old: changed.old, rating: changed.track.rating } });
          return json(200, { id, old: changed.old, rating: changed.track.rating });
        }
        let rated;
        try {
          rated = await o.storage.rateTrack(Number.isInteger(id) ? id : NaN, rating === undefined ? undefined : rating);
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
        if (!rated) return json(404, { error: "no such track" });
        await o.guard?.audit(who, ACTIONS[route], { target: `track ${rated.id}`, details: { id: rated.id, old: rated.old, rating: rated.rating } });
        return json(200, rated);
      }
      // Sala de escucha: a demo's rating (#372), 1 to 5 or null, for a demo of the list; audited with what changed.
      case "POST /api/demos/rate": {
        if (!o.storage) break;
        const { genre, style, rating } = await body();
        let rated;
        try {
          rated = await o.storage.rateDemo(genre, style, rating === undefined ? undefined : rating);
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
        await o.guard?.audit(who, ACTIONS[route], { target: `demo ${rated.genre}${rated.style ? `/${rated.style}` : ""}`, details: rated });
        return json(200, rated);
      }
      case "POST /api/backlog/status": {
        if (!o.storage) break;
        const { id, status } = await body();
        try {
          return (await o.storage.setBacklogStatus(Number(id), String(status || ""))) ? json(200, { items: await o.storage.backlog() }) : json(404, { error: "no such item" });
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
      }
    }

    if (await handleLibrary(route, url, req, res, { library: o.library, settings: () => controller.store.get(), guard: o.guard, who, readBody: body })) return;
    if (o.storage && (await handleRecords(route, url, res, o.storage, Date.now, o.library))) return;
    if (o.storage) {
      if (route === "POST /api/costs/budgets") await controller.refresh?.();
      const engine = o.engine || { get: () => ENGINE_DEFAULTS };
      if (await handleCosts(route, url, res, { mode: o.mode, store: controller.store, storage: o.storage, engine, env: o.env ?? process.env, credentials: o.credentials, guard: o.guard, who, readBody: body })) return;
    }
    if (o.routes && (await o.routes(route, req, { json, readBody: body, push }))) return;
    res.writeHead(404).end();
  }

  const keepAlive = setInterval(() => {
    for (const res of clients) res.write(": sigue\n\n");
  }, SSE_KEEPALIVE_MS);
  keepAlive.unref();

  server.listen(o.port, host);
  return {
    server,
    push,
    clearHistory,
    restore,
    forgetScene,
    state,
    close() {
      clearInterval(usageTimer);
      clearInterval(keepAlive);
      server.close();
    },
  };
}
