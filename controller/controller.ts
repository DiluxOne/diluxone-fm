// The round controller: reads a chat source, runs a round every ROUND_SECONDS, keeps the scene up to
// date through the WebSocket and writes one JSON log line per round.
import { EventEmitter } from "node:events";
import type { Brain } from "./brain.ts";
import type { ChatSink, ChatSource } from "./chat.ts";
import { createReplyLimiter } from "./reply.ts";
import { RoundRunner, type RoundReport, type SceneMessage } from "./round.ts";
import { startWeather, type Weather } from "./weather.ts";
import { startSceneSocket } from "./ws.ts";

export type ControllerOptions = {
  chat: ChatSource;
  sink: ChatSink;
  brain: Brain;
  wsPort: number;
  roundSeconds: number;
  maxPerHour: number;
  weather?: boolean; // fetch Mar de Ajó weather for the overlay (default on)
  log?: (line: string) => void;
};

export type RoundSettings = { roundSeconds: number; maxPerHour: number };

export type Controller = EventEmitter & {
  runner: RoundRunner;
  nextAt(): number;
  runNow(): void;
  // Dev center only (npm run simulate): never used on air.
  sendToScene(message: SceneMessage | { type: "dev"; [key: string]: unknown }): void;
  setWeather(weather: Omit<Weather, "type"> | null): void;
  configure(settings: Partial<RoundSettings>): void;
  settings(): RoundSettings;
  // A fresh stream: new round runner (round 1, no history, normal mode), new daily reply counter, the
  // initial settings, real weather, and a reset command for the scene.
  reset(): void;
  close(): void;
};

export const ROUND_SECONDS_RANGE = [5, 3600];
export const MAX_PER_HOUR_RANGE = [1, 720];

export function logLine(report: RoundReport): string {
  return JSON.stringify({
    at: new Date(report.at).toISOString(),
    round: report.round ?? null,
    skipped: report.skipped ?? null,
    received: report.accepted.length + report.dropped.length + report.greetings.length,
    accepted: report.accepted.length,
    greetings: report.greetings.length,
    filtered: report.dropped.map((d) => ({ author: d.message.author, reason: d.reason })),
    decision: report.decision ? { scene: report.decision.scene, music: report.decision.music, screen: report.decision.screen } : null,
    brain_ms: report.brainMs ?? null,
    errors: report.errors ?? [],
    mode: report.mode,
  });
}

export async function startController(options: ControllerOptions): Promise<Controller> {
  const events = new EventEmitter() as Controller;
  const log = options.log || ((line: string) => console.log(line));
  let nextAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let weatherOverride: Weather | null = null;
  const initialSettings: RoundSettings = { roundSeconds: options.roundSeconds, maxPerHour: options.maxPerHour };
  const settings: RoundSettings = { ...initialSettings };

  const socket = await startSceneSocket(options.wsPort, (send) => {
    for (const message of runner.snapshot()) send(message);
    const reading = weatherOverride || weather?.last();
    if (reading) send(reading);
    send({ type: "next_round", seconds: Math.max(1, Math.round((nextAt - Date.now()) / 1000)) });
  });
  function createRunner(): RoundRunner {
    const fresh = new RoundRunner({
      brain: options.brain,
      broadcast: socket.broadcast,
      reply: createReplyLimiter(options.sink),
      maxPerHour: settings.maxPerHour,
    });
    fresh.on("report", (report: RoundReport) => {
      if (fresh !== runner) return; // a round that was running when the stream was reset
      log(logLine(report));
      events.emit("report", report);
    });
    return fresh;
  }
  let runner = createRunner();
  const weather =
    options.weather === false
      ? null
      : startWeather((reading) => {
          // A forced weather from the dev center wins over the real readings.
          if (!weatherOverride) socket.broadcast(reading);
        });
  options.chat.start((message) => runner.receive(message));

  function schedule() {
    clearTimeout(timer);
    nextAt = Date.now() + settings.roundSeconds * 1000;
    socket.broadcast({ type: "next_round", seconds: settings.roundSeconds });
    events.emit("next", nextAt);
    timer = setTimeout(tick, settings.roundSeconds * 1000);
  }

  async function tick() {
    clearTimeout(timer);
    events.emit("running");
    try {
      await runner.runRound();
    } finally {
      schedule();
    }
  }

  schedule();
  const controller = Object.assign(events, {
    nextAt: () => nextAt,
    runNow: () => void tick(),
    sendToScene(message) {
      socket.broadcast(message as SceneMessage);
    },
    setWeather(next) {
      weatherOverride = next ? { type: "weather", temperature: next.temperature, description: next.description } : null;
      const reading = weatherOverride || weather?.last();
      if (reading) socket.broadcast(reading);
    },
    configure(next) {
      const inRange = (v: number, [min, max]: number[]) => Number.isInteger(v) && v >= min && v <= max;
      if (next.roundSeconds !== undefined && !inRange(next.roundSeconds, ROUND_SECONDS_RANGE)) throw new RangeError("roundSeconds");
      if (next.maxPerHour !== undefined && !inRange(next.maxPerHour, MAX_PER_HOUR_RANGE)) throw new RangeError("maxPerHour");
      if (next.maxPerHour !== undefined) {
        settings.maxPerHour = next.maxPerHour;
        runner.setMaxPerHour(next.maxPerHour);
      }
      if (next.roundSeconds !== undefined) {
        settings.roundSeconds = next.roundSeconds;
        schedule();
      }
    },
    settings: () => ({ ...settings }),
    reset() {
      Object.assign(settings, initialSettings);
      runner = createRunner();
      socket.broadcast({ type: "dev", command: "reset" } as unknown as SceneMessage);
      for (const message of runner.snapshot()) socket.broadcast(message);
      controller.setWeather(null);
      schedule();
    },
    close() {
      clearTimeout(timer);
      weather?.stop();
      options.chat.stop();
      socket.close();
    },
  });
  // The runner changes on reset, so it is read through a getter.
  return Object.defineProperty(controller, "runner", { get: () => runner, enumerable: true }) as Controller;
}
