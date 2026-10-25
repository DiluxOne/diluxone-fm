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

test("reset: a fresh stream, as if the controller had just started", async () => {
  const chat = new SimulatedChat();
  let fail = false;
  const replies: string[] = [];
  chat.on("reply", (m) => replies.push(m.text));
  const decide = async (input: any) =>
    fail
      ? { ok: false as const, error: "down", usageLimit: false, durationMs: 0 }
      : {
          ok: true as const,
          durationMs: 1,
          decision: {
            round: input.round,
            groups: [{ request: "más olas", votes: 1, applied: true }],
            scene: { ...input.current_state.scene, waves: 0.8 },
            music: input.current_state.music,
            track_title: "Siesta en el médano",
            screen: `Ronda ${input.round} · ganaron las olas`,
            chat_reply: "Ganaron las olas.",
          },
        };
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: PORT + 1, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {} });
  try {
    const initial = { snapshot: controller.runner.snapshot(), settings: controller.settings(), scene: controller.runner.scene, music: controller.runner.music };

    // Play a while: a round with a new track and greetings, new settings, a forced weather and an outage.
    chat.post("@a", "más olas");
    chat.post("@b", "saludos desde Córdoba");
    await controller.runner.runRound();
    controller.configure({ roundSeconds: 10, maxPerHour: 60 });
    controller.setWeather({ temperature: 30, description: "despejado" });
    fail = true;
    for (let i = 0; i < 3; i++) {
      chat.post(`@c${i}`, "más rápido");
      await controller.runner.runRound();
    }
    assert.equal(controller.runner.mode, "autopilot");
    assert.notDeepEqual(controller.runner.snapshot(), initial.snapshot);

    const scene = await listen(PORT + 1);
    await settle();
    controller.reset();
    await settle();

    assert.deepEqual(controller.runner.snapshot(), initial.snapshot);
    assert.deepEqual(controller.settings(), initial.settings);
    assert.deepEqual(controller.runner.scene, initial.scene);
    assert.deepEqual(controller.runner.music, initial.music);
    assert.equal(controller.runner.mode, "normal");
    // The scene hears it: a reset command, the fresh state and a full countdown.
    assert.ok(scene.messages.some((m) => m.type === "dev" && m.command === "reset"));
    assert.deepEqual(scene.messages.filter((m) => m.type === "status").at(-1), { type: "status", mode: "normal" });
    assert.deepEqual(scene.messages.filter((m) => m.type === "next_round").at(-1), { type: "next_round", seconds: 30 });

    // Counting starts over: the next round is round 1 again and the bot replies.
    fail = false;
    const before = replies.length;
    chat.post("@d", "más olas");
    const report = await controller.runner.runRound();
    assert.equal(report.round, 1);
    await settle();
    assert.equal(replies.length, before + 1);
    scene.close();
  } finally {
    controller.close();
  }
});

test("tracks: the composer writes a sheet at start, on a genre change, and on request", async () => {
  const { createComposer } = await import("../controller/composer.ts");
  const { MUSIC_DEFAULTS } = await import("../controller/music-settings.ts");
  const chat = new SimulatedChat();
  const asked: any[] = [];
  const composer = createComposer({ brain: async () => ({ ok: false as const, error: "off", usageLimit: false, durationMs: 1 }), settings: () => MUSIC_DEFAULTS });
  const spying = { ...composer, compose: (ctx: any, hint?: string) => (asked.push({ ...ctx, hint }), composer.compose(ctx, hint)) };
  const decide = async (input: any) => ({
    ok: true as const,
    durationMs: 1,
    decision: {
      round: input.round,
      groups: [{ request: "cumbia", votes: 3, applied: true }],
      scene: input.current_state.scene,
      music: { ...input.current_state.music, genre: "cumbia" },
      track_title: "Cumbia del muelle",
      screen: "ganó la cumbia",
      chat_reply: null,
    },
  });
  const controller = await startController({ chat, sink: chat, brain: decide, wsPort: PORT + 2, roundSeconds: 30, maxPerHour: 20, weather: false, log: () => {}, composer: spying, musicSettings: () => MUSIC_DEFAULTS });
  try {
    await settle();
    assert.equal(asked.length, 1, "a sheet for the first track");
    const scene = await listen(PORT + 2);
    await settle();
    const first = scene.messages.find((m) => m.type === "track_sheet");
    assert.ok(first, "a scene that connects gets the current sheet");
    assert.equal(first.sheet.genre, "bossa");
    assert.deepEqual(scene.messages.find((m) => m.type === "track"), { type: "track", title: first.sheet.title, number: first.number });

    chat.post("@a", "pongan cumbia");
    controller.runNow();
    await settle();
    await settle();
    assert.equal(asked.length, 2);
    assert.equal(asked[1].genre, "cumbia");
    assert.equal(asked[1].hint, "Cumbia del muelle");
    const sheets = scene.messages.filter((m) => m.type === "track_sheet");
    assert.equal(sheets.at(-1).sheet.genre, "cumbia");
    assert.equal(sheets.at(-1).number, first.number + 1);

    const composed: any[] = [];
    controller.on("composition", (c: any) => composed.push(c));
    controller.composeNow();
    await settle();
    assert.equal(composed.length, 1);
    assert.equal(composed[0].source, "procedural");
    assert.equal(composed[0].error, "off");
    scene.close();
  } finally {
    controller.close();
  }
});
