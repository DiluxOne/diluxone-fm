// The link between a station and the admin (#598): the only place that names its messages, used by both ends
// (controller/station-link.ts on the station, controller/station-hub.ts on the admin). The station opens one outbound
// WebSocket to the admin and tells it what the page shows live; the admin sends back a few commands. Both lists are
// closed: a message of another type, with a field that is not here or with a wrong one is dropped by whoever gets it.
//
// From the station: `snapshot` (the first message: its values and the page's bounded history), `event` (a controller
// event as it happens, with the values it changed), `values` (every 10 s at most), `result` (a command's answer) and,
// as binary messages, the on-air frame's JPEG. From the admin: LINK_COMMANDS, each with an id. No command carries a
// value to apply: on `settings_changed` the station reads its own row again and validates it as at start.
import type { BlockInfo, MusicSource } from "./controller.ts";
import type { ChatMessage } from "./chat.ts";
import type { DeployStatus } from "./deploy-status.ts";
import type { EngineSettings } from "./engine-settings.ts";
import type { LiveHistory } from "./control-server.ts";
import type { SyncStatus } from "./library-sync.ts";
import { RESTART_STEPS, type MusicHealthStatus, type RestartStep } from "./music-health.ts";
import { FRAME_MAX_BYTES } from "./onair-frame.ts";
import type { BrainStatus } from "./settings.ts";
import type { StreamKeys } from "./stream-config.ts";

export const LINK_PATH = "/api/station/link";
export const STATION_HEADER = "x-fm-station";
export const LINK_MAX_BYTES = 1 << 20; // one JSON message; a frame's own limit is the same (FRAME_MAX_BYTES)
export const COMMAND_MAX_BYTES = 4096; // a command is an id, a type and at most a step
export const PING_EVERY_MS = 15_000;
export const SILENT_MS = 45_000; // a link with no sign of the other end for this long is closed
export const VALUES_EVERY_MS = 10_000;
export const FRAME_EVERY_MS = 2_000;

// What the page shows of the radio that is not a setting or a record. Keys and credentials only as present or missing.
export type StationValues = {
  nextAt: number;
  block: BlockInfo | null;
  brain: BrainStatus;
  visits: unknown;
  sceneClients: number;
  musicHealth: MusicHealthStatus | null;
  musicSource: MusicSource | null;
  publicFeed: unknown;
  chat: { source: "simulated" | "youtube"; connected: boolean; botChannel: string };
  youtube: unknown; // YouTubeChat.status(): counts and ids, no message
  streamKeys: StreamKeys;
  engine: EngineSettings;
  credentials: { api: boolean; subscription: boolean };
  deploy: DeployStatus | null;
  librarySync: SyncStatus | null;
  lastBackup: { at: number; bytes: number } | null;
};

// The controller's events the page hears (`message` and `reply` are the chat's), and the settings' own news, which
// carries nothing: the admin reads the row again.
export const LINK_EVENTS = ["chat", "report", "activity", "scene", "music", "music_source", "usage", "visits", "next", "block", "running", "brain", "status", "settings"] as const;
export type LinkEvent = (typeof LINK_EVENTS)[number];

export type StationMessage =
  | { type: "snapshot"; values: StationValues; history: LiveHistory }
  | { type: "values"; values: StationValues }
  | { type: "event"; event: LinkEvent; data?: unknown; values?: StationValues }
  | { type: "result"; id: number; ok: boolean };

export const LINK_COMMANDS = ["settings_changed", "library_changed", "round_now", "music_rebuild", "restart"] as const;
export type LinkCommand = { type: "settings_changed" | "library_changed" | "round_now" | "music_rebuild" } | { type: "restart"; step: RestartStep };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const orNull = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const onlyKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
const flags = (v: unknown, keys: readonly string[]) => isObject(v) && onlyKeys(v, keys) && keys.every((k) => isBool(v[k]));

// ---- what the station says ----

const VALUES: Record<keyof StationValues, (v: unknown) => boolean> = {
  nextAt: isTime,
  block: orNull((v) => isObject(v) && ["number", "startedAt", "closesAt", "endsAt", "nextPassAt"].every((k) => isTime(v[k])) && isBool(v.closed)),
  brain: (v) => isObject(v) && isBool(v.on) && isText(v.reason, 40),
  visits: orNull((v) => isObject(v) && Array.isArray(v.waiting)),
  sceneClients: isTime,
  musicHealth: orNull(isObject),
  musicSource: orNull(isObject),
  publicFeed: orNull(isObject),
  chat: (v) => isObject(v) && onlyKeys(v, ["source", "connected", "botChannel"]) && (v.source === "youtube" || v.source === "simulated") && isBool(v.connected) && isText(v.botChannel, 100),
  youtube: orNull(isObject),
  streamKeys: (v) => flags(v, ["live", "test"]),
  engine: (v) => isObject(v) && isText(v.engine, 40) && (v.billing === "api" || v.billing === "subscription"),
  credentials: (v) => flags(v, ["api", "subscription"]),
  deploy: orNull(isObject),
  librarySync: orNull(isObject),
  lastBackup: orNull((v) => isObject(v) && onlyKeys(v, ["at", "bytes"]) && isTime(v.at) && isTime(v.bytes)),
};
const VALUE_KEYS = Object.keys(VALUES) as (keyof StationValues)[];
const isValues = (v: unknown): v is StationValues => isObject(v) && onlyKeys(v, VALUE_KEYS) && VALUE_KEYS.every((k) => VALUES[k](v[k]));

const isChat = (m: unknown): m is ChatMessage =>
  isObject(m) && onlyKeys(m, ["id", "author", "channel", "text", "at"]) && isText(m.id, 300) && isText(m.author, 300) && isText(m.channel, 100) && isText(m.text, 5000) && isTime(m.at);
const isReport = (r: unknown) => isObject(r) && isTime(r.at) && ["accepted", "dropped", "greetings"].every((k) => Array.isArray(r[k])) && isText(r.mode, 40);
const isActivity = (a: unknown) => isObject(a) && a.type === "activity" && isText(a.kind, 40) && isText(a.text, 300);
const isScene = (s: unknown) => isObject(s) && s.type === "scene_state" && isText(s.mode, 40) && isObject(s.music) && isObject(s.estelita);
const nothing = (v: unknown) => v === undefined;

// What each event carries. The rest of what an event changes rides in its `values`.
const EVENTS: Record<LinkEvent, (data: unknown) => boolean> = {
  chat: isChat,
  report: isReport,
  activity: isActivity,
  scene: isScene,
  visits: (v) => isObject(v) && Array.isArray(v.waiting),
  music: nothing,
  music_source: nothing,
  usage: nothing,
  next: nothing,
  block: nothing,
  running: nothing,
  brain: nothing,
  status: nothing,
  settings: nothing,
};

const isHistory = (h: unknown): h is LiveHistory =>
  isObject(h) && onlyKeys(h, ["chat", "reports", "activity", "sceneState"]) &&
  Array.isArray(h.chat) && h.chat.every(isChat) && Array.isArray(h.reports) && h.reports.every(isReport) && Array.isArray(h.activity) && h.activity.every(isActivity) && (h.sceneState === null || isScene(h.sceneState));

function parse(text: string, max: number): Record<string, unknown> | null {
  if (Buffer.byteLength(text) > max) return null;
  try {
    const m = JSON.parse(text);
    return isObject(m) ? m : null;
  } catch {
    return null;
  }
}

// A station's text message, or null for anything that is not in the list.
export function readStationMessage(text: string): StationMessage | null {
  const m = parse(text, LINK_MAX_BYTES);
  if (!m) return null;
  if (m.type === "snapshot") return onlyKeys(m, ["type", "values", "history"]) && isValues(m.values) && isHistory(m.history) ? (m as StationMessage) : null;
  if (m.type === "values") return onlyKeys(m, ["type", "values"]) && isValues(m.values) ? (m as StationMessage) : null;
  if (m.type === "result") return onlyKeys(m, ["type", "id", "ok"]) && Number.isInteger(m.id) && isBool(m.ok) ? (m as StationMessage) : null;
  if (m.type !== "event" || !onlyKeys(m, ["type", "event", "data", "values"])) return null;
  if (!(LINK_EVENTS as readonly unknown[]).includes(m.event) || !EVENTS[m.event as LinkEvent](m.data)) return null;
  return m.values === undefined || isValues(m.values) ? (m as StationMessage) : null;
}

// A binary message is the on-air frame and nothing else: a JPEG's first bytes, and no bigger than Monitor serves.
export const isFrame = (b: Buffer) => b.length > 3 && b.length <= FRAME_MAX_BYTES && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// ---- what the admin asks ----

export type CommandCheck = { ok: true; id: number; command: LinkCommand } | { ok: false; type: string };

// A command of the closed list, with its id and nothing else; or its type, cut to 40 characters, for the event that
// records the refusal (nothing else of the message is kept).
export function readCommand(text: string): CommandCheck {
  const m = parse(text, COMMAND_MAX_BYTES);
  const refused: CommandCheck = { ok: false, type: typeof m?.type === "string" ? m.type.slice(0, 40) : "(sin tipo)" };
  if (!m || !Number.isInteger(m.id) || !(LINK_COMMANDS as readonly unknown[]).includes(m.type)) return refused;
  if (m.type === "restart") {
    if (!onlyKeys(m, ["id", "type", "step"]) || !(RESTART_STEPS as readonly unknown[]).includes(m.step)) return refused;
    return { ok: true, id: m.id as number, command: { type: "restart", step: m.step as RestartStep } };
  }
  return onlyKeys(m, ["id", "type"]) ? { ok: true, id: m.id as number, command: { type: m.type } as LinkCommand } : refused;
}
