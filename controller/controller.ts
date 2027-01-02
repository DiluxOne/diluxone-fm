// The block controller: reads a chat source, counts the chat's vote live, runs a pass every passMinutes and changes
// the music only when a block ends (controller/block.ts), keeps the scene up to date through the WebSocket and
// writes one JSON log line per pass. The control center's settings (controller/settings.ts) apply live: Claude
// on/off and its schedule, the block, pass and close lengths, what goes on screen and moderation; every brain call
// is added to the usage meter (controller/usage.ts).
import { EventEmitter } from "node:events";
import path from "node:path";
import { autopilotState } from "./autopilot.ts";
import type { Brain } from "./brain.ts";
import type { ChatSink, ChatSource } from "./chat.ts";
import type { Composer, Composition } from "./composer.ts";
import { MUSIC_DEFAULTS, type MusicSettings } from "./music-settings.ts";
import type { Mode } from "./mode.ts";
import { createReplyLimiter } from "./reply.ts";
import { RoundRunner, type RoundReport, type SceneMessage, type SecurityEvent } from "./round.ts";
import { LIBRARY_RANGES, SettingsStore, brainStatus, expireBlocked, type BrainStatus, type Settings } from "./settings.ts";
import { BudgetWatch } from "./costs.ts";
import { ENGINE_DEFAULTS, type EngineSettings } from "./engine-settings.ts";
import { Throttle } from "./block.ts";
import type { Storage } from "./storage.ts";
import { recordSecurityEvent } from "./store/events.ts";
import { argentinaDate, type Usage, type UsageLog } from "./usage.ts";
import type { Interaction, InteractionKind } from "./validation.ts";
import { startWeather, type Weather } from "./weather.ts";
import { createWeatherCheck } from "./weather-check.ts";
import { startSceneSocket, type SceneSocket } from "./ws.ts";
import { createStuckLog } from "./scene-report.ts";
import { createPublicFeed, type PublicFeed, type PublicFeedOptions } from "./public-feed.ts";
import { ON_AIR_CHECK_MS, createOnAirReader } from "./on-air-level.ts";
import { MUSIC_CHECK_MS, createMusicHealth, writeRestartTrigger, type MusicHealthStatus, type RestartStep } from "./music-health.ts";
import genres from "../scene/genres.js";
import sceneClock from "../scene/clock.js";
import { createDevOverrides } from "./dev-overrides.ts";
import { bucketForMusic, eligibleGenres, fitToLibrary, libraryBucket, libraryFloor, libraryHealth, type LibraryHealth, libraryPlayable, libraryTitle, pickLibraryTrack, type Library, type LibraryPlay, type Playable } from "./library.ts";
import { genreValue } from "./decide.ts";
import { chooseOptions, optionLabel } from "./vote-options.ts";
import { Announcer, announcementCounts, voteResult, type AnnouncementKind, type VoteNow } from "./announcements.ts";
import type { ReplyLimiter } from "./reply.ts";
import { expirePreDeployBackups } from "./pre-deploy-backups.ts";

export type ControllerOptions = {
  chat: ChatSource;
  sink: ChatSink;
  brain: Brain;
  wsPort: number;
  sceneOrigins?: string[]; // the pages whose browser may open the scene's socket (the scene's, the control center's)
  blocks?: Partial<BlockSettings>; // defaults for a store created here; a given store wins
  settings?: SettingsStore;
  usage?: UsageLog;
  storage?: Storage; // rounds, security events, pruning and backups (controller/storage.ts)
  backupDir?: string; // where the daily backup of the records goes (FM_DATA_DIR/backups); none without it
  backupUpload?: (file: string) => Promise<void>; // the off-site copy of each daily backup (controller/offsite-backup.ts, #596)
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
  // The music watchdog's last resort: one file per recovery step, written to ask systemd for that restart
  // (FM_RUN_DIR/<station>/<step>-restart on the VM, watched by fm-<step>-restart@<station>.path, #414, #599). A step without one: only the event.
  restartFiles?: Partial<Record<RestartStep, string>>;
  // What goes on air (#359): the sink's monitor to read every 30 s (FM_ONAIR_DEVICE, fm.monitor on the VM). Without
  // it the check is off; a test may inject its own reader.
  onAirDevice?: string;
  readOnAirLevel?: () => Promise<number | null>;
  // The public site's feed (#331, controller/public-feed.ts): FM_SITE_INGEST_URL and FM_PUBLIC_FEED_TOKEN, or a fake
  // fetch in tests. It runs on the controller's clock and only listens; without it the feed is off.
  publicFeed?: PublicFeedOptions;
  // The library of recorded tracks (controller/library.ts, #485): a block whose bucket has library.minApproved
  // approved tracks plays them instead of composing. Without it every block composes.
  library?: Library;
};

export type MusicSource = { setting: "library" | "live"; playing: "library" | "composed"; title: string; reason: LibraryHealth };

export type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type BlockSettings = Settings["blocks"];
// The block on air and the next pass, for the control center.
export type BlockInfo = BlockSettings & { number: number; startedAt: number; closesAt: number; endsAt: number; closed: boolean; nextPassAt: number };

export type Controller = EventEmitter & {
  runner: RoundRunner;
  store: SettingsStore;
  nextAt(): number; // the next pass
  block(): BlockInfo;
  runNow(): void; // a pass now
  // What an admin on its own may ask for over the link (#598), through the music watchdog's own paths: the kiosk's
  // music rebuilt, and one restart step's trigger file (false where that step has none here).
  rebuildMusic(): void;
  requestRestart(step: RestartStep): boolean;
  brainStatus(): BrainStatus;
  sceneClients(): number;
  // The port the scene's socket listens on: FM_WS_PORT, or the one the system gave when asked for 0 (tests).
  wsPort(): number;
  // The kiosk's music for Inicio: playing or silent since when, and the last recovery.
  musicHealth(): MusicHealthStatus;
  // "Qué música suena" (#569) for Música and Inicio: the setting, what plays now (a library track or a composed one),
  // the title on air and, when it composes against "Temas ya creados", why (a fixed reason, never a path or a prompt).
  musicSource(): MusicSource;
  // The public feed's counters for Inicio (counts only), or null when the feed is off.
  publicFeed(): ReturnType<PublicFeed["counters"]> | null;
  mode: Mode;
  // The visit line: who is on the beach now and who waits.
  visits(): ReturnType<RoundRunner["visits"]>;
  // Development only (npm run dev); in production they throw.
  addVisit(kind: InteractionKind, name: string): Interaction | null;
  sendToScene(message: SceneMessage | { type: "dev"; [key: string]: unknown }): void;
  setWeather(weather: Partial<Omit<Weather, "type">> & { temperature: number; description: string } | null): void;
  // The dev center's clock ("Reloj de la radio"): the rounds read the same hour the scene shows. Development only.
  setClock(next: { hour: number | null; speed: number } | null): void;
  // Development only: the block ends now (its vote closes first when still open), as if its time had come.
  endBlockNow(): void;
  // A new track now (dev center), optionally with a title hint.
  composeNow(titleHint?: string): void;
  // The music the next track is composed for: "a mano" from the dev center, or the rounds and the autopilot.
  music(): { manual: boolean; genre: string; style?: string; vibe: string; bpm: number };
  // Development only: the dev center holds the music "a mano" (or gives it back with auto). The controller
  // keeps it, composes for it and tells the scene, so the sheet and the scene always agree. `style`: one of the
  // genre's styles (#461), dropped when the genre changes; a style the genre does not have throws.
  setManualMusic(change: { auto: true } | { genre?: string; style?: string; vibe?: string; bpm?: number }): void;
  configure(settings: Partial<BlockSettings>): void;
  settings(): BlockSettings;
  // A fresh stream: new round runner (round 1, no history, normal mode), new daily reply counter, real
  // weather, and a reset command for the scene. The control center's settings are kept. Development only.
  reset(): void;
  close(): void;
};

const BRAIN_CHECK_MS = 15_000; // how often the schedule is looked at
const VISITS_CHECK_MS = 2_000; // how often a waiting visit to Estelita may start
const PRUNE_CHECK_MS = 3_600_000; // the records are pruned once per Argentina day, checked hourly
const MINUTE_MS = 60_000; // the daily summary's time sample
const FEED_STATE_MS = 60_000; // the public feed's state snapshot, day totals and spend
const UNREADABLE_STOP_MS = 5 * 60_000; // Claude off this long when the spend cannot be read, then the budget is checked again
// The close's fresh read of the chat (#587): the close waits for it at most this long, then goes on with what it has.
export const CLOSE_READ_MS = 10_000;

// The round's line on stdout (journald on the VM): counts and kinds only. Never chat text, authors, names,
// the screen line (it can carry a viewer's own words) or the bot's reply (YouTube API data rules).
export function logLine(report: RoundReport): string {
  return JSON.stringify({
    at: new Date(report.at).toISOString(),
    round: report.round ?? null,
    skipped: report.skipped ?? null,
    received: report.accepted.length + report.dropped.length + report.greetings.length + (report.overflow ?? 0),
    accepted: report.accepted.length,
    greetings: report.greetings.length,
    shown: report.shown?.length ?? 0,
    interactions: report.interactions?.map((i) => ({ kind: i.kind, ...(i.look && { look: i.look }), ...(i.friend && { friend: i.friend }) })) ?? [],
    visits: report.visits ? { tier: report.visits.tier, requesters: report.visits.requesters, planned: report.visits.planned.map((v) => v.kind) } : null,
    blocked: report.struck?.length ?? 0,
    filtered: report.dropped.map((d) => ({ reason: d.reason })),
    overflow: report.overflow ?? 0,
    decision: report.decision ? { scene: report.decision.scene, music: report.decision.music } : null,
    brain_ms: report.brainMs ?? null,
    tokens: report.usage ? { out: report.usage.outputTokens, usd: report.usage.costUsd } : null,
    normalized: report.normalized ?? null,
    withheld: report.withheld ?? null,
    errors: report.errors ?? [],
    // The vote announcements since the previous pass (#518): counts by kind and reason, never their text.
    ...(report.announcements && { announcements: announcementCounts(report.announcements) }),
    mode: report.mode,
  });
}

export async function startController(options: ControllerOptions): Promise<Controller> {
  // The scene's socket listens from the top of the start; a start that throws after it closes it, so no held scene
  // stays connected to a controller that never started (#623).
  let socket: SceneSocket | null = null;
  try {
    return await start(options, (listening) => (socket = listening));
  } catch (err) {
    (socket as SceneSocket | null)?.close();
    throw err;
  }
}

async function start(options: ControllerOptions, listening: (socket: SceneSocket) => void): Promise<Controller> {
  const events = new EventEmitter() as Controller;
  const log = options.log || ((line: string) => console.log(line));
  const mode: Mode = options.mode ?? "production";
  const devOnly = (what: string) => {
    if (mode !== "development") throw new Error(`${what} is development only; this controller runs in production`);
  };
  const store = options.settings || new SettingsStore({ defaults: { ...(options.blocks && { blocks: options.blocks }) } });
  let current: Settings = store.get();
  let brain: BrainStatus = brainStatus(current, Date.now());
  // Claude off until this time because the daily or the monthly budget was spent (settings.budget.stopAtMonthly).
  let budgetStopUntil = 0;
  const budget = options.storage ? new BudgetWatch(options.storage) : null;
  const engine = options.engine || (() => ENGINE_DEFAULTS);
  const clock = options.clock ?? REAL_CLOCK;
  // The public feed only listens: each of its calls is wrapped inside it, and its sends are never awaited.
  const feed: PublicFeed | null = options.publicFeed ? createPublicFeed({ clock, log, ...options.publicFeed }) : null;

  // Every Claude call (rounds and the composer) is kept for the costs, then the budget is checked.
  function recordCall(kind: "round" | "composer", c: { at: number; durationMs: number; usage?: Usage; ok: boolean; usageLimit: boolean }) {
    if (!options.storage || (!c.durationMs && !c.usage)) return; // no call went out (a missing credential)
    const u = c.usage;
    const e = engine();
    const callEngine = u?.engine || e.engine;
    const row = {
      at: c.at, kind, model: u?.model || "unknown", engine: callEngine, billing: callEngine === "api" ? "api" : e.billing, durationMs: c.durationMs,
      inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0, cacheReadTokens: u?.cacheReadTokens ?? 0, cacheCreationTokens: u?.cacheCreationTokens ?? 0,
      costUsd: u?.costUsd ?? 0, ok: c.ok, usageLimit: c.usageLimit,
    } as const;
    // The records never stop the radio: a failed write is logged by kind only and the call is held in memory, where
    // the budget still counts it until a retry writes it; the budget is checked after it either way (#594).
    options.storage
      .recordCall(row)
      .catch((err) => {
        budget!.hold(row);
        recordsFailed("call")(err);
      })
      .then(() => checkBudget())
      .then(() => feedSpend())
      .catch(recordsFailed("budget"));
  }
  function recordsFailed(what: string) {
    return (err: unknown) => log(JSON.stringify({ at: new Date().toISOString(), records_failed: what, error: (err as Error)?.name || "Error" }));
  }
  async function feedSpend() {
    if (!feed || !budget) return;
    feed.spend({ ...(await budget.spent(Date.now())), dailyCapUsd: current.budget.dailyUsd, monthlyCapUsd: current.budget.monthlyUsd });
  }
  // The held calls are written first (one that still fails stays counted from memory). A spend that cannot be read
  // is "cannot tell": Claude off for UNREADABLE_STOP_MS and the budget checked again then, so the caps fail closed.
  let unreadableStop = false;
  let unreadableTimer: ReturnType<typeof setTimeout> | null = null;
  async function checkBudget() {
    await budget!.retry().catch(recordsFailed("call"));
    let r: Awaited<ReturnType<BudgetWatch["check"]>>;
    try {
      r = await budget!.check(current, Date.now());
    } catch (err) {
      if (closed) throw err;
      const until = Date.now() + UNREADABLE_STOP_MS;
      if (until > budgetStopUntil) {
        budgetStopUntil = until;
        unreadableStop = true;
      }
      if (unreadableTimer) clearTimeout(unreadableTimer);
      unreadableTimer = setTimeout(() => {
        unreadableTimer = null;
        checkBudget().catch(recordsFailed("budget"));
      }, UNREADABLE_STOP_MS);
      unreadableTimer.unref?.();
      checkBrain();
      throw err;
    }
    if (r.stopUntil && r.stopUntil !== budgetStopUntil) {
      budgetStopUntil = r.stopUntil;
      unreadableStop = false;
      checkBrain();
    } else if (!r.stopUntil && unreadableStop) {
      budgetStopUntil = 0; // the spend reads again and is under the caps
      unreadableStop = false;
      checkBrain();
    }
  }
  let nextAt = 0;
  let timer: unknown;
  let running = false;
  let lastPassAt = clock.now();
  let weatherOverride: Weather | null = null;
  // Every development override held until changed back (the clock, the weather, the music "a mano", ...),
  // replayed to a scene that says hello (#465). Production never sets one.
  const overrides = createDevOverrides();
  // The block on air: its music holds until endsAt, and its vote for the next one closes at closesAt.
  let block = blockFrom(clock.now(), 1);
  let blockTimer: unknown;
  // With no vote the schedule plays the library (#561): what the library plays per vibe, recomputed only when the
  // Argentina hour, the block or minApproved changes, so an approval counts from the next hour or block without a
  // manifest scan on every call. The hour is the scene's (the dev center's clock when forced, the real one on air).
  const scheduleNow = () => sceneClock.now(clock.now()).getTime();
  // "Qué música suena" (#569): with "live" nothing plays from the library and the schedule's table is composed; with
  // "library" the floor is minApproved while any bucket reaches it, else 1 (libraryFloor), kept with the same key.
  let playableKey = "";
  let playable: Playable = { chill: [], upbeat: [], night: [] };
  let floor = 1;
  function playableNow(): Playable {
    const { minApproved, source } = current.library;
    const key = `${Math.floor(sceneClock.argentinaHour(new Date(scheduleNow())))}|${block.number}|${minApproved}|${source}`;
    if (key !== playableKey) {
      playableKey = key;
      floor = source === "live" ? minApproved : libraryFloor(options.library, minApproved);
      playable = source === "live" ? { chill: [], upbeat: [], night: [] } : libraryPlayable(options.library, floor);
    }
    return playable;
  }
  // How many approved tracks a bucket needs to play now.
  const floorNow = () => (playableNow(), floor);
  const scheduleMusic = () => autopilotState(scheduleNow(), playableNow(), undefined, undefined, current.autopilot).music;
  // "Temas ya creados" (#569): a decided music the library cannot play becomes the one it can (fitToLibrary), the
  // substitute rotating by the hour as the schedule's does; "Compuesta en tiempo real" keeps it as decided.
  function fitMusic<M extends { genre: string; style?: string; vibe: string; bpm: number }>(music: M): M {
    if (current.library.source === "live") return music;
    const plays = (m: { genre: string; style?: string; vibe: string }) => Boolean(libraryBucket(options.library, bucketForMusic(m), floorNow()));
    return fitToLibrary(music, playableNow(), plays, Math.floor(sceneClock.argentinaHour(new Date(scheduleNow())))) as M;
  }
  function blockFrom(at: number, number: number) {
    const b = current.blocks;
    return { number, startedAt: at, endsAt: at + b.blockMinutes * MINUTE_MS, closesAt: at + (b.blockMinutes - b.closeMinutes) * MINUTE_MS, closed: false };
  }
  // The live count goes to the scene at most once a second (controller/block.ts).
  const votes = new Throttle(clock, () => {
    const vote = runner.vote(block);
    socket.broadcast(vote);
    feed?.vote(vote);
  });

  function requestRestart(step: RestartStep): boolean {
    log(JSON.stringify({ music: "restart_requested", step }));
    const file = options.restartFiles?.[step];
    if (file) writeRestartTrigger(file, clock.now(), log);
    return Boolean(file);
  }
  const rebuildMusic = () => socket.sendToKiosk({ type: "music_rebuild" });
  const musicHealth = createMusicHealth({
    now: () => clock.now(),
    record: (event) => recordSecurityEvent(event),
    requestRestart,
    // The first step (#428): the kiosk alone rebuilds its music on a new audio context; no trigger file.
    requestRebuild: rebuildMusic,
    connected: () => socket.clients() > 0,
    log,
    // Monitor > Reconexión y vigilancia (#597): read on every check.
    timings: () => {
      const w = store.get().watchdog;
      return { rebuildGraceMs: w.rebuildGraceSec * 1000, ladderEveryMs: w.ladderEveryMin * 60_000, recoveredMs: w.recoveredMin * 60_000 };
    },
  });
  // The beach watchdog's count (scene/life.js, #368), from the same report: one log line each time it grows.
  const logStuck = createStuckLog(log);
  let musicTimer: unknown = null;
  let musicSeen = JSON.stringify(musicHealth.status());
  // Checks the kiosk's music, and tells the control center when what Inicio shows changed.
  const checkMusicNow = () => {
    musicHealth.check();
    const now = JSON.stringify(musicHealth.status());
    if (now !== musicSeen) {
      musicSeen = now;
      events.emit("music", musicHealth.status());
    }
  };
  const checkMusic = () => {
    checkMusicNow();
    if (!closed) musicTimer = clock.setTimeout(checkMusic, MUSIC_CHECK_MS);
  };
  // The on-air read: one at a time, every 30 s, its level fed to the watchdog (a failed read is null, never silence).
  const readOnAir = options.readOnAirLevel ?? (options.onAirDevice ? createOnAirReader({ device: options.onAirDevice, log }) : null);
  let onAirTimer: unknown = null;
  const checkOnAir = async () => {
    let db: number | null = null;
    try {
      db = await readOnAir!();
    } catch {
      db = null;
    }
    if (closed) return;
    musicHealth.onAir(db);
    checkMusicNow();
    onAirTimer = clock.setTimeout(() => void checkOnAir(), ON_AIR_CHECK_MS);
  };
  const socket = await startSceneSocket(
    options.wsPort,
    (send) => {
      // First the mode: the scene turns its dev features on only when this says "development".
      send({ type: "hello", mode });
      // A scene that (re)loads in development gets every held override first, so its first state after hello
      // already has the forced clock and weather, and the music "a mano" arrives before the sheet for it.
      if (mode === "development") for (const message of overrides.replay()) send(message as unknown as SceneMessage);
      // The schedule's music as decided here (#561), so the scene plays and names the genre really on air.
      send({ type: "schedule", music: scheduleMusic() });
      send({ type: "messages", items: current.screenMessages.items, panel: current.screenMessages.panel, order: current.screenMessages.order, size: current.screenMessages.size });
      send({ type: "beach", ...current.beach });
      send({ type: "banner", ...current.holidayBanner });
      send({ type: "audio", quality: current.audio });
      send({ type: "autopilot", table: current.autopilot });
      send({ type: "mix", ...current.mix });
      send({ type: "liveliness", level: current.estelita.liveliness });
      for (const message of runner.snapshot()) send(message);
      if (sheetMessage) send(sheetMessage);
      if (libraryOnAir) send(libraryOnAir.message);
      // A forced weather went with the overrides; otherwise the real reading.
      const reading = weatherOverride ? null : weather?.last();
      if (reading) send(reading);
      send({ type: "next_pass", seconds: Math.max(1, Math.round((nextAt - clock.now()) / 1000)) });
      send({ type: "block", endsAt: block.endsAt, closesAt: block.closesAt });
      send(runner.vote(block));
    },
    // The music's state and the beach log (#332, to the public site), in both modes; the rest is development only:
    // what happens on the beach ("activity") and who controls what ("scene").
    (report) => {
      if (report.type === "beach_log") {
        feed?.beach(report);
        events.emit("beach_log", { kind: report.kind, text: report.text }); // the admin's link tells it (#598)
        return;
      }
      // The scene's library track ended (or could not play): the next one at once (#485). A report for a track no
      // longer on air (another id, or the same id picked again since) is late and changes nothing.
      if (report.type === "track_ended") {
        if (libraryOnAir && report.id === libraryOnAir.id && (report.number === undefined || report.number === libraryOnAir.number)) libraryEnded();
        return;
      }
      if (report.type === "music_state") {
        logStuck(report);
        musicHealth.report(report);
        checkMusicNow();
        return;
      }
      if (mode !== "development") return;
      events.emit(report.type === "activity" ? "activity" : "scene", report);
      // The scene says whether the sheet we sent started or did not fit what it plays.
      if (report.type === "activity" && (report.kind === "track_started" || report.kind === "track_skipped")) {
        events.emit("track_result", { number: report.track ?? null, started: report.kind === "track_started", text: report.text, at: Date.now() });
      }
    },
    options.sceneOrigins,
    // Held (#623): a scene that connects before the start is done waits for `socket.open()` at its end, so its first
    // messages never read a value not declared yet (the weather, the runner, the block) while the start awaits.
    { library: options.library, held: true },
  );
  listening(socket);
  // The bot's messages (pass replies and vote announcements) share one limiter per stream; lastBotAt is when the
  // last one went out, on the controller's clock, for the announcements' spacing (#518).
  let limiter: ReplyLimiter;
  let lastBotAt = -Infinity;
  function createRunner(): RoundRunner {
    const replies = createReplyLimiter(options.sink, () => current.rounds.repliesPerDay, Date.now, (day) =>
      void options.storage?.security.record({ type: "reply_cap", details: { day, cap: current.rounds.repliesPerDay } }).catch(recordsFailed("security")),
    );
    limiter = replies;
    lastBotAt = -Infinity;
    const fresh = new RoundRunner({
      brain: options.brain,
      broadcast: socket.broadcast,
      reply: async (text, opts) => {
        const sent = await replies(text, opts);
        if (sent && fresh === runner) lastBotAt = clock.now();
        return sent;
      },
      replyRoom: () => replies.remaining(),
      // The Piloto automático table the scene runs on its autopilot (#529), so both sides agree.
      autopilotTable: () => current.autopilot,
      // Ajustes finos (#529): read on each pass, so a change applies at the next one.
      clearConfidence: () => current.tuning.clearConfidence,
      brainTimeoutMs: () => current.tuning.brainTimeoutSeconds * 1000,
      failuresToAutopilot: () => current.tuning.failuresToAutopilot,
      holdMinutes: () => current.tuning.holdMinutes,
      // The sky and the hour are real; the waves stay within what the (real or simulated) weather allows.
      weather: () => weatherOverride || weather?.last() || null,
      playable: playableNow,
      fitMusic,
      // Estelita's line (#619): none of its states starts while the Laboratorio pins her state.
      pinned: () => overrides.holds("estelita_state"),
      // Three messages wanting to hurt Estelita in a day: blocked, visible in the control center.
      recordSecurityEvent: (event) => {
        if (fresh !== runner) return;
        if (options.recordSecurityEvent) options.recordSecurityEvent(event);
        else log(JSON.stringify({ security: { at: new Date(event.at).toISOString(), reason: event.reason } })); // no author in the logs
        feed?.security(event);
        events.emit("security", event);
      },
      // New blocks go by channel; only a message without one (none come from YouTube or the control center) by name.
      block: (author, channel) => {
        if (channel) {
          const list = current.moderation.blockedChannels;
          if (!list.includes(channel)) store.update((s) => ({ moderation: { blockedChannels: [...s.moderation.blockedChannels.filter((c) => c !== channel), channel] } }));
          return;
        }
        const list = current.moderation.blockedAuthors;
        if (!list.some((a) => a.toLowerCase() === author.toLowerCase())) store.update((s) => ({ moderation: { blockedAuthors: [...s.moderation.blockedAuthors.filter((a) => a.toLowerCase() !== author.toLowerCase()), author] } }));
      },
      policy: () => ({
        brainOn: brain.on,
        onScreen: current.onScreen,
        blockedAuthors: current.moderation.blockedAuthors,
        blockedChannels: current.moderation.blockedChannels,
        blockedWords: current.moderation.blockedWords,
        replies: current.replies,
        strikesToBlock: current.moderation.strikesToBlock,
      }),
      // A round that changes the music gets a new track, unless the dev center holds the music "a mano".
      // The style an artist request asked for holds for every track until the music changes without one.
      ...(options.composer
        ? {
            onMusic: (change: { music: { genre: string; vibe: string }; titleHint?: string; style?: string; round?: number; votes?: Votes }) => {
              style = change.style ? { id: change.style, genre: change.music.genre, vibe: change.music.vibe } : null;
              if (manualMusic) return; // held by hand: no new track, nothing for the next one to claim
              produced = { round: change.round ?? null, votes: change.votes || {} };
              void newTrack(change.titleHint);
            },
          }
        : {}),
    });
    fresh.on("report", (report: RoundReport) => {
      if (fresh !== runner) return; // a round that was running when the stream was reset
      log(logLine(report));
      options.usage?.record(report);
      if (options.storage) {
        options.storage.recordRound(report).catch(recordsFailed("round"));
        options.storage.recordUncovered(report).catch(recordsFailed("uncovered"));
        options.storage.security.fromReport(report, { blockedAuthors: current.moderation.blockedAuthors, blockedChannels: current.moderation.blockedChannels }).catch(recordsFailed("security"));
        if (report.brainMs !== undefined) {
          recordCall("round", { at: report.at, durationMs: report.brainMs, usage: report.usage, ok: !report.errors?.length, usageLimit: Boolean(report.usageLimit) });
        }
      }
      feed?.pass(report);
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
    fresh.on("vote", () => {
      if (fresh === runner) votes.poke();
    });
    // A vote written before the close and read after it changed the closed vote (#587).
    fresh.on("revote", (next: ReturnType<RoundRunner["closeBlock"]> & { changed: boolean }) => {
      if (fresh === runner) revote(next);
    });
    // Each vote announcement counts on the day it went, on the announcer's clock (#518); the pass report carries them
    // for its log and record.
    fresh.on("announcement", (a: { kind: AnnouncementKind; sent: boolean }) => {
      if (fresh === runner) options.usage?.announcement(clock.now(), a.kind, a.sent);
    });
    fresh.on("status", (status: string) => {
      if (fresh === runner && status === "autopilot") options.usage?.autopilotEntered(Date.now());
      if (fresh === runner) feed?.brain(brain, status);
    });
    // Before any decision it plays the schedule's music (#561), the library's when it can.
    fresh.followSchedule(scheduleMusic());
    return fresh;
  }
  let runner = createRunner();

  // ---- tracks: one sheet per track, from the composer -------------------------------------------------
  let sheetMessage: SceneMessage | null = null;
  let trackTimer: ReturnType<typeof setTimeout> | undefined;
  let composing = false;
  // Closed: a composition still in flight neither plays nor schedules the next one.
  let closed = false;
  let again: { hint?: string; asked?: boolean; generator?: boolean } | null = null;
  const musicSettings = options.musicSettings || (() => MUSIC_DEFAULTS);

  // What produced the next track, for the Listening room: the round that changed the music, or the block's vote
  // (counts per value only). Timer tracks have neither.
  type Votes = Record<string, Record<string, number>>;
  type Origin = { round?: number | null; votes?: Votes; profile?: string | null; block?: number };
  let produced: { round: number | null; votes: Votes } | null = null;

  // Dev center only: the music held "a mano"; null means the rounds and the autopilot decide.
  let manualMusic: { genre: string; style?: string; vibe: string; bpm: number } | null = null;
  // The artist profile (id) the rounds' current music was asked as; only for that genre and vibe.
  let style: { id: string; genre: string; vibe: string } | null = null;
  // The music the scene is playing: "a mano" in the dev center; else the latest round's, or the autopilot's choice
  // for the hour (on the controller's clock) before the first round, while Claude is off and on autopilot.
  const decidedMusic = () => (runner.status === "normal" && runner.decided ? runner.music : scheduleMusic());
  const currentMusic = () => manualMusic || decidedMusic();

  // The schedule's music, sent to the scenes when it changes (the hour, the block, the dev clock, an approval).
  // While it is what plays (no vote decided, no music "a mano"), a new genre or vibe starts its track now, unless
  // the caller starts one itself (`startTrack` false).
  let scheduleSent = JSON.stringify(scheduleMusic());
  function checkSchedule(startTrack = true) {
    if (closed) return;
    const before = JSON.parse(scheduleSent);
    const music = scheduleMusic();
    if (runner.followSchedule(music)) votes.poke();
    const key = JSON.stringify(music);
    if (key === scheduleSent) return;
    scheduleSent = key;
    socket.broadcast({ type: "schedule", music });
    const playing = !manualMusic && !(runner.status === "normal" && runner.decided);
    if (startTrack && playing && (before.genre !== music.genre || before.vibe !== music.vibe || (before.style ?? null) !== (music.style ?? null))) void newTrack();
  }

  function scheduleTrack() {
    clearTimeout(trackTimer);
    if (options.composer && !closed) trackTimer = setTimeout(() => void newTrack(), musicSettings().trackMinutes * 60_000);
  }

  // `asked`: the control center asked for it (someone is watching, so the cost guard lets Claude compose).
  // `generator`: the procedural generator writes it, never Claude (a change of the music's source, #569).
  async function newTrack(titleHint?: string, asked = false, generator = false) {
    if (closed) return;
    // A decided music the library cannot play turns into the one it can before the track starts (#569).
    if (!manualMusic) runner.refit();
    // A bucket with enough approved tracks plays the library (#485): no composition. Asked from the control center
    // while it plays, the next library track comes now.
    if (libraryFor(currentMusic())) {
      if (libraryOnAir && libraryOnAir.bucket === bucketForMusic(currentMusic())) {
        if (asked) nextLibrary();
        return;
      }
      const origin = produced || {};
      produced = null;
      if (playLibrary(currentMusic(), origin, block.number)) return;
    }
    if (!options.composer) return;
    if (composing) {
      again = { hint: titleHint ?? again?.hint, asked: asked || Boolean(again?.asked), generator: generator || Boolean(again?.generator) };
      return;
    }
    composing = true;
    const music = { ...currentMusic() };
    const s = musicSettings();
    // Cost guard: Claude composes while someone is there (a chat message in the last chatWindowMinutes, or a
    // compose asked from the control center); otherwise the generator writes the track.
    const audience = asked || !s.claudeOnlyWithChat || Date.now() - lastChatAt < s.chatWindowMinutes * 60_000;
    const claude = !generator && brain.on && audience;
    events.emit("composing", { music, claude: claude && s.composer === "claude", at: Date.now() });
    let composition: Composition | null = null;
    try {
      const styled = style && !manualMusic && style.genre === music.genre && style.vibe === music.vibe ? style.id : null;
      composition = await options.composer.compose(music, titleHint, { claude, block: block.number, ...(styled && { style: styled }) });
    } finally {
      composing = false;
    }
    const now = currentMusic();
    if (now.genre !== music.genre || now.vibe !== music.vibe) again = again || {}; // the round moved on meanwhile
    if (closed) return;
    if (libraryOnAir) return; // the library took the air meanwhile: this sheet is not needed
    if (composition && !again) {
      const origin = produced;
      produced = null;
      publish(composition, music, { ...origin, profile: style && !manualMusic && style.genre === music.genre && style.vibe === music.vibe ? style.id : null });
    }
    scheduleTrack();
    if (again) {
      const next = again;
      again = null;
      void newTrack(next.hint, next.asked, next.generator);
    }
  }
  // A sheet goes on air: the track's number and title, then the sheet, and the call into the costs.
  function publish(composition: Composition, music: { genre: string; vibe: string; bpm: number }, origin: Origin = {}) {
    stopLibrary();
    const track = runner.setTrack(composition.sheet.title);
    void keepTrack(composition, music, track.number, origin);
    const replay = composition.source === "repertoire";
    sheetMessage = { type: "track_sheet", number: track.number, sheet: composition.sheet, source: composition.source, ...(replay && { repertoireOf: composition.repertoireOf }) };
    socket.broadcast({ type: "track", ...track });
    socket.broadcast(sheetMessage);
    log(JSON.stringify({ at: new Date().toISOString(), composition: { number: track.number, title: track.title, genre: music.genre, vibe: music.vibe, source: composition.source, ...(replay && { repertoireOf: composition.repertoireOf }), ms: composition.durationMs, usage: composition.usage ?? null, error: composition.error ?? null } }));
    // A replay is a play of a stored track, not a composition (#333); a Claude call that failed before it still counts.
    if (composition.source === "repertoire") options.usage?.repertoire({ at: Date.now(), durationMs: composition.durationMs, usage: composition.usage, failed: Boolean(composition.error) });
    else options.usage?.composition({ at: Date.now(), source: composition.source, durationMs: composition.durationMs, usage: composition.usage, failed: Boolean(composition.error) });
    recordCall("composer", { at: Date.now(), durationMs: composition.durationMs, usage: composition.usage, ok: composition.source === "claude", usageLimit: Boolean(composition.usageLimit) });
    if (composition.usageLimit) recordSecurityEvent({ type: "usage_limit", details: { kind: "composer", error: composition.error } });
    if (options.usage) events.emit("usage", options.usage.today());
    events.emit("composition", { ...composition, number: track.number, at: Date.now() });
    feed?.block({ number: block.number, music, composedBy: composition.source === "claude" ? "claude" : composition.source === "repertoire" ? "repertoire" : "generator", track: track.number });
    noteSource();
  }

  // Into the Listening room's records. A failure here never stops the track: it is logged by kind only.
  async function keepTrack(composition: Composition, music: { bpm: number }, number: number, origin: Origin) {
    if (!options.storage) return;
    try {
      // A replay is kept as a play of the original track: never a new (procedural) track row.
      if (composition.source === "repertoire") {
        await options.storage.recordReplay(composition.repertoireOf ?? 0, { at: Date.now(), number, block: origin.block ?? block.number });
        return;
      }
      const claude = composition.source === "claude";
      await options.storage.recordTrack({
        at: Date.now(), number, sheet: composition.sheet, bpm: typeof composition.brief?.bpm === "number" ? composition.brief.bpm : music.bpm,
        source: composition.source, profile: origin.profile ?? null, engine: composition.usage?.engine || engine().engine, model: claude ? composition.model ?? null : null,
        brief: composition.brief ?? null, round: origin.round ?? null, block: origin.block ?? block.number, votes: origin.votes ?? {}, costUsd: composition.usage?.costUsd ?? 0,
      });
    } catch (err) {
      log(JSON.stringify({ at: new Date().toISOString(), track_not_kept: (err as Error).name }));
    }
  }

  // ---- the library (#485): recorded tracks instead of composing, for a bucket with enough approved ones -------
  // The library track on air: its bucket, its id, its scene message (sent again to a scene that says hello) and the
  // timer that sends the next one crossfadeSeconds before it ends.
  let libraryOnAir: { bucket: string; id: string; number: number; startedAt: number; message: SceneMessage; timer: unknown } | null = null;
  // The library's plays of the last LIBRARY_RANGES.repeatHours' top (72 h), read once from the records at start and
  // kept here as they happen, so picking the next track never waits on the database.
  const HOUR_MS = 3_600_000;
  const HISTORY_MS = LIBRARY_RANGES.repeatHours[1] * HOUR_MS;
  const libraryHistory: LibraryPlay[] = [];
  if (options.storage) {
    try {
      libraryHistory.push(...(await options.storage.libraryPlays(Date.now() - HISTORY_MS)));
    } catch (err) {
      recordsFailed("library_plays")(err);
    }
  }
  // A library track the scene reports ended within LIBRARY_EARLY_END_MS of going on air could not play (a missing
  // file, a blocked or undecodable one). LIBRARY_MAX_EARLY_ENDS of them in a row turn the library off until the next
  // block, which composes meanwhile: an unplayable bucket never loops on the scene's reports.
  const LIBRARY_EARLY_END_MS = 10_000;
  const LIBRARY_MAX_EARLY_ENDS = 3;
  let libraryEarlyEnds = 0;
  let libraryOffInBlock: number | null = null; // the block the library is off in, after the early ends
  // A change of the music's source (#569): its first library track crossfades at most this long.
  const SWITCH_FADE_SECONDS = 8;
  let switching = false;
  // The approved tracks of the music's bucket when it has library.minApproved of them; the music "a mano" in the
  // dev center keeps priority. `nextBlock`: asked for the next block, which an off library does not reach.
  // With "Compuesta en tiempo real" (#569) the library never plays.
  const libraryFor = (music: { genre: string; style?: string; vibe: string }, nextBlock = false) =>
    current.library.source === "live" || manualMusic || (!nextBlock && libraryOffInBlock === block.number) ? null : libraryBucket(options.library, bucketForMusic(music), floorNow());
  function stopLibrary() {
    if (!libraryOnAir) return;
    clock.clearTimeout(libraryOnAir.timer);
    libraryOnAir = null;
  }
  // The next library track of the music's bucket goes on air; false when the bucket has too few approved tracks.
  function playLibrary(music: { genre: string; style?: string; vibe: string; bpm: number }, origin: Origin, blockNumber: number): boolean {
    const tracks = libraryFor(music);
    const bucket = bucketForMusic(music);
    if (!tracks || !bucket) return false;
    const now = clock.now();
    const settings = current.library;
    const since = Math.min(now - settings.repeatHours * HOUR_MS, block.startedAt);
    const history = libraryHistory.filter((p) => p.at >= since);
    const pick = pickLibraryTrack(tracks, history, now, { repeatHours: settings.repeatHours, block: blockNumber });
    if (!pick) return false;
    stopLibrary();
    clearTimeout(trackTimer);
    // Its own name after the template when it has one (#501): "Pop tranqui · Brisa en la rambla".
    const title = pick.name ? `${libraryTitle(pick.genre, pick.vibe)} · ${pick.name}` : libraryTitle(pick.genre, pick.vibe);
    const track = runner.setTrack(title);
    // A change of the music's source (#569) crossfades at most SWITCH_FADE_SECONDS, so the switch ends within 10 s.
    const crossfadeSeconds = switching ? Math.min(settings.crossfadeSeconds, SWITCH_FADE_SECONDS) : settings.crossfadeSeconds;
    const message = { type: "library_track", number: track.number, id: pick.id, title, ...(pick.name && { name: pick.name }), gainDb: pick.gainDb, crossfadeSeconds } as SceneMessage;
    sheetMessage = null;
    socket.broadcast({ type: "track", ...track });
    socket.broadcast(message);
    libraryHistory.push({ id: pick.id, at: now, block: blockNumber });
    while (libraryHistory.length && libraryHistory[0].at < now - HISTORY_MS) libraryHistory.shift();
    options.storage
      ?.recordLibraryTrack({ at: now, number: track.number, libraryId: pick.id, genre: music.genre, vibe: music.vibe, bpm: music.bpm, title, block: blockNumber, round: origin.round ?? null, votes: origin.votes ?? {} })
      .catch((err) => log(JSON.stringify({ at: new Date().toISOString(), track_not_kept: (err as Error).name })));
    log(JSON.stringify({ at: new Date().toISOString(), library: { number: track.number, id: pick.id, genre: music.genre, vibe: music.vibe } }));
    feed?.block({ number: blockNumber, music, composedBy: "library", track: track.number });
    events.emit("library_track", { number: track.number, id: pick.id, title, at: Date.now() });
    // The next one comes crossfadeSeconds before this one ends (or when the scene says it ended).
    const ms = Math.max(5, pick.durationSeconds - settings.crossfadeSeconds) * 1000;
    libraryOnAir = { bucket, id: pick.id, number: track.number, startedAt: now, message, timer: clock.setTimeout(() => ((libraryEarlyEnds = 0), nextLibrary()), ms) };
    noteSource();
    return true;
  }
  // The scene says the library track on air ended: the next one, unless the bucket keeps failing to play.
  function libraryEnded() {
    if (closed || !libraryOnAir) return;
    libraryEarlyEnds = clock.now() - libraryOnAir.startedAt < LIBRARY_EARLY_END_MS ? libraryEarlyEnds + 1 : 0;
    if (libraryEarlyEnds < LIBRARY_MAX_EARLY_ENDS) return nextLibrary();
    libraryEarlyEnds = 0;
    libraryOffInBlock = block.number;
    log(JSON.stringify({ at: new Date().toISOString(), library_off: { block: block.number, reason: "early_ends" } }));
    stopLibrary();
    void newTrack();
  }
  // The next library track; when the bucket no longer has enough approved ones, composed music as before.
  function nextLibrary() {
    if (closed) return;
    const music = currentMusic();
    if (libraryOnAir && libraryOnAir.bucket === bucketForMusic(music) && playLibrary(music, {}, block.number)) return;
    stopLibrary();
    void newTrack();
  }

  // ---- blocks: the vote closes, the next block's first track is composed, and it starts at the boundary -------
  // The next block's first track, composed when the vote closed (null until it is ready).
  let prepared: { key: string; composition: Composition } | null = null;
  let voted: Origin | null = null; // what the closed vote was, for the track that starts the next block
  let preparing = 0; // which close the composition in flight belongs to
  const musicKey = (m: { genre: string; vibe: string; bpm: number }) => `${m.genre}|${m.vibe}|${m.bpm}`;

  // The closed vote (#486): the options of the vote that opens now, chosen among the genres the library can play for
  // the vibe the radio will be playing (`music`: the one just decided for the next block, or the one on air), the
  // genre that plays then left out with 4 or more of them. Null: the open vote, always so with vote.mode "open" (read
  // when a vote opens, so a change applies from the next one).
  // "Temas ya creados" (#569): the closed vote offers as many options as playable genres, 1 to 3, and the open vote
  // counts only the genres the library plays (in any vibe: the vibe is fitted). With nothing playable, today's vote.
  // `closesAt`: when this vote closes; `afterResult`: it opens right after the result at the same close, so its
  // opening is not held back by the spacing (#518).
  function openVote(music: { genre: string; style?: string; vibe: string }, closesAt: number, afterResult = false) {
    const fromLibrary = current.library.source === "library";
    const allowed = fromLibrary ? [...new Set(Object.values(playableNow()).flat().map((v) => v.split("/")[0]))] : [];
    const open = allowed.length ? genres.ORDER.filter((g: string) => allowed.includes(g)) : null;
    if (current.vote.mode === "open") runner.openVote(null, open);
    else {
      // "Compuesta en tiempo real" composes what wins: a library-only genre (#575) is never offered there.
      const eligible = eligibleGenres(options.library, music.vibe, floorNow()).filter((g) => fromLibrary || genres.composable(g));
      runner.openVote(chooseOptions(eligible, genreValue(music.genre, music.style), runner.offered, fromLibrary ? 1 : undefined), open);
    }
    voteClosesAt = closesAt;
    // While Claude is off or on autopilot the vote does not choose the music: nothing is announced, and its reminders
    // wait for Claude to come back during the vote.
    announcer.opened(closesAt, afterResult, runner.status === "normal");
  }

  // ---- the vote's announcements in the chat (#518): from templates, never a Claude call --------------------------
  let voteClosesAt = 0;
  const voteNow = (): VoteNow => {
    const v = runner.vote({ endsAt: block.endsAt, closesAt: voteClosesAt });
    const genre = v.fields.find((f) => f.field === "music.genre");
    return { options: v.options, genres: (genre?.values || []).map((g) => ({ label: g.label, votes: g.votes })), examples: genres.ORDER.map((g: string) => optionLabel(g)) };
  };
  const announcer = new Announcer({
    timers: clock,
    settings: () => current.announcements,
    passMinutes: () => current.blocks.passMinutes,
    lastBotAt: () => lastBotAt,
    remaining: () => limiter.remaining(),
    dayCap: () => limiter.dayCap(),
    vote: voteNow,
    post: (kind, text) => {
      const r = runner;
      void r.announce(kind, text).catch(() => r.announcementSkipped(kind, "post"));
    },
    skip: (kind, reason) => runner.announcementSkipped(kind, reason),
    active: () => runner.status === "normal",
  });

  function scheduleBlock() {
    clock.clearTimeout(blockTimer);
    if (closed) return;
    const at = block.closed ? block.endsAt : block.closesAt;
    blockTimer = clock.setTimeout(() => (block.closed ? endBlock() : closeVote()), Math.max(0, at - clock.now()));
  }

  // The close's fresh read (#587): the vote closes once the chat was read one more time, or after CLOSE_READ_MS on
  // the controller's clock, whichever comes first, so the radio never waits on YouTube. `closing` names the close
  // that waits: a block ended by hand, a reset or the controller's close meanwhile leave it with nothing to do.
  let closing = 0;
  let closeReads = 0;
  function closeVote() {
    if (block.closed || closing) return;
    const id = (closing = ++closeReads);
    runner.closing(clock.now());
    const read = options.chat.readNow?.();
    if (!read) return finishClose();
    let timer: unknown;
    const late = new Promise<void>((resolve) => (timer = clock.setTimeout(resolve, CLOSE_READ_MS)));
    void Promise.race([read.catch(() => {}), late]).then(() => {
      clock.clearTimeout(timer);
      if (closing !== id || closed || block.closed) return;
      finishClose();
    });
  }

  // closeMinutes before the end: the next block's music by count, and its first track composed at once. A block
  // was voted, so someone is there: the composer's chat-window guard does not apply to this track.
  function finishClose() {
    closing = 0;
    block.closed = true;
    const normal = runner.status === "normal";
    // The schedule's music when the next block starts (#605), the bucket on air avoided: with no music vote it plays.
    const next = runner.closeBlock(autopilotState(sceneClock.now(block.endsAt).getTime(), playableNow(), runner.music, undefined, current.autopilot).music);
    // The result of the vote that closed, then the next vote's opening (#518). The next block's music starts at this
    // block's end; nothing waits on the posts.
    announcer.closed(normal ? voteResult(next.votes.genre || {}, next.music.genre, optionLabel(next.music.genre), block.endsAt) : null);
    openVote(next.music, block.endsAt + (current.blocks.blockMinutes - current.blocks.closeMinutes) * MINUTE_MS, true);
    voted = { votes: next.votes, profile: next.style ?? null, block: block.number + 1 };
    events.emit("block", { ...blockInfo(), next: next.music });
    scheduleBlock();
    prepare(next);
  }

  // A late vote changed the closed vote (#587): its counts go with the next block's first track, and when the music
  // it decides is another, the block says so and its first track is prepared again (the earlier one discarded).
  function revote(next: ReturnType<RoundRunner["closeBlock"]> & { changed: boolean }) {
    if (!block.closed) return;
    voted = { votes: next.votes, profile: next.style ?? null, block: block.number + 1 };
    if (!next.changed) return;
    events.emit("block", { ...blockInfo(), next: next.music });
    prepare(next);
  }

  // The next block's first track, composed at once for the music its vote decided.
  function prepare(next: ReturnType<RoundRunner["closeBlock"]>) {
    prepared = null;
    const id = ++preparing;
    // Off or on autopilot the scene plays the autopilot's choice: nothing to compose for the vote meanwhile.
    if (!options.composer || manualMusic || runner.status !== "normal" || musicKey(next.music) === musicKey(next.previous)) return;
    if (libraryFor(next.music, true)) return; // the next block plays the library: nothing to compose (#485)
    const music = { ...next.music };
    events.emit("composing", { music, claude: brain.on && musicSettings().composer === "claude", at: Date.now() });
    void options.composer
      .compose(music, undefined, { claude: brain.on, block: block.number + 1, ...(next.style && { style: next.style }) })
      .then((composition) => {
        if (id === preparing && !closed) prepared = { key: musicKey(music), composition };
      })
      .catch(() => {});
  }

  // The boundary: the voted music goes on air with the track composed for it, or (when the composer has not
  // finished) the generator's sheet, so nothing waits. Then the next block starts.
  function endBlock() {
    const started = runner.startBlock();
    const ready = prepared;
    produced = null;
    prepared = null;
    preparing++;
    // A library turned off by early ends is tried again in the new block (at its start when the music stays).
    const libraryWasOff = libraryOffInBlock !== null;
    libraryOffInBlock = null;
    libraryEarlyEnds = 0;
    // The next block's bucket has enough approved tracks: the library plays it, nothing is composed (#485).
    const fromLibrary = started && !manualMusic && runner.status === "normal" && libraryFor(started.music) ? { music: started.music, origin: voted || {} } : null;
    // Music that leaves the library stops its timer now, so no library track or composition follows the old bucket.
    if (started && !fromLibrary) stopLibrary();
    if (fromLibrary) {
      style = started!.style ? { id: started!.style, genre: started!.music.genre, vibe: started!.music.vibe } : null;
      voted = null;
    } else if (started && options.composer && !manualMusic && runner.status === "normal") {
      style = started.style ? { id: started.style, genre: started.music.genre, vibe: started.music.vibe } : null;
      const origin = voted || {};
      voted = null;
      if (ready && ready.key === musicKey(started.music)) publish(ready.composition, started.music, origin);
      else void options.composer.compose(started.music, undefined, { claude: false, block: block.number + 1 }).then((c) => !closed && publish(c, started.music, origin));
      scheduleTrack();
    }
    block = blockFrom(block.endsAt, block.number + 1);
    socket.broadcast({ type: "block", endsAt: block.endsAt, closesAt: block.closesAt });
    checkSchedule();
    votes.poke();
    feed?.block({ number: block.number, music: currentMusic(), composedBy: null, track: null });
    if (fromLibrary && !playLibrary(fromLibrary.music, fromLibrary.origin, block.number)) void newTrack();
    else if (!started && libraryWasOff && !libraryOnAir && !manualMusic && runner.status === "normal") playLibrary(currentMusic(), {}, block.number);
    events.emit("block", blockInfo());
    scheduleBlock();
  }

  function blockInfo(): BlockInfo {
    return { ...current.blocks, number: block.number, startedAt: block.startedAt, closesAt: block.closesAt, endsAt: block.endsAt, closed: block.closed, nextPassAt: nextAt };
  }

  const weather =
    options.weather === false
      ? null
      : startWeather(
          (reading) => {
            // A forced weather from the dev center wins over the real readings.
            if (!weatherOverride) socket.broadcast(reading);
            if (!weatherOverride) feed?.weather(reading);
          },
          {
            // Each reading is checked against the forecast models and, in a storm, the lightning mapper (#634);
            // the log keeps counts and decisions only.
            check: createWeatherCheck({ record: (r) => log(JSON.stringify({ at: new Date().toISOString(), weather_check: r })) }).check,
          },
        );
  // When the chat last spoke: the composer asks Claude only while there is someone there (cost guard).
  let lastChatAt = 0;
  // The greetings of one chat read go to the scene together, as soon as it is read (#443), not at the next pass.
  let greetingsSoon = false;
  options.chat.start((message) => {
    lastChatAt = Date.now();
    // A source whose messages carry when they were written (YouTube) has the vote count them by that time (#587).
    runner.receive(message, options.chat.publishedTimes === true);
    if (greetingsSoon) return;
    greetingsSoon = true;
    queueMicrotask(() => {
      greetingsSoon = false;
      runner.takeGreetings();
    });
  });

  // Claude on or off right now: by hand, by an override, or by the schedule.
  function checkBrain() {
    const next: BrainStatus = budgetStopUntil > Date.now() ? { on: false, reason: "budget", until: budgetStopUntil } : brainStatus(current, Date.now());
    const changed = JSON.stringify(next) !== JSON.stringify(brain);
    brain = next;
    runner.refreshStatus();
    feed?.brain(brain, runner.status);
    if (changed) events.emit("brain", brain);
  }
  const brainTimer = setInterval(checkBrain, BRAIN_CHECK_MS);

  // Once per Argentina day (and at start): expired blocks and old records go, the file's size is checked, and a backup is taken.
  let dailyOn = "";
  function daily() {
    const storage = options.storage;
    const today = argentinaDate(Date.now());
    if (dailyOn === today) return;
    dailyOn = today;
    // Blocked authors are handles: each block lasts `moderation.blockDays` (30 by default) unless an admin renews it.
    const expired = expireBlocked(current, Date.now());
    const gone =
      current.moderation.blockedAuthors.length - expired.moderation.blockedAuthors.length +
      current.moderation.blockedChannels.length - expired.moderation.blockedChannels.length;
    if (gone) {
      store.update((s) => {
        const kept = expireBlocked(s, Date.now()).moderation;
        return { moderation: { blockedAuthors: kept.blockedAuthors, blockedChannels: kept.blockedChannels } };
      });
      log(JSON.stringify({ blockedExpired: gone }));
    }
    if (!storage) return;
    (async () => {
      const removed = await storage.prune({ ...current.retention, reviewDays: current.review.days });
      if (removed.rounds + removed.security + removed.audit + removed.daily + removed.labels) log(JSON.stringify({ pruned: removed }));
      await storage.checkSize(current.storage.warnMb);
    })().catch(recordsFailed("prune"));
    if (!options.backupDir) return;
    // The deploy's archives hold security events too: they expire here as well, so a quiet main never keeps one (#584).
    try {
      const expiredArchives = expirePreDeployBackups(options.backupDir);
      if (expiredArchives) log(JSON.stringify({ preDeployExpired: expiredArchives }));
    } catch (err) {
      log(JSON.stringify({ preDeployExpireError: (err as Error)?.name || "Error" }));
    }
    storage
      .dailyBackup({ dir: options.backupDir, keep: current.storage.backupsKept, upload: options.backupUpload })
      .then((b) => b && log(JSON.stringify({ backup: b })))
      .catch((err) => log(JSON.stringify({ backupError: (err as Error)?.name || "Error" })));
  }
  daily();
  const pruneTimer = setInterval(daily, PRUNE_CHECK_MS);
  const visitsTimer = setInterval(() => runner.playInteraction(), VISITS_CHECK_MS);

  // Once a minute, for the daily summary: what plays and who decides. Off or on autopilot, the scene plays the
  // autopilot's choice for the hour; otherwise the rounds' latest.
  const minuteTimer = setInterval(() => {
    const now = Date.now();
    const status = runner.status;
    // The music on air (#561): the rounds' once one decided, else the schedule's, which plays the library.
    const music = decidedMusic();
    options.usage?.minute({ at: now, genre: music.genre, vibe: music.vibe, brainOn: brain.on, status });
    checkSchedule();
    noteSource(); // an approval or a file that went missing changes the reason
  }, MINUTE_MS);

  store.on("change", (next: Settings) => {
    const before = current;
    current = next;
    // A new pass interval times the next pass from the last one; a new block or close length applies from the
    // next block.
    if (next.blocks.passMinutes !== before.blocks.passMinutes && !running) schedulePass(Math.max(clock.now(), lastPassAt + next.blocks.passMinutes * MINUTE_MS));
    if (JSON.stringify(next.blocks) !== JSON.stringify(before.blocks)) events.emit("block", blockInfo());
    checkBrain();
    if (JSON.stringify(next.screenMessages) !== JSON.stringify(before.screenMessages)) socket.broadcast({ type: "messages", items: next.screenMessages.items, panel: next.screenMessages.panel, order: next.screenMessages.order, size: next.screenMessages.size });
    // The Audio quality applies live: each scene rebuilds its music on a new audio context with it (#428).
    if (JSON.stringify(next.audio) !== JSON.stringify(before.audio)) socket.broadcast({ type: "audio", quality: next.audio });
    // A new reminder cadence applies to the vote open now (#518); the texts and switches are read at each one.
    if (JSON.stringify(next.announcements.reminder) !== JSON.stringify(before.announcements.reminder)) announcer.reschedule();
    // The Piloto automático table applies live (#529): the scene runs it whenever it is on its autopilot.
    // The schedule's music (#561) follows the new table too.
    if (JSON.stringify(next.autopilot) !== JSON.stringify(before.autopilot)) {
      socket.broadcast({ type: "autopilot", table: next.autopilot });
      checkSchedule();
    }
    // The volumes apply live (#529): the scene ramps to them.
    if (JSON.stringify(next.mix) !== JSON.stringify(before.mix)) socket.broadcast({ type: "mix", ...next.mix });
    // "Estelita y la playa" (#530) applies live too.
    if (JSON.stringify(next.beach) !== JSON.stringify(before.beach)) socket.broadcast({ type: "beach", ...next.beach });
    // The holiday banner too (#691), whole, on or off: the scene decides by its own clock which days it shows.
    if (JSON.stringify(next.holidayBanner) !== JSON.stringify(before.holidayBanner)) socket.broadcast({ type: "banner", ...next.holidayBanner });
    if (next.library.source !== before.library.source) switchSource();
    // How lively Estelita is on her own applies live too (#556): her next whim comes at the new pace.
    if (next.estelita.liveliness !== before.estelita.liveliness) socket.broadcast({ type: "liveliness", level: next.estelita.liveliness });
    events.emit("settings", next);
  });

  // "Qué música suena" changed (#569): the music on air is fitted again (or kept, for "live"), the schedule follows,
  // and the track on air is replaced at once: the library's next track, or a composed one.
  function switchSource() {
    playableKey = "";
    runner.refit();
    checkSchedule(false);
    const live = current.library.source === "live";
    if (live) stopLibrary();
    // The library's first track is chosen synchronously inside newTrack, so the flag covers only it.
    switching = true;
    try {
      void newTrack(undefined, false, live);
    } finally {
      switching = false;
    }
    noteSource();
  }

  // What Música and Inicio show (#569), sent to the control center when it changes.
  function musicSource(): MusicSource {
    const setting = current.library.source;
    const playing = libraryOnAir ? "library" : "composed";
    const composingAgainst = setting === "library" && !libraryOnAir && !manualMusic;
    // A library turned off for the block by early ends could not play its files.
    const reason = composingAgainst ? libraryHealth(options.library) ?? (libraryOffInBlock === block.number ? "files_missing" : null) : null;
    return { setting, playing, title: runner.track.title, reason };
  }
  let sourceSeen = "";
  function noteSource() {
    const now = musicSource();
    const key = JSON.stringify(now);
    if (key === sourceSeen) return;
    sourceSeen = key;
    events.emit("music_source", now);
  }

  // The next pass, passMinutes after this one.
  function schedulePass(at = clock.now() + current.blocks.passMinutes * MINUTE_MS) {
    clock.clearTimeout(timer);
    const now = clock.now();
    nextAt = at;
    socket.broadcast({ type: "next_pass", seconds: Math.max(1, Math.round((at - now) / 1000)) });
    events.emit("next", nextAt);
    timer = clock.setTimeout(() => void tick(), Math.max(0, at - now));
  }

  async function tick() {
    if (running) return;
    clock.clearTimeout(timer);
    running = true;
    lastPassAt = clock.now();
    events.emit("running");
    try {
      await runner.runPass();
    } finally {
      running = false;
      schedulePass();
    }
  }

  // The public feed's minute: the state snapshot (a restarted site recovers by itself), the day's totals and the spend.
  let feedTimer: unknown = null;
  const feedTick = () => {
    if (closed || !feed) return;
    if (options.usage) feed.daily(options.usage.today());
    feedSpend().catch(recordsFailed("spend"));
    feed.state();
    feedTimer = clock.setTimeout(feedTick, FEED_STATE_MS);
  };
  if (budget) await checkBudget().catch(recordsFailed("budget"));
  feedSpend().catch(recordsFailed("spend"));
  if (feed) feedTimer = clock.setTimeout(feedTick, FEED_STATE_MS);
  openVote(currentMusic(), block.closesAt);
  schedulePass();
  scheduleBlock();
  checkBrain();
  musicTimer = clock.setTimeout(checkMusic, MUSIC_CHECK_MS);
  if (readOnAir) onAirTimer = clock.setTimeout(() => void checkOnAir(), ON_AIR_CHECK_MS);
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
    block: blockInfo,
    runNow: () => void tick(),
    rebuildMusic,
    requestRestart,
    brainStatus: () => ({ ...brain }),
    sceneClients: () => socket.clients(),
    wsPort: () => socket.port(),
    musicHealth: () => musicHealth.status(),
    musicSource,
    publicFeed: () => feed?.counters() ?? null,
    visits: () => runner.visits(),
    addVisit(kind, name) {
      devOnly("addVisit");
      return runner.addVisit(kind, name);
    },
    sendToScene(message) {
      devOnly("sendToScene");
      overrides.remember(message);
      socket.broadcast(message as SceneMessage);
    },
    endBlockNow() {
      devOnly("endBlockNow");
      clock.clearTimeout(blockTimer);
      // At once, with no read of the chat: the laboratory stays instant.
      if (!block.closed) finishClose();
      block.endsAt = clock.now();
      endBlock();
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
        overrides.forget("music");
        socket.broadcast({ type: "dev", command: "music", auto: true } as unknown as SceneMessage);
      } else {
        const { genre = before.genre, vibe = before.vibe, bpm, style: asked } = change as { genre?: string; style?: string; vibe?: string; bpm?: number };
        // The style asked for must be the genre's; without one, the held style stays while the genre does.
        if (asked !== undefined && !genres.styleOf(genre, asked)) throw new RangeError(`style ${String(asked)} is not a style of ${genre}`);
        const kept = (before as { style?: string }).style;
        const style = asked ?? (genre === before.genre ? kept : undefined);
        const tune = { genre, ...(style && { style }), vibe };
        // A new genre, style or vibe starts at its typical bpm; a bpm asked for moves inside the genre's range.
        manualMusic = bpm === undefined ? genres.settle({ ...tune, bpm: before.bpm }, before) : { ...tune, bpm: genres.clampBpm(genre, bpm, style, vibe) };
        const command = { type: "dev", command: "music", ...manualMusic };
        overrides.remember(command);
        socket.broadcast(command as unknown as SceneMessage);
      }
      const after = currentMusic();
      const styleOf = (m: { style?: string }) => m.style ?? null;
      if (after.genre !== before.genre || after.vibe !== before.vibe || styleOf(after) !== styleOf(before)) void newTrack();
    },
    setWeather(next) {
      devOnly("setWeather");
      // A simulation from the dev center (full reading, marked forced) wins over the real readings until "real".
      // Without its own sunrise and sunset, a simulation keeps today's real ones (the scene does the same).
      const real = weather?.last();
      weatherOverride = next ? { ...(real?.sunrise && { sunrise: real.sunrise, sunset: real.sunset }), ...next, type: "weather", forced: true } : null;
      if (weatherOverride) overrides.remember(weatherOverride as unknown as { type: string });
      else overrides.forget("weather");
      const reading = weatherOverride || weather?.last();
      if (reading) socket.broadcast(reading);
      if (reading) feed?.weather(reading);
    },
    setClock(next) {
      devOnly("setClock");
      const forced = next && (next.hour !== null || next.speed !== 1) ? next : null;
      sceneClock.setFake(forced);
      // The scene's clock follows the controller's, and a scene that reconnects gets it again.
      const command = { type: "dev", command: "clock", hour: forced ? forced.hour : null, speed: forced ? forced.speed : 1 };
      overrides.remember(command);
      socket.broadcast(command as unknown as SceneMessage);
      checkSchedule();
    },
    configure(next) {
      store.update({ blocks: next });
    },
    settings: () => ({ ...current.blocks }),
    reset() {
      devOnly("reset");
      overrides.clear();
      manualMusic = null;
      style = null;
      runner = createRunner();
      socket.broadcast({ type: "dev", command: "reset" } as unknown as SceneMessage);
      for (const message of runner.snapshot()) socket.broadcast(message);
      runner.refreshStatus();
      useRealWeather();
      sceneClock.setFake(null);
      lastPassAt = clock.now();
      prepared = null;
      preparing++;
      closing = 0;
      stopLibrary();
      block = blockFrom(clock.now(), 1);
      openVote(currentMusic(), block.closesAt);
      socket.broadcast({ type: "block", endsAt: block.endsAt, closesAt: block.closesAt });
      socket.broadcast(runner.vote(block));
      checkSchedule(false); // the real clock again: the scene hears the hour's music, and the track below plays it
      schedulePass();
      scheduleBlock();
      void newTrack();
    },
    close() {
      closed = true;
      stopLibrary();
      clock.clearTimeout(musicTimer);
      if (feedTimer) clock.clearTimeout(feedTimer);
      feed?.close();
      if (onAirTimer) clock.clearTimeout(onAirTimer);
      clock.clearTimeout(timer);
      clock.clearTimeout(blockTimer);
      votes.stop();
      announcer.stop();
      clearTimeout(trackTimer);
      clearInterval(brainTimer);
      if (unreadableTimer) clearTimeout(unreadableTimer);
      clearInterval(pruneTimer);
      clearInterval(visitsTimer);
      clearInterval(minuteTimer);
      weather?.stop();
      options.chat.stop();
      socket.close();
    },
  });
  // Everything a scene's first messages read exists now: the scenes that connected meanwhile get them, in order.
  socket.open();
  // The runner changes on reset, so it is read through a getter.
  return Object.defineProperty(controller, "runner", { get: () => runner, enumerable: true }) as Controller;
}
