// A station that is not one (#598): it speaks the link's real protocol (controller/link-protocol.ts) to an admin, says
// what the test tells it to and keeps the commands it gets, answering each one as done.
import { WebSocket } from "ws";
import type { LiveHistory } from "../../controller/control-server.ts";
import { LINK_PATH, STATION_HEADER, type LinkEvent, type StationValues } from "../../controller/link-protocol.ts";

const MINUTE = 60_000;

export function stationValues(o: Partial<StationValues> = {}, now = Date.now()): StationValues {
  return {
    nextAt: now + 4 * MINUTE,
    block: { number: 7, startedAt: now - 5 * MINUTE, closesAt: now + 20 * MINUTE, endsAt: now + 25 * MINUTE, closed: false, nextPassAt: now + 4 * MINUTE, blockMinutes: 30, passMinutes: 5, closeMinutes: 5 },
    brain: { on: true, reason: "always" },
    visits: { now: { kind: "greet", name: "Rogelio" }, waiting: [], slots_left: 5 },
    sceneClients: 1,
    musicHealth: { state: "playing", since: now - MINUTE, lastRecovery: null, onAir: { db: -18, at: now }, onAirSilentSince: null, lastRestart: null, lateNotes: null, render: null } as StationValues["musicHealth"],
    musicSource: { setting: "library", playing: "library", title: "Cumbia arriba", reason: null },
    publicFeed: null,
    chat: { source: "youtube", connected: true, botChannel: "UCradio" },
    youtube: null,
    streamKeys: { live: true, test: false },
    engine: { engine: "api", billing: "api", roundModel: "haiku", roundEffort: "low", composerEffort: "medium", thinking: "adaptive" },
    credentials: { api: true, subscription: false },
    deploy: null,
    librarySync: { at: now, storage: "ok", verified: 1, missing: 0, downloaded: 0, mismatches: 0 },
    lastBackup: { at: now - 60 * MINUTE, bytes: 2048 },
    ...o,
  };
}
export const emptyHistory = (o: Partial<LiveHistory> = {}): LiveHistory => ({ chat: [], reports: [], activity: [], sceneState: null, ...o });
export const chatLine = (id: string, author: string, text: string, channel = `UC${id}`) => ({ id, author, channel, text, at: Date.now() });
// A JPEG as far as its first bytes, `size` long; `mark` tells one from the next.
export const jpeg = (mark: number, size = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, mark]), Buffer.alloc(size - 5)]);

export type FakeStation = Awaited<ReturnType<typeof connectStation>>;

// `url` is the admin's ws:// origin. Resolves once the admin accepted the link; rejects with { status } when it refused.
export async function connectStation(url: string, o: { token?: string; station?: string; values?: Partial<StationValues>; history?: Partial<LiveHistory>; snapshot?: boolean } = {}) {
  const headers: Record<string, string> = { [STATION_HEADER]: o.station ?? "mar-de-ajo" };
  if (o.token !== undefined) headers.authorization = `Bearer ${o.token}`;
  const ws = new WebSocket(`${url}${LINK_PATH}`, { headers });
  const commands: any[] = [];
  const closed = new Promise<number>((r) => ws.on("close", (code) => r(code)));
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("unexpected-response", (_req, res) => {
      res.resume();
      reject(Object.assign(new Error(`refused: ${res.statusCode}`), { status: res.statusCode }));
    });
    ws.once("error", reject);
  });
  ws.on("error", () => {});
  const send = (m: unknown) => ws.send(typeof m === "string" ? m : JSON.stringify(m));
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    commands.push(m);
    send({ type: "result", id: m.id, ok: true });
  });
  if (o.snapshot !== false) send({ type: "snapshot", values: stationValues(o.values), history: emptyHistory(o.history) });
  return {
    ws,
    commands,
    closed,
    send,
    event: (event: LinkEvent, data?: unknown, values?: StationValues) => send({ type: "event", event, ...(data !== undefined && { data }), ...(values && { values }) }),
    values: (values: Partial<StationValues>) => send({ type: "values", values: stationValues(values) }),
    frame: (bytes: Buffer) => ws.send(bytes),
    async close() {
      ws.terminate();
      await closed;
    },
  };
}
