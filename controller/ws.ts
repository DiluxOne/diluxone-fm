// WebSocket server the scene connects to, on 127.0.0.1 only (docs/SPEC.md 3 and 7). The scene only ever
// writes back in dev mode (its activity and who controls what); those reports are validated and size-capped.
// A browser always says which page opens the socket (Origin): only the scene's and the control center's own get
// in, so no other web page can read what the scene gets (F-07). A client with no Origin is not a browser.
// Each socket is known by where its last music report said it is embedded: `sendToKiosk` reaches only the sockets
// whose page said "standalone" (the stream's browser), never Monitor, the preview or the lab (#428).
// Its HTTP server also serves the library's tracks to the scene (#485): GET /library/<id>, only an approved id of the
// manifest, by the id alone (never a path from the request), with CORS for those same origins.
// Held (#623): the controller listens from the top of its start, but greets nobody until the start is done. A scene
// that connects meanwhile waits, out of every broadcast and with its reports ignored, until `open()` greets it.
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { sendAudio, type Library } from "./library.ts";
import type { SceneMessage } from "./round.ts";
import { validateSceneReport, type SceneReport } from "./scene-report.ts";

const REPORT_MAX_BYTES = 2000;

export type SceneSocket = {
  broadcast(message: SceneMessage): void;
  sendToKiosk(message: SceneMessage): void;
  clients(): number; // scenes connected right now (the stream's browser, a preview)
  port(): number; // the port it listens on (a free one when asked for 0)
  open(): void; // greets the held scenes still connected, in the order they came, and every later one at once
  close(): void;
};

// The one shape a track request may have: a manifest id, nothing else (no dots, slashes, escapes or NUL).
const TRACK = /^\/library\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

// GET or HEAD /library/<id>: 404 unless the id is approved in the manifest; 403 for a browser page of another origin.
function serveTrack(req: http.IncomingMessage, res: http.ServerResponse, library: Library | undefined, origins: string[]): void {
  const origin = req.headers.origin;
  if (origin !== undefined && !origins.includes(origin)) {
    res.writeHead(403).end();
    return;
  }
  const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
  const pathname = String(req.url || "").split("?")[0];
  const match = req.method === "GET" || req.method === "HEAD" ? TRACK.exec(pathname) : null;
  const found = match && match[1].length <= 80 ? library?.resolve(match[1]) : null;
  if (!found || found.track.status !== "approved") {
    res.writeHead(404, cors).end();
    return;
  }
  sendAudio(req, res, found.file, cors);
}

export function startSceneSocket(
  port: number,
  onConnect: (send: (message: SceneMessage) => void) => void,
  onReport: (report: SceneReport) => void = () => {},
  origins: string[] = [],
  options: { library?: Library; held?: boolean } = {},
): Promise<SceneSocket> {
  // A plain request is a track or nothing (426, as the socket alone answered before).
  const web = http.createServer((req, res) => {
    if (String(req.url || "").startsWith("/library")) serveTrack(req, res, options.library, origins);
    else res.writeHead(426, { "content-type": "text/plain" }).end("Upgrade Required");
  });
  const server = new WebSocketServer({
    server: web,
    maxPayload: REPORT_MAX_BYTES,
    verifyClient: ({ req }, done) => {
      const origin = req.headers.origin;
      done(origin === undefined || origins.includes(origin), 403, "Forbidden");
    },
  });
  const embeds = new WeakMap<WebSocket, string>();
  // Only a greeted scene gets messages or is heard; one that connects while held waits in `waiting`.
  const greeted = new WeakSet<WebSocket>();
  let waiting: WebSocket[] | null = options.held ? [] : null;
  const live = (client: WebSocket) => client.readyState === WebSocket.OPEN && greeted.has(client);
  const greet = (socket: WebSocket) => {
    greeted.add(socket);
    onConnect((message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    });
  };
  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      if (!greeted.has(socket)) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data));
      } catch {
        return;
      }
      const report = validateSceneReport(parsed);
      if (report?.type === "music_state") embeds.set(socket, report.scene.embed);
      if (report) onReport(report);
    });
    socket.on("error", () => {});
    if (waiting) waiting.push(socket);
    else greet(socket);
  });
  return new Promise((resolve, reject) => {
    web.once("error", reject);
    web.listen({ port, host: "127.0.0.1" });
    web.once("listening", () =>
      resolve({
        broadcast(message) {
          const text = JSON.stringify(message);
          for (const client of server.clients) if (live(client)) client.send(text);
        },
        sendToKiosk(message) {
          const text = JSON.stringify(message);
          for (const client of server.clients) if (live(client) && embeds.get(client) === "standalone") client.send(text);
        },
        clients() {
          return [...server.clients].filter(live).length;
        },
        open() {
          const held = waiting ?? [];
          waiting = null;
          for (const client of held) if (client.readyState === WebSocket.OPEN) greet(client);
        },
        port() {
          return (web.address() as { port: number }).port;
        },
        close() {
          waiting = null;
          server.close();
          for (const client of server.clients) client.terminate();
          web.close();
          web.closeAllConnections?.();
        },
      }),
    );
  });
}
