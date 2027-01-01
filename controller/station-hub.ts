// The admin's side of the link (#598, controller/link-protocol.ts): the station opens the WebSocket, never the other
// way, on LINK_PATH of the admin's own server. The token is checked before the upgrade is accepted
// (controller/station-auth.ts), so a refused one opens no socket and leaves a `high` event with its reason. What the station says goes to the stand-in for the
// radio (controller/remote-radio.ts) after the closed list is checked; what the admin asks goes back with an id and
// waits for its answer. One link per station: a new one replaces the last. It closes when its token expires (the
// station comes back with a new one) and when the other end says nothing for SILENT_MS.
import type http from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { isFrame, LINK_MAX_BYTES, LINK_PATH, PING_EVERY_MS, readStationMessage, SILENT_MS, STATION_HEADER, type LinkCommand } from "./link-protocol.ts";
import type { RemoteRadio } from "./remote-radio.ts";
import type { StationVerifier } from "./station-auth.ts";

const COMMAND_MS = 10_000; // how long a command waits for its answer
const SNAPSHOT_MS = 10_000; // how long a new link may take to say its first message
const WARN_EVERY_MS = 60_000;
const REFUSED_KEPT = 1_000; // addresses and reasons remembered at once
const TIMER_MAX_MS = 2 ** 31 - 1;

export type StationHubOptions = {
  verifier: StationVerifier;
  radio: RemoteRadio;
  record?: (event: { type: "station_link_refused"; at: number; details: { reason: string } }) => void;
  now?: () => number;
  log?: (line: string) => void;
  pingMs?: number;
  silentMs?: number;
};
export type StationHub = { attach(server: http.Server): void; close(): void };

export function createStationHub(o: StationHubOptions): StationHub {
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const wss = new WebSocketServer({ noServer: true, maxPayload: LINK_MAX_BYTES, perMessageDeflate: false });
  let current: WebSocket | null = null;
  let droppedAt = -Infinity;
  const refusedAt = new Map<string, number>(); // address and reason → its last event

  function refuse(socket: Duplex, status: number) {
    const text = { 401: "Unauthorized", 403: "Forbidden", 404: "Not Found" }[status];
    socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  // One event a minute at most per address and reason: anyone can knock on this path. The reasons are a fixed list
  // (controller/station-auth.ts), never a value from the token.
  function recordRefusal(address: string, reason: string) {
    const key = `${address}|${reason}`;
    if (now() - (refusedAt.get(key) ?? -Infinity) < WARN_EVERY_MS) return;
    refusedAt.delete(key);
    refusedAt.set(key, now());
    if (refusedAt.size > REFUSED_KEPT) refusedAt.delete(refusedAt.keys().next().value as string);
    o.record?.({ type: "station_link_refused", at: now(), details: { reason } });
  }

  async function upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => {});
    if ((req.url || "").split("?")[0] !== LINK_PATH) return refuse(socket, 404);
    const [, token] = /^Bearer ([\w.~+/-]+=*)$/i.exec(String(req.headers.authorization || "")) ?? [];
    const station = req.headers[STATION_HEADER];
    const check = await o.verifier.verify(token, typeof station === "string" ? station : undefined);
    if (!check.ok) {
      recordRefusal(req.socket.remoteAddress || "", check.reason);
      return refuse(socket, check.status);
    }
    if (socket.destroyed) return;
    wss.handleUpgrade(req, socket, head, (ws) => session(ws, check.expiresAt));
  }

  // One station's link, from the upgrade to its close. It is the station's session once its snapshot came.
  function session(ws: WebSocket, expiresAt: number) {
    let seenAt = Date.now();
    let nextId = 0;
    const waiting = new Map<number, (ok: boolean) => void>();
    const send = (command: LinkCommand) =>
      new Promise<boolean>((resolve) => {
        if (ws.readyState !== ws.OPEN) return resolve(false);
        const id = ++nextId;
        const timer = setTimeout(() => done(false), COMMAND_MS);
        const done = (ok: boolean) => {
          clearTimeout(timer);
          waiting.delete(id);
          resolve(ok);
        };
        waiting.set(id, done);
        ws.send(JSON.stringify({ id, ...command }));
      });

    const first = setTimeout(() => ws.close(4002, "no snapshot"), SNAPSHOT_MS);
    const expiry = setTimeout(() => ws.close(4001, "token expired"), Math.min(TIMER_MAX_MS, Math.max(0, expiresAt - now())));
    const pinger = setInterval(() => {
      if (Date.now() - seenAt > (o.silentMs ?? SILENT_MS)) ws.terminate();
      else ws.ping();
    }, o.pingMs ?? PING_EVERY_MS);
    ws.on("pong", () => (seenAt = Date.now()));
    ws.on("error", () => {}); // its close follows

    ws.on("message", (data, binary) => {
      seenAt = Date.now();
      const bytes = data as Buffer;
      if (binary) return isFrame(bytes) ? void (current === ws && o.radio.frame(bytes)) : dropped("frame");
      const m = readStationMessage(bytes.toString());
      if (!m) return dropped("message");
      if (m.type === "result") return waiting.get(m.id)?.(m.ok);
      if (m.type === "snapshot") {
        clearTimeout(first);
        const last = current;
        current = ws;
        if (last && last !== ws) last.close(4000, "replaced");
        o.radio.connect(m.values, m.history, send);
        log(JSON.stringify({ station: o.radio.station, link: "connected" }));
      } else if (current !== ws) dropped("before its snapshot");
      else if (m.type === "values") o.radio.apply(m.values);
      else o.radio.hear(m.event, m.data, m.values);
    });

    ws.on("close", () => {
      clearTimeout(first);
      clearTimeout(expiry);
      clearInterval(pinger);
      for (const done of [...waiting.values()]) done(false);
      if (current !== ws) return; // replaced, or it never said its snapshot
      current = null;
      o.radio.disconnect();
      log(JSON.stringify({ station: o.radio.station, link: "disconnected" }));
    });
  }

  // Counts of what is not in the list: the kind only, never what it said, one line a minute at most.
  function dropped(what: string) {
    if (now() - droppedAt < WARN_EVERY_MS) return;
    droppedAt = now();
    log(JSON.stringify({ station: o.radio.station, link: "dropped", what }));
  }

  return {
    attach(server) {
      server.on("upgrade", (req, socket, head) => {
        upgrade(req, socket, head).catch((err) => {
          log(JSON.stringify({ link: "upgrade failed", error: (err as Error)?.name || "Error" }));
          socket.destroy();
        });
      });
    },
    close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
