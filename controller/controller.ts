// The round controller: reads a chat source, runs a round every ROUND_SECONDS, keeps the scene up to
// date through the WebSocket and writes one JSON log line per round. The control center's settings
// (controller/settings.ts) apply live: Claude on/off and its schedule, round length and caps, what goes
// on screen and moderation; every brain call is added to the usage meter (controller/usage.ts).
import { EventEmitter } from "node:events";
import { autopilotState } from "./autopilot.ts";
import type { Brain } from "./brain.ts";
import type { ChatSink, ChatSource } from "./chat.ts";
import type { Mode } from "./mode.ts";
import { createReplyLimiter } from "./reply.ts";
import { RoundRunner, type RoundReport, type SceneMessage } from "./round.ts";
import { RANGES, SettingsStore, brainStatus, type BrainStatus, type Settings } from "./settings.ts";
import type { UsageLog } from "./usage.ts";
import type { Interaction, InteractionKind } from "./validation.ts";
import { startWeather, type Weather } from "./weather.ts";
import { startSceneSocket } from "./ws.ts";

export type ControllerOptions = {
  chat: ChatSource;
  sink: ChatSink;
  brain: Brain;
  wsPort: number;
  roundSeconds: number; // defaults for a store created here; a given store wins
  maxPerHour: number;
  settings?: SettingsStore;
  usage?: UsageLog;
  mode?: Mode; // FM_MODE (controller/mode.ts); production when left out
  weather?: boolean; // fetch Mar de Ajó weather for the overlay (default on)
  log?: (line: string) => void;
};

export type RoundSettings = { roundSeconds: number; maxPerHour: number };

export type Controller = EventEmitter & {
  runner: RoundRunner;
  store: SettingsStore;
  nextAt(): number;
  runNow(): void;
  brainStatus(): BrainStatus;
  sceneClients(): number;
  mode: Mode;
  // The visit line: who is on the beach now and who waits.
  visits(): ReturnType<RoundRunner["visits"]>;
  // Development only (npm run dev); in production they throw.
  addVisit(kind: InteractionKind, name: string): Interaction | null;
  sendToScene(message: SceneMessage | { type: "dev"; [key: string]: unknown }): void;
  setWeather(weather: Omit<Weather, "type"> | null): void;
  configure(settings: Partial<RoundSettings>): void;
  settings(): RoundSettings;
  // A fresh stream: new round runner (round 1, no history, normal mode), new daily reply counter, real
  // weather, and a reset command for the scene. The control center's settings are kept. Development only.
  reset(): void;
  close(): void;
};

export const ROUND_SECONDS_RANGE = [...RANGES.roundSeconds];
export const MAX_PER_HOUR_RANGE = [...RANGES.maxPerHour];
const BRAIN_CHECK_MS = 15_000; // how often the schedule is looked at
const VISITS_CHECK_MS = 2_000; // how often a waiting visit to Estelita may start
const MINUTE_MS = 60_000; // the daily summary's time sample

export function logLine(report: RoundReport): string {
  return JSON.stringify({
    at: new Date(report.at).toISOString(),
    round: report.round ?? null,
    skipped: report.skipped ?? null,
    received: report.accepted.length + report.dropped.length + report.greetings.length,
    accepted: report.accepted.length,
    greetings: report.greetings.length,
    shown: report.shown?.length ?? 0,
    interactions: report.interactions?.map((i) => ({ kind: i.kind, author: i.author, name: i.name, ...(i.look && { look: i.look }) })) ?? [],
    visits: report.visits ? { tier: report.visits.tier, requesters: report.visits.requesters, planned: report.visits.planned.map((v) => v.kind) } : null,
    blocked: report.struck ?? [],
    filtered: report.dropped.map((d) => ({ author: d.message.author, reason: d.reason })),
    decision: report.decision ? { scene: report.decision.scene, music: report.decision.music, screen: report.decision.screen } : null,
    brain_ms: report.brainMs ?? null,
    tokens: report.usage ? { out: report.usage.outputTokens, usd: report.usage.costUsd } : null,
    errors: report.errors ?? [],
    mode: report.mode,
  });
}

export async function startController(options: ControllerOptions): Promise<Controller> {
  const events = new EventEmitter() as Controller;
  const log = options.log || ((line: string) => console.log(line));
  const mode: Mode = options.mode ?? "production";
  const devOnly = (what: string) => {
    if (mode !== "development") throw new Error(`${what} is development only; this controller runs in production`);
  };
  const store = options.settings || new SettingsStore({ defaults: { rounds: { roundSeconds: options.roundSeconds, maxPerHour: options.maxPerHour } } });
  let current: Settings = store.get();
  let brain: BrainStatus = brainStatus(current, Date.now());
  let nextAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let weatherOverride: Weather | null = null;

  const socket = await startSceneSocket(
    options.wsPort,
    (send) => {
      // First the mode: the scene turns its dev features on only when this says "development".
      send({ type: "hello", mode });
      for (const message of runner.snapshot()) send(message);
      const reading = weatherOverride || weather?.last();
      if (reading) send(reading);
      send({ type: "next_round", seconds: Math.max(1, Math.round((nextAt - Date.now()) / 1000)) });
    },
    // Development only: what happens on the beach ("activity") and who controls what ("scene").
    (report) => {
      if (mode === "development") events.emit(report.type === "activity" ? "activity" : "scene", report);
    },
  );
  function createRunner(): RoundRunner {
    const fresh = new RoundRunner({
      brain: options.brain,
      broadcast: socket.broadcast,
      reply: createReplyLimiter(options.sink, () => current.rounds.repliesPerDay),
      maxPerHour: current.rounds.maxPerHour,
      // Three messages wanting to hurt Estelita in a day: blocked, visible in the control center.
      block: (author) => {
        const list = current.moderation.blockedAuthors;
        if (!list.some((a) => a.toLowerCase() === author.toLowerCase())) store.update({ moderation: { blockedAuthors: [...list, author] } });
      },
      policy: () => ({
        brainOn: brain.on,
        onScreen: current.onScreen,
        blockedAuthors: current.moderation.blockedAuthors,
        blockedWords: current.moderation.blockedWords,
      }),
    });
    fresh.on("report", (report: RoundReport) => {
      if (fresh !== runner) return; // a round that was running when the stream was reset
      log(logLine(report));
      options.usage?.record(report);
      events.emit("report", report);
      if (options.usage) events.emit("usage", options.usage.today());
    });
    // Visits queued, played or dropped: into the summary, and the line to the control page.
    fresh.on("visits", (v: { queued?: number; done?: number; dropped?: number; line: unknown }) => {
      if (fresh !== runner) return;
      options.usage?.visit("queued", v.queued ?? 0, Date.now());
      options.usage?.visit("done", v.done ?? 0, Date.now());
      options.usage?.visit("dropped", v.dropped ?? 0, Date.now());
      events.emit("visits", v.line);
    });
    fresh.on("status", (status: string) => {
      if (fresh === runner && status === "autopilot") options.usage?.autopilotEntered(Date.now());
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

  // Claude on or off right now: by hand, by an override, or by the schedule.
  function checkBrain() {
    const next = brainStatus(current, Date.now());
    const changed = JSON.stringify(next) !== JSON.stringify(brain);
    brain = next;
    runner.refreshStatus();
    if (changed) events.emit("brain", brain);
  }
  const brainTimer = setInterval(checkBrain, BRAIN_CHECK_MS);
  const visitsTimer = setInterval(() => runner.playInteraction(), VISITS_CHECK_MS);

  // Once a minute, for the daily summary: what plays and who decides. Off or on autopilot, the scene plays the
  // autopilot's choice for the hour; otherwise the rounds' latest.
  const minuteTimer = setInterval(() => {
    const now = Date.now();
    const status = runner.status;
    const music = status === "normal" ? runner.music : autopilotState(now).music;
    options.usage?.minute({ at: now, genre: music.genre, vibe: music.vibe, brainOn: brain.on, status });
  }, MINUTE_MS);

  store.on("change", (next: Settings) => {
    const before = current;
    current = next;
    if (next.rounds.maxPerHour !== before.rounds.maxPerHour) runner.setMaxPerHour(next.rounds.maxPerHour);
    if (next.rounds.roundSeconds !== before.rounds.roundSeconds) schedule();
    checkBrain();
    events.emit("settings", next);
  });

  function schedule() {
    clearTimeout(timer);
    const seconds = current.rounds.roundSeconds;
    nextAt = Date.now() + seconds * 1000;
    socket.broadcast({ type: "next_round", seconds });
    events.emit("next", nextAt);
    timer = setTimeout(tick, seconds * 1000);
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
  checkBrain();
  function useRealWeather() {
    weatherOverride = null;
    const reading = weather?.last();
    if (reading) socket.broadcast(reading);
  }

  const controller = Object.assign(events, {
    store,
    mode,
    nextAt: () => nextAt,
    runNow: () => void tick(),
    brainStatus: () => ({ ...brain }),
    sceneClients: () => socket.clients(),
    visits: () => runner.visits(),
    addVisit(kind, name) {
      devOnly("addVisit");
      return runner.addVisit(kind, name);
    },
    sendToScene(message) {
      devOnly("sendToScene");
      socket.broadcast(message as SceneMessage);
    },
    setWeather(next) {
      devOnly("setWeather");
      weatherOverride = next ? { type: "weather", temperature: next.temperature, description: next.description } : null;
      const reading = weatherOverride || weather?.last();
      if (reading) socket.broadcast(reading);
    },
    configure(next) {
      store.update({ rounds: next });
    },
    settings: () => ({ roundSeconds: current.rounds.roundSeconds, maxPerHour: current.rounds.maxPerHour }),
    reset() {
      devOnly("reset");
      runner = createRunner();
      socket.broadcast({ type: "dev", command: "reset" } as unknown as SceneMessage);
      for (const message of runner.snapshot()) socket.broadcast(message);
      runner.refreshStatus();
      useRealWeather();
      schedule();
    },
    close() {
      clearTimeout(timer);
      clearInterval(brainTimer);
      clearInterval(visitsTimer);
      clearInterval(minuteTimer);
      weather?.stop();
      options.chat.stop();
      socket.close();
    },
  });
  // The runner changes on reset, so it is read through a getter.
  return Object.defineProperty(controller, "runner", { get: () => runner, enumerable: true }) as Controller;
}
