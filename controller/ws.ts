// WebSocket server the scene connects to, on 127.0.0.1 only (docs/SPEC.md 3 and 7). The scene only ever
// writes back in dev mode (its activity and who controls what); those reports are validated and size-capped.
import { WebSocketServer, WebSocket } from "ws";
import type { SceneMessage } from "./round.ts";
import { validateSceneReport, type SceneReport } from "./scene-report.ts";

const REPORT_MAX_BYTES = 2000;

export type SceneSocket = {
  broadcast(message: SceneMessage): void;
  clients(): number; // scenes connected right now (the stream's browser, a preview)
  close(): void;
};

export function startSceneSocket(
  port: number,
  onConnect: (send: (message: SceneMessage) => void) => void,
  onReport: (report: SceneReport) => void = () => {},
): Promise<SceneSocket> {
  const server = new WebSocketServer({ host: "127.0.0.1", port, maxPayload: REPORT_MAX_BYTES });
  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data));
      } catch {
        return;
      }
      const report = validateSceneReport(parsed);
      if (report) onReport(report);
    });
    socket.on("error", () => {});
    onConnect((message) => socket.send(JSON.stringify(message)));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("listening", () =>
      resolve({
        broadcast(message) {
          const text = JSON.stringify(message);
          for (const client of server.clients) if (client.readyState === WebSocket.OPEN) client.send(text);
        },
        clients() {
          return [...server.clients].filter((c) => c.readyState === WebSocket.OPEN).length;
        },
        close() {
          server.close();
        },
      }),
    );
  });
}
