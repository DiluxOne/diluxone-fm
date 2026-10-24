// WebSocket server the scene connects to, on 127.0.0.1 only (docs/SPEC.md 3 and 7).
import { WebSocketServer, WebSocket } from "ws";
import type { SceneMessage } from "./round.ts";

export type SceneSocket = {
  broadcast(message: SceneMessage): void;
  close(): void;
};

export function startSceneSocket(port: number, onConnect: (send: (message: SceneMessage) => void) => void): Promise<SceneSocket> {
  const server = new WebSocketServer({ host: "127.0.0.1", port });
  server.on("connection", (socket) => onConnect((message) => socket.send(JSON.stringify(message))));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("listening", () =>
      resolve({
        broadcast(message) {
          const text = JSON.stringify(message);
          for (const client of server.clients) if (client.readyState === WebSocket.OPEN) client.send(text);
        },
        close() {
          server.close();
        },
      }),
    );
  });
}
