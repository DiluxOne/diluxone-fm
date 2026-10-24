import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";

const PORT = 18_791;
const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });

function listen(port: number): Promise<{ messages: any[]; close: () => void }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const messages: any[] = [];
    ws.on("message", (data) => messages.push(JSON.parse(String(data))));
    ws.on("open", () => resolve({ messages, close: () => ws.close() }));
  });
}
const settle = () => new Promise((r) => setTimeout(r, 80));

test("dev controls: weather override, round settings and messages to the scene", async () => {
  const chat = new SimulatedChat();
  const controller = await startController({ chat, sink: chat, brain, wsPort: PORT, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {} });
  try {
    const scene = await listen(PORT);
    await settle();

    controller.setWeather({ temperature: 28, description: "despejado" });
    controller.sendToScene({ type: "dev", command: "life", kind: "dog" });
    await settle();
    assert.deepEqual(scene.messages.filter((m) => m.type === "weather").at(-1), { type: "weather", temperature: 28, description: "despejado" });
    assert.deepEqual(scene.messages.at(-1), { type: "dev", command: "life", kind: "dog" });

    // A scene that connects later gets the override too.
    const late = await listen(PORT);
    await settle();
    assert.deepEqual(late.messages.find((m) => m.type === "weather"), { type: "weather", temperature: 28, description: "despejado" });

    const before = controller.nextAt();
    controller.configure({ roundSeconds: 5, maxPerHour: 60 });
    await settle();
    assert.equal(controller.settings().roundSeconds, 5);
    assert.equal(controller.settings().maxPerHour, 60);
    assert.ok(controller.nextAt() < before);
    assert.deepEqual(scene.messages.filter((m) => m.type === "next_round").at(-1), { type: "next_round", seconds: 5 });

    assert.throws(() => controller.configure({ roundSeconds: 1 }));
    assert.throws(() => controller.configure({ maxPerHour: 0 }));
    scene.close();
    late.close();
  } finally {
    controller.close();
  }
});
