// The station's side of the link (#598, controller/link-protocol.ts): one outbound WebSocket to the admin
// (FM_ADMIN_URL), signed with a token of the machine's managed identity for the admin's app (FM_ADMIN_AUDIENCE). Over
// it goes what the control center shows live: a snapshot on connecting, each of the controller's events as it happens,
// the values that change on their own every 10 s and the on-air frame every 2 s. The radio never waits on it: every
// call here is fire and forget, nothing is queued while the link is down (the next snapshot tells everything), and a
// frame is left out when the socket is behind. With the admin down it tries again from a second up to a minute apart.
import type { EventEmitter } from "node:events";
import { WebSocket } from "ws";
import grouping from "../scene/group-log.js";
import type { ChatMessage } from "./chat.ts";
import type { LiveHistory } from "./control-server.ts";
import type { Clock, Controller } from "./controller.ts";
import { FRAME_EVERY_MS, LINK_MAX_BYTES, LINK_PATH, PING_EVERY_MS, SILENT_MS, STATION_HEADER, VALUES_EVERY_MS, readCommand, type LinkCommand, type LinkEvent, type StationMessage, type StationValues } from "./link-protocol.ts";
import { frameStatus, readFrame } from "./onair-frame.ts";
import type { Library } from "./library.ts";
import type { SecurityInput } from "./security.ts";
import { recordSecurityEvent } from "./store/events.ts";
import type { RoundReport } from "./round.ts";
import type { SceneActivity } from "./scene-report.ts";
import type { UsageLog } from "./usage.ts";

const HISTORY = 300; // as the control center keeps them (controller/control-server.ts)
const REPORTS = 30;
const BEHIND_BYTES = 1 << 20; // a frame is left out over this much not sent yet
const STUCK_BYTES = 8 << 20; // and over this much the link is closed: a snapshot costs less than catching up
const CONNECT_MS = 15_000;
const TOKEN_MS = 20_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
const HELD_MS = 60_000; // a link that held this long was a good one: the next pause starts from a second
const REFUSED_EVERY_MS = 60_000;
const REFRESH_EVERY_MS = 30_000;
const INCOMING_MAX_BYTES = 64 * 1024; // the admin only sends commands

// What this process knows of the station besides the controller: read at every send, never a key or a token's value.
export type StationExtras = Pick<StationValues, "youtube" | "streamKeys" | "engine" | "credentials" | "deploy" | "librarySync" | "lastBackup"> & { chat: { source: "simulated" | "youtube"; connected: boolean } };
export type StationLinkOptions = {
  url: string; // the admin's origin (adminLinkFromEnv)
  station: string;
  token: () => Promise<string>; // the managed identity's, for the admin's app (managedToken)
  controller: Controller;
  chat: EventEmitter & { botChannel?: string };
  usage?: UsageLog;
  library?: Pick<Library, "reload" | "syncNow">;
  extras: () => StationExtras;
  frame?: string; // FM_ONAIR_FRAME
  clock?: Clock;
  now?: () => number; // what the refusals' minute is told by; the clock's by default
  record?: (event: SecurityInput) => void; // recordSecurityEvent by default
  log?: (line: string) => void;
};
export type StationLink = { connected(): boolean; stop(): void };

const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

// FM_ADMIN_URL and FM_ADMIN_AUDIENCE, or null without the first: the station has no admin to connect to. Only a bare
// wss:// origin is taken: its certificate is what says that who gets the token is the admin. The reasons name the
// variables, never their values.
export function adminLinkFromEnv(env: Record<string, string | undefined>): { url: string; audience: string } | null {
  const url = (env.FM_ADMIN_URL || "").trim();
  if (!url) return null;
  let origin = "";
  try {
    const u = new URL(url);
    if (u.protocol === "wss:") origin = `wss://${u.host}`;
  } catch {}
  if (origin !== url) throw new Error("FM_ADMIN_URL must be a bare wss:// origin, e.g. wss://admin.example.com");
  const audience = (env.FM_ADMIN_AUDIENCE || "").trim();
  if (!audience) throw new Error("FM_ADMIN_URL needs FM_ADMIN_AUDIENCE, the admin's app (api://<client id>)");
  return { url, audience };
}

// The managed identity's token for the admin's app; @azure/identity keeps it and renews it before it expires.
export function managedToken(audience: string, credential?: { getToken(scope: string, o?: unknown): Promise<{ token: string } | null> }): () => Promise<string> {
  return async () => {
    if (!credential) {
      const { DefaultAzureCredential } = await import("@azure/identity");
      credential = new DefaultAzureCredential();
    }
    const t = await credential.getToken(`${audience}/.default`, { abortSignal: AbortSignal.timeout(TOKEN_MS) });
    if (!t?.token) throw new Error("the managed identity gave no token");
    return t.token;
  };
}

export function startStationLink(o: StationLinkOptions): StationLink {
  const clock = o.clock ?? REAL_CLOCK;
  const log = o.log ?? ((line: string) => console.log(line));
  const { controller, chat } = o;
  let ws: WebSocket | null = null; // the open link, once its snapshot is sent
  let stopped = false;
  let sentValues = "";
  let frameAt: number | null = null;
  let heardAt = 0; // the admin's last ping
  const timers = new Set<unknown>();

  const say = (fields: Record<string, unknown>) => log(JSON.stringify({ admin_link: fields }));
  // Nothing that fails here reaches the radio.
  const safely = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      say({ failed: what, error: (err as Error)?.name || "Error" });
    }
  };
  function every(ms: number, what: string, fn: () => void) {
    const tick = () => {
      timers.delete(handle);
      if (stopped) return;
      safely(what, fn);
      handle = clock.setTimeout(tick, ms);
      timers.add(handle);
    };
    let handle = clock.setTimeout(tick, ms);
    timers.add(handle);
  }

  // ---- what the page keeps, bounded, for the next snapshot ----
  const history: LiveHistory = { chat: [], reports: [], activity: [], sceneState: null };
  const keep = <T>(list: T[], item: T, max: number) => {
    list.push(item);
    if (list.length > max) list.shift();
  };

  function values(): StationValues {
    const x = o.extras();
    return {
      nextAt: controller.nextAt(),
      block: controller.block(),
      brain: controller.brainStatus(),
      visits: controller.visits(),
      sceneClients: controller.sceneClients(),
      musicHealth: controller.musicHealth(),
      musicSource: controller.musicSource(),
      publicFeed: controller.publicFeed(),
      youtube: x.youtube,
      streamKeys: x.streamKeys,
      engine: x.engine,
      credentials: x.credentials,
      deploy: x.deploy,
      librarySync: x.librarySync,
      lastBackup: x.lastBackup && { at: x.lastBackup.at, bytes: x.lastBackup.bytes },
      chat: { ...x.chat, botChannel: chat.botChannel || "" },
    };
  }

  // Sent only while the link is open; a message over the limit is left out, and a link that far behind is closed.
  function send(m: StationMessage) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > STUCK_BYTES) return ws.terminate();
    const text = JSON.stringify(m);
    if (Buffer.byteLength(text) <= LINK_MAX_BYTES) ws.send(text);
    else say({ dropped: m.type, reason: "too big" });
  }
  function event(name: LinkEvent, data?: unknown, withValues = false) {
    if (!ws) return;
    safely(name, () => {
      const v = withValues ? values() : undefined;
      if (v) sentValues = JSON.stringify(v);
      send({ type: "event", event: name, ...(data !== undefined && { data }), ...(v && { values: v }) });
    });
  }

  const listeners: [EventEmitter, string, (...args: any[]) => void][] = [];
  const on = (from: EventEmitter, name: string, fn: (...args: any[]) => void) => {
    from.on(name, fn);
    listeners.push([from, name, fn]);
  };
  // Only the message's own fields: whatever else a source hangs on it stays here.
  const chatLine = ({ id, author, channel, text, at }: ChatMessage) => {
    const line = { id, author, channel, text, at };
    keep(history.chat, line, HISTORY);
    event("chat", line);
  };
  on(chat, "message", chatLine);
  on(chat, "reply", chatLine);
  on(chat, "status", () => event("status", undefined, true));
  on(controller, "report", ({ input: _, ...report }: RoundReport) => {
    keep(history.reports, report as RoundReport, REPORTS); // what Claude received stays on the station: the page does not show it
    event("report", report);
  });
  on(controller, "beach_log", (line: { kind: string; text: string }) => {
    const activity = { type: "activity", kind: line.kind, text: line.text, at: clock.now() } as SceneActivity;
    keep(history.activity, activity, grouping.MAX_LINES);
    event("activity", activity);
  });
  on(controller, "visits", (line) => event("visits", line, true));
  for (const name of ["music", "music_source", "next", "block", "running", "brain"] as const) on(controller, name, () => event(name, undefined, true));
  // The admin reads both from the database: told once what changed is written.
  on(controller, "usage", () => void (o.usage?.flush() ?? Promise.resolve()).then(() => event("usage")));
  on(controller, "settings", () => void controller.store.flush().then(() => event("settings")));

  // The snapshot, its oldest lines left out until it fits in one message.
  function snapshot(): string {
    const v = values();
    const h = { ...history };
    for (;;) {
      const text = JSON.stringify({ type: "snapshot", values: v, history: h });
      if (Buffer.byteLength(text) <= LINK_MAX_BYTES || !(h.chat.length + h.reports.length + h.activity.length)) {
        sentValues = JSON.stringify(v);
        return text;
      }
      const half = <T>(list: T[]) => list.slice(Math.ceil(list.length / 2));
      Object.assign(h, { chat: half(h.chat), reports: half(h.reports), activity: half(h.activity) });
    }
  }

  every(VALUES_EVERY_MS, "values", () => {
    if (!ws) return;
    const v = values();
    if (JSON.stringify(v) === sentValues) return;
    sentValues = JSON.stringify(v);
    send({ type: "values", values: v });
  });
  every(FRAME_EVERY_MS, "frame", () => {
    if (!ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > BEHIND_BYTES) return;
    // Only a frame that is live: the admin tells its age from when it came.
    const status = frameStatus(o.frame);
    if (status.state !== "live" || status.at === frameAt) return;
    const bytes = readFrame(o.frame);
    if (!bytes) return;
    frameAt = status.at;
    ws.send(bytes);
  });

  // ---- what the admin asks (the closed list of controller/link-protocol.ts) ----
  const record = o.record ?? recordSecurityEvent;
  const now = o.now ?? clock.now;
  let refusedAt = -Infinity;

  // Each through the radio's own path: true once it was asked for. None applies a value that came with it.
  async function run(command: LinkCommand): Promise<boolean> {
    switch (command.type) {
      case "settings_changed":
        await controller.store.refresh();
        return true;
      case "library_changed":
        await o.library?.reload();
        void o.library?.syncNow();
        return Boolean(o.library);
      case "round_now":
        controller.runNow();
        return true;
      case "music_rebuild":
        controller.rebuildMusic();
        return true;
      case "restart":
        return controller.requestRestart(command.step);
    }
  }
  function hear(data: Buffer, binary: boolean) {
    const read = readCommand(binary ? "" : data.toString());
    if (!read.ok) {
      // Dropped, with its type alone on record, and one event a minute at most: a hostile admin fills nothing.
      if (now() - refusedAt < REFUSED_EVERY_MS) return;
      refusedAt = now();
      return record({ type: "station_command_refused", severity: "high", details: { type: read.type } });
    }
    const { id, command } = read;
    run(command)
      .catch((err) => (say({ failed: command.type, error: (err as Error)?.name || "Error" }), false))
      .then((ok) => safely("result", () => send({ type: "result", id, ok })));
  }

  // ---- connecting, and connecting again: never awaited by anyone, from a second up to a minute apart ----
  let delay = RETRY_MIN_MS;
  let attempts = 0;
  let down = false; // said once when it goes down, not at every attempt
  let retry: unknown;
  let giveUp: unknown;

  function connect() {
    let over = false;
    let socket: WebSocket | null = null;
    let openedAt: number | null = null;
    attempts++;
    // This attempt is over (refused, silent, closed): the next one after a pause that doubles, from a second again
    // once a link held for a while, so an admin that accepts and closes is not hammered either.
    const ended = (reason: string) => {
      if (over || stopped) return;
      over = true;
      clock.clearTimeout(giveUp);
      socket?.terminate();
      if (ws === socket) ws = null;
      if (!down) say({ state: "down", reason });
      down = true;
      if (openedAt !== null && clock.now() - openedAt >= HELD_MS) delay = RETRY_MIN_MS;
      retry = clock.setTimeout(connect, delay);
      delay = Math.min(delay * 2, RETRY_MAX_MS);
    };
    giveUp = clock.setTimeout(() => ended("no answer"), TOKEN_MS + CONNECT_MS);
    // The error's kind only: its message may name a host, an identity or a path.
    o.token().then((token) => {
      if (over || stopped) return;
      const headers = { authorization: `Bearer ${token}`, [STATION_HEADER]: o.station };
      socket = new WebSocket(`${o.url}${LINK_PATH}`, { headers, handshakeTimeout: CONNECT_MS, perMessageDeflate: false, maxPayload: INCOMING_MAX_BYTES, followRedirects: false });
      const mine = socket;
      let reason = "closed";
      mine.on("error", (err: NodeJS.ErrnoException) => (reason = err.code || "error")); // its close follows
      mine.on("unexpected-response", (_req, res) => {
        reason = `HTTP ${res.statusCode}`;
        mine.terminate();
      });
      mine.on("close", () => ended(reason));
      mine.on("ping", () => (heardAt = clock.now()));
      mine.on("message", (data, binary) => safely("command", () => hear(data as Buffer, binary)));
      mine.on("open", () => {
        if (over || stopped) return mine.terminate();
        clock.clearTimeout(giveUp);
        openedAt = heardAt = clock.now();
        frameAt = null;
        safely("snapshot", () => {
          mine.send(snapshot());
          ws = mine;
          down = false;
          say({ state: "connected", attempts });
          attempts = 0;
        });
        if (ws !== mine) return mine.terminate();
        refreshSettings(); // what an admin saved while the link was down
      });
    }).catch((err) => ended((err as Error)?.name || "Error"));
  }
  every(PING_EVERY_MS, "silence", () => {
    if (ws && clock.now() - heardAt > SILENT_MS) ws.terminate();
  });

  // The settings have two writers now: read again every 30 s, as the library is, so a save made while the link is down
  // applies all the same.
  function refreshSettings() {
    controller.store.refresh().catch((err) => say({ failed: "settings", error: (err as Error)?.name || "Error" }));
  }
  every(REFRESH_EVERY_MS, "settings", refreshSettings);

  connect();

  return {
    connected: () => ws !== null,
    stop() {
      stopped = true;
      for (const t of [...timers, retry, giveUp]) clock.clearTimeout(t);
      for (const [from, name, fn] of listeners) from.off(name, fn);
      ws?.terminate();
      ws = null;
    },
  };
}
