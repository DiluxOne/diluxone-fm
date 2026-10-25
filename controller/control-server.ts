// The control center's web server, shared by both modes:
// - "production" (npm run control; on the VM later behind Cloudflare Tunnel + Access): status, Claude on/off and
//   its schedule, round settings, what goes on screen, moderation and the daily usage summary.
// - "development" (npm run dev): the same, plus the routes the dev center adds (emulated chat and audience,
//   scene controls, a fresh stream).
// It listens on 127.0.0.1 only. `authorize` is where an auth layer (a Cloudflare Access JWT check) plugs in.
import type { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import catalog from "../scene/catalog.js";
import type { Controller } from "./controller.ts";
import type { ChatMessage } from "./chat.ts";
import { handleRecords } from "./records-api.ts";
import type { RoundReport } from "./round.ts";
import type { SceneActivity, SceneState } from "./scene-report.ts";
import { RANGES } from "./settings.ts";
import type { Storage } from "./storage.ts";
import type { UsageLog } from "./usage.ts";

import type { Mode } from "./mode.ts";
export type { Mode };
export type Helpers = {
  json: (status: number, data: unknown) => void;
  readBody: () => Promise<Record<string, any>>;
  push: (event: string, data: unknown) => void;
};
export type ControlServerOptions = {
  mode: Mode;
  host?: string;
  port: number;
  scenePort: number;
  wsPort: number;
  controller: Controller;
  usage: UsageLog;
  storage?: Storage; // the records API: security events, rounds, stats and the audit log
  chat?: EventEmitter; // "message" and "reply" events, for the chat column
  chatInfo?: { source: "simulated" | "youtube"; connected: boolean };
  extraConfig?: () => Record<string, unknown>;
  extraState?: () => Record<string, unknown>;
  routes?: (route: string, req: http.IncomingMessage, helpers: Helpers) => Promise<boolean>;
  authorize?: (req: http.IncomingMessage) => boolean | Promise<boolean>;
};

const ROOT = path.join(import.meta.dirname, "..");
const HISTORY = 300;
const REPORTS = 30;
const ACTIVITY = 60;
const USAGE_DAYS = 7;
const TOP_REQUESTS = 10;
const USAGE_PUSH_MS = 60_000;
// The page: simulator/index.html at "/", and its scripts and styles by plain file name (no folders, no dots
// beyond the extension), so nothing else in the repo can be reached.
const PAGE_DIR = "simulator";
const ASSET = /^\/([a-z][a-z0-9-]*\.(js|css))$/;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
function staticFile(pathname: string): string | null {
  if (pathname === "/") return path.join(ROOT, PAGE_DIR, "index.html");
  const match = ASSET.exec(pathname);
  if (!match) return null;
  const file = path.join(ROOT, PAGE_DIR, match[1]);
  return fs.existsSync(file) ? file : null;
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

export function startControlServer(o: ControlServerOptions) {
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
    return { today, days: usage.lastDays(USAGE_DAYS), top: usage.topRequests(today.date, TOP_REQUESTS) };
  };
  // The SQLite file, for the home tab: size, the warning threshold and the last backup.
  const storageState = () => {
    if (!o.storage) return null;
    const warnMb = controller.store.get().storage.warnMb;
    const bytes = o.storage.size();
    return { bytes, warnMb, over: bytes > warnMb * 1024 * 1024, lastBackup: o.storage.lastBackup() };
  };
  const state = () => ({
    settings: controller.store.get(),
    storage: storageState(),
    brain: controller.brainStatus(),
    visits: controller.visits(),
    // For the Inicio page: is a scene (the stream's browser) connected, and where the chat comes from.
    health: { sceneConnected: controller.sceneClients() > 0, chat: o.chatInfo || { source: "none", connected: false } },
    sceneState,
    ...(o.extraState?.() || {}),
  });

  o.chat?.on("message", (m: ChatMessage) => {
    keep(history, m, HISTORY);
    push("chat", m);
  });
  o.chat?.on("reply", (m: ChatMessage) => {
    const line = { ...m, bot: true };
    keep(history, line, HISTORY);
    push("chat", line);
  });
  controller.on("report", (r: RoundReport) => {
    keep(reports, r, REPORTS);
    push("report", r);
  });
  controller.on("usage", () => push("usage", usageNow()));
  controller.on("visits", (line) => push("visits", line));
  // The minutes and visits counters move without rounds: refresh the summary now and then.
  const usageTimer = setInterval(() => push("usage", usageNow()), USAGE_PUSH_MS);
  controller.on("next", (at: number) => push("next", { at }));
  controller.on("running", () => push("running", {}));
  controller.on("settings", (settings) => push("settings", { settings, brain: controller.brainStatus() }));
  controller.on("brain", (brain) => push("brain", brain));
  controller.on("activity", (a: SceneActivity) => {
    keep(activity, { ...a, at: Date.now() } as SceneActivity, ACTIVITY);
    push("activity", activity.at(-1));
  });
  controller.on("scene", (s: SceneState) => {
    sceneState = s;
    push("scene", s);
  });

  // For a fresh stream: what the page keeps is cleared too.
  function clearHistory() {
    history.length = 0;
    reports.length = 0;
    activity.length = 0;
  }

  const server = http.createServer(async (req, res) => {
    if (o.authorize && !(await o.authorize(req))) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url || "/", `http://${host}`);
    const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    const route = `${req.method} ${url.pathname}`;

    const file = req.method === "GET" ? staticFile(url.pathname) : null;
    if (file) {
      res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": "no-cache" });
      res.end(fs.readFileSync(file));
      return;
    }

    switch (route) {
      case "GET /api/config":
        return json(200, {
          mode: o.mode,
          scenePort: o.scenePort,
          wsPort: o.wsPort,
          ranges: { ...RANGES, bpm: [catalog.BPM_MIN, catalog.BPM_MAX] },
          catalog: { estelita: catalog.ESTELITA, timesOfDay: catalog.TIMES_OF_DAY, genres: catalog.GENRES, vibes: catalog.VIBES, genreLabels: catalog.GENRE_LABELS, vibeLabels: catalog.VIBE_LABELS },
          usage: usageNow(),
          ...(o.extraConfig?.() || {}),
          ...state(),
        });

      case "GET /api/events":
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        clients.add(res);
        req.on("close", () => clients.delete(res));
        res.write(`event: hello\ndata: ${JSON.stringify({ history, reports, activity, next: controller.nextAt(), usage: usageNow(), ...state() })}\n\n`);
        return;

      case "GET /api/usage":
        return json(200, usageNow());

      case "GET /api/storage":
        return json(200, storageState());

      case "POST /api/settings": {
        const body = await readBody(req);
        try {
          controller.store.update(body);
        } catch (err) {
          return json(400, { error: (err as Error).message });
        }
        return json(200, state());
      }

      case "POST /api/round-now":
        controller.runNow();
        return json(200, { ok: true });
    }

    if (o.storage && (await handleRecords(route, url, res, o.storage))) return;
    if (o.routes && (await o.routes(route, req, { json, readBody: () => readBody(req), push }))) return;
    res.writeHead(404).end();
  });

  server.listen(o.port, host);
  return {
    server,
    push,
    clearHistory,
    state,
    close() {
      clearInterval(usageTimer);
      server.close();
    },
  };
}
