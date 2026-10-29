// The round controller: reads a chat source, runs a round every ROUND_SECONDS, keeps the scene up to
// date through the WebSocket and writes one JSON log line per round. The control center's settings
// (controller/settings.ts) apply live: Claude on/off and its schedule, round length and caps, what goes
// on screen and moderation; every brain call is added to the usage meter (controller/usage.ts).
import { EventEmitter } from "node:events";
import path from "node:path";
import { autopilotState } from "./autopilot.ts";
import type { Brain } from "./brain.ts";
import type { ChatSink, ChatSource } from "./chat.ts";
import type { Composer, Composition } from "./composer.ts";
import { MUSIC_DEFAULTS, type MusicSettings } from "./music-settings.ts";
import type { Mode } from "./mode.ts";
import { createReplyLimiter } from "./reply.ts";
import { RoundRunner, type RoundReport, type SceneMessage, type SecurityEvent, type Votes } from "./round.ts";
import { RANGES, SettingsStore, brainStatus, type BrainStatus, type Settings } from "./settings.ts";
import { BudgetWatch } from "./costs.ts";
import { ENGINE_DEFAULTS, type EngineSettings } from "./engine-settings.ts";
import { Pace, hourlyCap, type PaceState } from "./pace.ts";
import type { Storage } from "./storage.ts";
import { recordSecurityEvent } from "./store/events.ts";
import { argentinaDate, type Usage, type UsageLog } from "./usage.ts";
import type { Interaction, InteractionKind } from "./validation.ts";
import { startWeather, type Weather } from "./weather.ts";
import { startSceneSocket } from "./ws.ts";
import genres from "../scene/genres.js";
import sceneClock from "../scene/clock.js";

export type ControllerOptions = {
  chat: ChatSource;
  sink: ChatSink;
  brain: Brain;
  wsPort: number;
  roundSeconds: number; // defaults for a store created here; a given store wins
  maxPerHour: number | null;
  settings?: SettingsStore;
  usage?: UsageLog;
  storage?: Storage; // rounds, security events, pruning and backups (controller/storage.ts)
  backupUpload?: (file: string) => Promise<void>; // the off-site copy of each daily backup (Azure Blob, iteration 2)
  mode?: Mode; // FM_MODE (controller/mode.ts); production when left out
  weather?: boolean; // fetch Mar de Ajó weather for the overlay (default on)
  // Writes the track sheets; without it the scene's own generator does (standalone).
  composer?: Composer;
  musicSettings?: () => MusicSettings;
  // Where security events go (the store keeps them 30 days); without it they are only logged.
  recordSecurityEvent?: (event: SecurityEvent) => void;
  // How Claude is reached and paid (controller/engine-settings.ts), for the costs of each call.
  engine?: () => EngineSettings;
  // The round timer's clock; a fake one in tests.
  clock?: Clock;
  log?: (line: string) => void;
};

// The round behind a track: its number and the vote's counts per value (and its authors, only to scrub their names).
type TrackOrigin = { round: number; votes: Votes; authors: string[] };

export type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type RoundSettings = { roundSeconds: number; maxPerHour: number | null };
// The round interval right now and why (controller/pace.ts), for the control center.
export type PaceInfo = PaceState & { early: boolean; nextAt: number; hourlyCap: number; settings: Pick<Settings["rounds"], "roundSeconds" | "minSeconds" | "adaptive" | "earlyRound" | "maxPerHour"> };

export type Controller = EventEmitter & {
  runner: RoundRunner;
  store: SettingsStore;
  nextAt(): number;
  pace(): PaceInfo;
  runNow(): void;
  brainStatus(): BrainStatus;
  sceneClients(): number;
  mode: Mode;
  // The visit line: who is on the beach now and who waits.
  visits(): ReturnType<RoundRunner["visits"]>;
  // Development only (npm run dev); in production they throw.
  addVisit(kind: InteractionKind, name: string): Interaction | null;
  sendToScene(message: SceneMessage | { type: "dev"; [key: string]: unknown }): void;
  setWeather(weather: Partial<Omit<Weather, "type">> & { temperature: number; description: string } | null): void;
  // The dev center's clock ("Reloj de la radio"): the rounds read the same hour the scene shows. Development only.
  setClock(next: { hour: number | null; speed: number } | null): void;
  // A new track now (dev center), optionally with a title hint.
  composeNow(titleHint?: string): void;
  // The music the next track is composed for: "a mano" from the dev center, or the rounds and the autopilot.
  music(): { manual: boolean; genre: string; vibe: string; bpm: number };
  // Development only: the dev center holds the music "a mano" (or gives it back with auto). The controller
  // keeps it, composes for it and tells the scene, so the sheet and the scene always agree.
  setManualMusic(change: { auto: true } | { genre?: string; vibe?: string; bpm?: number }): void;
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
const PRUNE_CHECK_MS = 3_600_000; // the records are pruned once per Argentina day, checked hourly
const MINUTE_MS = 60_000; // the daily summary's time sample

// The round's line on stdout (journald on the VM): counts and kinds only. Never chat text, authors, names,
// the screen line (it can carry a viewer's own words) or the bot's reply (YouTube API data rules).
export function logLine(report: RoundReport): string {
  return JSON.stringify({
    at: new Date(report.at).toISOString(),
    round: report.round ?? null,
    skipped: report.skipped ?? null,
    received: report.accepted.length + report.dropped.length + report.greetings.length,
    accepted: report.accepted.length,
    greetings: report.greetings.length,
    shown: report.shown?.length ?? 0,
    interactions: report.interactions?.map((i) => ({ kind: i.kind, ...(i.look && { look: i.look }), ...(i.friend && { friend: i.friend }) })) ?? [],
    visits: report.visits ? { tier: report.visits.tier, requesters: report.visits.requesters, planned: report.visits.planned.map((v) => v.kind) } : null,
    blocked: report.struck?.length ?? 0,
    filtered: report.dropped.map((d) => ({ reason: d.reason })),
    decision: report.decision ? { scene: report.decision.scene, music: report.decision.music } : null,
    brain_ms: report.brainMs ?? null,
    tokens: report.usage ? { out: report.usage.outputTokens, usd: report.usage.costUsd } : null,
    normalized: report.normalized ?? null,
    withheld: report.withheld ?? null,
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
  // Claude off until this time because the monthly budget was spent (settings.budget.stopAtMonthly).
  let budgetStopUntil = 0;
  const budget = options.storage ? new BudgetWatch(options.storage) : null;
  const engine = options.engine || (() => ENGINE_DEFAULTS);
  // Past 80% of a budget: rounds go back to the default interval.
  let budgetTight = false;
  const clock = options.clock ?? REAL_CLOCK;
  let pace = new Pace();

  // Every Claude call (rounds and the composer) is kept for the costs, then the budget is checked.
  function recordCall(kind: "round" | "composer", c: { at: number; durationMs: number; usage?: Usage; ok: boolean; usageLimit: boolean }) {
    if (!options.storage || (!c.durationMs && !c.usage)) return; // no call went out (a missing credential)
    const u = c.usage;
    const e = engine();
    const callEngine = u?.engine || e.engine;
    options.storage.recordCall({
      at: c.at, kind, model: u?.model || "unknown", engine: callEngine, billing: callEngine === "api" ? "api" : e.billing, durationMs: c.durationMs,
      inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0, cacheReadTokens: u?.cacheReadTokens ?? 0, cacheCreationTokens: u?.cacheCreationTokens ?? 0,
      costUsd: u?.costUsd ?? 0, ok: c.ok, usageLimit: c.usageLimit,
    });
    checkBudget();
  }
  function checkBudget() {
    const r = budget!.check(current, Date.now());
    budgetTight = r.tight;
    if (r.stopUntil && r.stopUntil !== budgetStopUntil) {
      budgetStopUntil = r.stopUntil;
      checkBrain();
    }
  }
  let nextAt = 0;
  let timer: unknown;
  let paceState: PaceState = { seconds: current.rounds.roundSeconds, reason: "", perMinute: 0, stretched: false };
  let early = false;
  let running = false;
  let lastRoundAt = clock.now();
  let slowdownOn = "";
  let weatherOverride: Weather | null = null;

  const socket = await startSceneSocket(
    options.wsPort,
    (send) => {
      // First the mode: the scene turns its dev features on only when this says "development".
      send({ type: "hello", mode });
      send({ type: "messages", items: current.screenMessages.items });
      for (const message of runner.snapshot()) send(message);
      // A scene that (re)loads while the dev center holds the music "a mano" gets it before the sheet for it.
      if (manualMusic) send({ type: "dev", command: "music", ...manualMusic } as unknown as SceneMessage);
      if (sheetMessage) send(sheetMessage);
      const reading = weatherOverride || weather?.last();
      if (reading) send(reading);
      send({ type: "next_round", seconds: Math.max(1, Math.round((nextAt - clock.now()) / 1000)) });
    },
    // Development only: what happens on the beach ("activity") and who controls what ("scene").
    (report) => {
      if (mode !== "development") return;
      events.emit(report.type === "activity" ? "activity" : "scene", report);
      // The scene says whether the sheet we sent started or did not fit what it plays.
      if (report.type === "activity" && (report.kind === "track_started" || report.kind === "track_skipped")) {
        events.emit("track_result", { number: report.track ?? null, started: report.kind === "track_started", text: report.text, at: Date.now() });
      }
    },
  );
  function createRunner(): RoundRunner {
    const fresh = new RoundRunner({
      brain: options.brain,
      broadcast: socket.broadcast,
      reply: createReplyLimiter(options.sink, () => current.rounds.repliesPerDay, Date.now, (day) =>
        options.storage?.security.record({ type: "reply_cap", details: { day, cap: current.rounds.repliesPerDay } }),
      ),
      maxPerHour: hourlyCap(current.rounds),
      // The sky and the hour are real; the waves stay within what the (real or simulated) weather allows.
      weather: () => weatherOverride || weather?.last() || null,
      // Three messages wanting to hurt Estelita in a day: blocked, visible in the control center.
      recordSecurityEvent: (event) => {
        if (fresh !== runner) return;
        if (options.recordSecurityEvent) options.recordSecurityEvent(event);
        else log(JSON.stringify({ security: { at: new Date(event.at).toISOString(), reason: event.reason } })); // no author in the logs
        events.emit("security", event);
      },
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
      // A round that changes the music gets a new track, unless the dev center holds the music "a mano".
      // The style an artist request asked for holds for every track until the music changes without one.
      ...(options.composer
        ? {
            onMusic: (change: { music: { genre: string; vibe: string }; titleHint?: string; style?: string; round: number; votes: Votes; authors: string[] }) => {
              style = change.style ? { id: change.style, genre: change.music.genre, vibe: change.music.vibe } : null;
              void (manualMusic || newTrack(change.titleHint, false, { round: change.round, votes: change.votes, authors: change.authors }));
            },
          }
        : {}),
    });
    fresh.on("report", (report: RoundReport) => {
      if (fresh !== runner) return; // a round that was running when the stream was reset
      log(logLine(report));
      options.usage?.record(report);
      if (options.storage) {
        options.storage.recordRound(report);
        options.storage.recordUncovered(report);
        options.storage.security.fromReport(report, { blockedAuthors: current.moderation.blockedAuthors });
        if (report.brainMs !== undefined) {
          recordCall("round", { at: report.at, durationMs: report.brainMs, usage: report.usage, ok: !report.errors?.length, usageLimit: Boolean(report.usageLimit) });
        }
      }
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

  // ---- tracks: one sheet per track, from the composer -------------------------------------------------
  let sheetMessage: SceneMessage | null = null;
  let trackTimer: ReturnType<typeof setTimeout> | undefined;
  let composing = false;
  // Closed: a composition still in flight neither plays nor schedules the next one.
  let closed = false;
  let again: { hint?: string; asked?: boolean; origin?: TrackOrigin } | null = null;
  const musicSettings = options.musicSettings || (() => MUSIC_DEFAULTS);

  // Dev center only: the music held "a mano"; null means the rounds and the autopilot decide.
  let manualMusic: { genre: string; vibe: string; bpm: number } | null = null;
  // The artist profile (id) the rounds' current music was asked as; only for that genre and vibe.
  let style: { id: string; genre: string; vibe: string } | null = null;
  // The music the scene is playing: "a mano" in the dev center; else the latest round's, or the autopilot's choice
  // for the hour before the first round, while Claude is off and on autopilot.
  const decidedMusic = () => (runner.status === "normal" && runner.decided ? runner.music : autopilotState(Date.now()).music);
  const currentMusic = () => manualMusic || decidedMusic();

  function scheduleTrack() {
    clearTimeout(trackTimer);
    if (options.composer && !closed) trackTimer = setTimeout(() => void newTrack(), musicSettings().trackMinutes * 60_000);
  }

  // `asked`: the control center asked for it (someone is watching, so the cost guard lets Claude compose).
  // `origin`: the round that changed the music, and its vote (the timer's and the autopilot's tracks have none).
  async function newTrack(titleHint?: string, asked = false, origin?: TrackOrigin) {
    if (!options.composer || closed) return;
    if (composing) {
      again = { hint: titleHint ?? again?.hint, asked: asked || Boolean(again?.asked), origin: origin ?? again?.origin };
      return;
    }
    composing = true;
    const music = { ...currentMusic() };
    const s = musicSettings();
    // Cost guard: Claude composes while someone is there (a chat message in the last chatWindowMinutes, or a
    // compose asked from the control center); otherwise the generator writes the track.
    const audience = asked || !s.claudeOnlyWithChat || Date.now() - lastChatAt < s.chatWindowMinutes * 60_000;
    const claude = brain.on && audience;
    events.emit("composing", { music, claude: claude && s.composer === "claude", at: Date.now() });
    let composition: Composition | null = null;
    const styled = style && !manualMusic && style.genre === music.genre && style.vibe === music.vibe ? style.id : null;
    try {
      composition = await options.composer.compose(music, titleHint, { claude, ...(styled && { style: styled }) });
    } finally {
      composing = false;
    }
    const now = currentMusic();
    if (now.genre !== music.genre || now.vibe !== music.vibe) again = again || {}; // the round moved on meanwhile
    if (closed) return;
    if (composition && !again) {
      const track = runner.setTrack(composition.sheet.title);
      sheetMessage = { type: "track_sheet", number: track.number, sheet: composition.sheet };
      socket.broadcast({ type: "track", ...track });
      socket.broadcast(sheetMessage);
      log(JSON.stringify({ at: new Date().toISOString(), composition: { number: track.number, title: track.title, genre: music.genre, vibe: music.vibe, source: composition.source, ms: composition.durationMs, usage: composition.usage ?? null, error: composition.error ?? null } }));
      options.usage?.composition({ at: Date.now(), source: composition.source, durationMs: composition.durationMs, usage: composition.usage, failed: Boolean(composition.error) });
      recordCall("composer", { at: Date.now(), durationMs: composition.durationMs, usage: composition.usage, ok: composition.source === "claude", usageLimit: Boolean(composition.usageLimit) });
      if (composition.usageLimit) recordSecurityEvent({ type: "usage_limit", details: { kind: "composer", error: composition.error } });
      recordTrack(track.number, music, composition, styled, origin);
      if (options.usage) events.emit("usage", options.usage.today());
      events.emit("composition", { ...composition, number: track.number, at: Date.now() });
    }
    scheduleTrack();
    if (again) {
      const next = again;
      again = null;
      void newTrack(next.hint, next.asked, next.origin);
    }
  }

  // Into the Listening room. A record that fails never stops the track: it is logged by kind only.
  function recordTrack(number: number, music: { bpm: number }, c: Composition, profile: string | null, origin?: TrackOrigin) {
    if (!options.storage) return;
    try {
      const claudeWrote = c.source === "claude";
      options.storage.recordTrack({
        at: Date.now(), number, sheet: c.sheet, bpm: c.brief?.bpm ?? music.bpm, profile, source: c.source,
        engine: claudeWrote ? c.engine || engine().engine : null, model: claudeWrote ? c.model || musicSettings().model : null,
        brief: c.brief, round: origin?.round ?? null, votes: origin?.votes ?? null, costUsd: c.usage?.costUsd ?? 0, authors: origin?.authors,
      });
    } catch (err) {
      log(JSON.stringify({ trackRecordError: (err as Error).name }));
    }
  }
  const weather =
    options.weather === false
      ? null
      : startWeather((reading) => {
          // A forced weather from the dev center wins over the real readings.
          if (!weatherOverride) socket.broadcast(reading);
        });
  // When the chat last spoke: the composer asks Claude only while there is someone there (cost guard).
  let lastChatAt = 0;
  options.chat.start((message) => {
    lastChatAt = Date.now();
    runner.receive(message);
    pace.seen(message, clock.now());
    bringForward();
  });

  // Claude on or off right now: by hand, by an override, or by the schedule.
  function checkBrain() {
    const next: BrainStatus = budgetStopUntil > Date.now() ? { on: false, reason: "budget", until: budgetStopUntil } : brainStatus(current, Date.now());
    const changed = JSON.stringify(next) !== JSON.stringify(brain);
    brain = next;
    runner.refreshStatus();
    if (changed) events.emit("brain", brain);
  }
  const brainTimer = setInterval(checkBrain, BRAIN_CHECK_MS);

  // Once per Argentina day (and at start): old records go, the file's size is checked, and a backup is taken.
  let dailyOn = "";
  function daily() {
    const storage = options.storage;
    const today = argentinaDate(Date.now());
    if (!storage || dailyOn === today) return;
    dailyOn = today;
    const removed = storage.prune({ ...current.retention, reviewDays: current.review.days });
    if (removed.rounds + removed.security + removed.audit + removed.daily + removed.tracks + removed.labels) log(JSON.stringify({ pruned: removed }));
    storage.checkSize(current.storage.warnMb);
    if (storage.file === ":memory:") return;
    storage
      .dailyBackup({ dir: path.join(path.dirname(storage.file), "backups"), keep: current.storage.backupsKept, upload: options.backupUpload })
      .then((b) => b && log(JSON.stringify({ backup: b })))
      .catch((err) => log(JSON.stringify({ backupError: String(err) })));
  }
  daily();
  const pruneTimer = setInterval(daily, PRUNE_CHECK_MS);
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
    if (hourlyCap(next.rounds) !== hourlyCap(before.rounds)) runner.setMaxPerHour(hourlyCap(next.rounds));
    const { maxPerHour: _a, repliesPerDay: _b, ...timing } = next.rounds;
    const { maxPerHour: _c, repliesPerDay: _d, ...timingBefore } = before.rounds;
    if (JSON.stringify(timing) !== JSON.stringify(timingBefore) && !running) schedule();
    checkBrain();
    if (JSON.stringify(next.screenMessages) !== JSON.stringify(before.screenMessages)) socket.broadcast({ type: "messages", items: next.screenMessages.items });
    events.emit("settings", next);
  });

  // The next round, at the interval the chat asks for (controller/pace.ts).
  function schedule() {
    const now = clock.now();
    paceState = pace.next(current.rounds, now, { budgetTight });
    early = false;
    if (paceState.stretched && slowdownOn !== argentinaDate(now)) {
      slowdownOn = argentinaDate(now);
      recordSecurityEvent({ type: "budget_slowdown", details: { seconds: paceState.seconds, perMinute: paceState.perMinute } });
    }
    startTimer(now + paceState.seconds * 1000);
  }

  function startTimer(at: number) {
    clock.clearTimeout(timer);
    const now = clock.now();
    nextAt = at;
    socket.broadcast({ type: "next_round", seconds: Math.max(1, Math.round((at - now) / 1000)) });
    events.emit("next", nextAt);
    events.emit("pace", paceInfo());
    timer = clock.setTimeout(() => void tick(), Math.max(0, at - now));
  }

  function paceInfo(): PaceInfo {
    const { roundSeconds, minSeconds, adaptive, earlyRound, maxPerHour } = current.rounds;
    return { ...paceState, early, nextAt, hourlyCap: hourlyCap(current.rounds), settings: { roundSeconds, minSeconds, adaptive, earlyRound, maxPerHour } };
  }

  // A sudden crowd brings the round forward, never sooner than the minimum after the last one.
  function bringForward() {
    if (running) return;
    const at = pace.earlyAt(current.rounds, lastRoundAt, clock.now(), { budgetTight });
    if (at === null || at > nextAt - 1000) return; // not worth it for less than a second
    early = true;
    paceState = { ...paceState, reason: "ronda anticipada · mucha gente pidiendo a la vez" };
    if (at <= clock.now()) void tick();
    else startTimer(at);
  }

  async function tick() {
    if (running) return;
    clock.clearTimeout(timer);
    running = true;
    lastRoundAt = clock.now();
    events.emit("running");
    try {
      await runner.runRound();
    } finally {
      running = false;
      schedule();
    }
  }

  if (budget) checkBudget();
  schedule();
  checkBrain();
  function useRealWeather() {
    weatherOverride = null;
    const reading = weather?.last();
    if (reading) socket.broadcast(reading);
  }

  void newTrack();
  const controller = Object.assign(events, {
    store,
    mode,
    nextAt: () => nextAt,
    pace: paceInfo,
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
    composeNow(titleHint) {
      void newTrack(titleHint, true);
    },
    music: () => ({ manual: Boolean(manualMusic), ...currentMusic() }),
    setManualMusic(change) {
      devOnly("setManualMusic");
      const before = currentMusic();
      style = null;
      if ("auto" in change && change.auto) {
        manualMusic = null;
        socket.broadcast({ type: "dev", command: "music", auto: true } as unknown as SceneMessage);
      } else {
        const { genre = before.genre, vibe = before.vibe, bpm } = change as { genre?: string; vibe?: string; bpm?: number };
        // A new genre or vibe starts at its typical bpm; a bpm asked for moves inside the genre's range.
        manualMusic = bpm === undefined ? genres.settle({ genre, vibe, bpm: before.bpm }, before) : { genre, vibe, bpm: genres.clampBpm(genre, bpm) };
        socket.broadcast({ type: "dev", command: "music", ...manualMusic } as unknown as SceneMessage);
      }
      const after = currentMusic();
      if (after.genre !== before.genre || after.vibe !== before.vibe) void newTrack();
    },
    setWeather(next) {
      devOnly("setWeather");
      // A simulation from the dev center (full reading, marked forced) wins over the real readings until "real".
      // Without its own sunrise and sunset, a simulation keeps today's real ones (the scene does the same).
      const real = weather?.last();
      weatherOverride = next ? { ...(real?.sunrise && { sunrise: real.sunrise, sunset: real.sunset }), ...next, type: "weather", forced: true } : null;
      const reading = weatherOverride || weather?.last();
      if (reading) socket.broadcast(reading);
    },
    setClock(next) {
      devOnly("setClock");
      sceneClock.setFake(next && (next.hour !== null || next.speed !== 1) ? next : null);
    },
    configure(next) {
      store.update({ rounds: next });
    },
    settings: () => ({ roundSeconds: current.rounds.roundSeconds, maxPerHour: current.rounds.maxPerHour }),
    reset() {
      devOnly("reset");
      manualMusic = null;
      style = null;
      runner = createRunner();
      socket.broadcast({ type: "dev", command: "reset" } as unknown as SceneMessage);
      for (const message of runner.snapshot()) socket.broadcast(message);
      runner.refreshStatus();
      useRealWeather();
      sceneClock.setFake(null);
      pace = new Pace();
      lastRoundAt = clock.now();
      schedule();
      void newTrack();
    },
    close() {
      closed = true;
      clock.clearTimeout(timer);
      clearTimeout(trackTimer);
      clearInterval(brainTimer);
      clearInterval(pruneTimer);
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
