// The controller: reads a chat source, counts the vote live, runs a pass every passMinutes and changes the music
// once per block (controller/block.ts), keeps the scene up to date through the WebSocket and writes one JSON log
// line per pass. The control center's settings (controller/settings.ts) apply live: Claude on/off and its
// schedule, the block, pass and close lengths, what goes on screen and moderation; every brain call is added to
// the usage meter (controller/usage.ts).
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
import { RANGES, SettingsStore, brainStatus, type BrainStatus, type Settings } from "./settings.ts";
import { BudgetWatch } from "./costs.ts";
import { ENGINE_DEFAULTS, type EngineSettings } from "./engine-settings.ts";
import { BLOCK_DEFAULTS, blockTimes, throttle, type BlockSettings, type BlockTimes } from "./block.ts";
import type { Music } from "./validation.ts";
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
  // The pass and block timers' clock; a fake one in tests.
  clock?: Clock;
  // The block, pass and close lengths (minutes); the settings' blocks section when left out.
  blocks?: () => BlockSettings;
  log?: (line: string) => void;
};

export type Clock = { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type RoundSettings = { roundSeconds: number; maxPerHour: number | null };
// The passes and the block right now, for the control center: when Claude reads the chat next, when the block's
// vote closes and when its music ends.
export type PaceInfo = { seconds: number; reason: string; nextAt: number; block: BlockTimes; settings: BlockSettings };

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
  // Development only: the block's vote closes (if still open) and the next block starts now.
  endBlockNow(): Promise<void>;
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
  const clock = options.clock ?? REAL_CLOCK;
  const blockSettings = options.blocks ?? (() => BLOCK_DEFAULTS);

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
    if (r.stopUntil && r.stopUntil !== budgetStopUntil) {
      budgetStopUntil = r.stopUntil;
      checkBrain();
    }
  }
  let nextAt = 0;
  let timer: unknown;
  let running = false;
  let weatherOverride: Weather | null = null;
  // The block on air: when it ends and when its vote closes (controller/block.ts).
  let block: BlockTimes = blockTimes(clock.now(), blockSettings());
  // The live vote goes to the scene at most once a second, counts only.
  const voteOut = throttle(() => socket.broadcast(runner.vote(block)), clock);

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
      send({ type: "next_pass", seconds: Math.max(1, Math.round((nextAt - clock.now()) / 1000)) });
      send({ type: "block", endsAt: block.endsAt, closesAt: block.closesAt });
      send(runner.vote(block));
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
      maxPerHour: Number.MAX_SAFE_INTEGER, // passes run on their own timer: no hourly cap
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
            onMusic: (change: { music: { genre: string; vibe: string }; titleHint?: string; style?: string }) => {
              style = change.style ? { id: change.style, genre: change.music.genre, vibe: change.music.vibe } : null;
              void (manualMusic || newTrack(change.titleHint));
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
    fresh.on("vote", () => {
      if (fresh === runner) voteOut.poke();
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
  let again: { hint?: string; asked?: boolean } | null = null;
  // Bumped at each block boundary: a track still being composed for the block that ended is dropped.
  let generation = 0;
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
  async function newTrack(titleHint?: string, asked = false) {
    if (!options.composer || closed) return;
    if (composing) {
      again = { hint: titleHint ?? again?.hint, asked: asked || Boolean(again?.asked) };
      return;
    }
    composing = true;
    const gen = generation;
    const music = { ...currentMusic() };
    const s = musicSettings();
    // Cost guard: Claude composes while someone is there (a chat message in the last chatWindowMinutes, or a
    // compose asked from the control center); otherwise the generator writes the track.
    const audience = asked || !s.claudeOnlyWithChat || Date.now() - lastChatAt < s.chatWindowMinutes * 60_000;
    const claude = brain.on && audience;
    events.emit("composing", { music, claude: claude && s.composer === "claude", at: Date.now() });
    let composition: Composition | null = null;
    try {
      const styled = style && !manualMusic && style.genre === music.genre && style.vibe === music.vibe ? style.id : null;
      composition = await options.composer.compose(music, titleHint, { claude, ...(styled && { style: styled }) });
    } finally {
      composing = false;
    }
    if (closed) return;
    if (gen !== generation) {
      // The block ended meanwhile and its first track is on: this one is not played, but its cost counts.
      if (composition) spent(composition, music);
      again = null;
      return;
    }
    const now = currentMusic();
    if (now.genre !== music.genre || now.vibe !== music.vibe) again = again || {}; // the music moved on meanwhile
    if (composition && !again) publish(composition, music);
    else if (composition) spent(composition, music);
    scheduleTrack();
    if (again) {
      const next = again;
      again = null;
      void newTrack(next.hint, next.asked);
    }
  }
  // A composition's cost and its line in the log and the summary, played or not.
  function spent(composition: Composition, music: { genre: string; vibe: string }, number: number | null = null) {
    log(JSON.stringify({ at: new Date().toISOString(), composition: { number, title: number === null ? null : composition.sheet.title, genre: music.genre, vibe: music.vibe, source: composition.source, ms: composition.durationMs, usage: composition.usage ?? null, error: composition.error ?? null } }));
    options.usage?.composition({ at: Date.now(), source: composition.source, durationMs: composition.durationMs, usage: composition.usage, failed: Boolean(composition.error) });
    recordCall("composer", { at: Date.now(), durationMs: composition.durationMs, usage: composition.usage, ok: composition.source === "claude", usageLimit: Boolean(composition.usageLimit) });
    if (composition.usageLimit) recordSecurityEvent({ type: "usage_limit", details: { kind: "composer", error: composition.error } });
    if (options.usage) events.emit("usage", options.usage.today());
  }

  // A sheet goes on air: a new track number, its title and the sheet to the scene.
  function publish(composition: Composition, music: { genre: string; vibe: string }) {
    const track = runner.setTrack(composition.sheet.title);
    sheetMessage = { type: "track_sheet", number: track.number, sheet: composition.sheet };
    socket.broadcast({ type: "track", ...track });
    socket.broadcast(sheetMessage);
    spent(composition, music, track.number);
    events.emit("composition", { ...composition, number: track.number, at: Date.now() });
  }

  // ---- blocks: the vote closes closeMinutes before the end, the next music starts at the boundary ---------
  let closeTimer: unknown;
  let endTimer: unknown;
  // The next block's music, decided at the close, and its first track, composed from then on.
  let nextBlock: { music: Music; style?: string; done: Composition | null; used: boolean } | null = null;

  function scheduleBlock() {
    clock.clearTimeout(closeTimer);
    clock.clearTimeout(endTimer);
    const now = clock.now();
    if (block.open) closeTimer = clock.setTimeout(closeVote, Math.max(0, block.closesAt - now));
    endTimer = clock.setTimeout(() => void endBlock(), Math.max(0, block.endsAt - now));
    socket.broadcast({ type: "block", endsAt: block.endsAt, closesAt: block.closesAt });
    events.emit("pace", paceInfo());
  }

  function closeVote() {
    if (!block.open || closed) return;
    block = { ...block, open: false };
    const decided = runner.closeVote();
    const entry: NonNullable<typeof nextBlock> = { music: decided.music, ...(decided.style && { style: decided.style }), done: null, used: false };
    nextBlock = entry;
    voteOut.poke();
    log(JSON.stringify({ at: new Date(clock.now()).toISOString(), close: { genre: decided.music.genre, vibe: decided.music.vibe, bpm: decided.music.bpm, changes: decided.changes.map((c) => c.field), ties: decided.ties.length, held: decided.held.length } }));
    events.emit("close", { music: decided.music, at: clock.now() });
    events.emit("pace", paceInfo());
    // The next block's first track, composed now so nothing waits on air. A block was voted: someone is there.
    if (!options.composer || manualMusic) return;
    events.emit("composing", { music: entry.music, claude: brain.on && musicSettings().composer === "claude", at: Date.now() });
    options.composer
      .compose(entry.music, undefined, { claude: brain.on, ...(entry.style && { style: entry.style }) })
      .then((composition) => {
        if (entry.used) spent(composition, entry.music); // too late: the generator's sheet started instead
        else entry.done = composition;
      })
      .catch((err) => log(JSON.stringify({ composeError: String(err) })));
  }

  async function endBlock() {
    if (closed) return;
    if (block.open) closeVote();
    const next = nextBlock ?? { music: runner.music, done: null, used: false };
    nextBlock = null;
    next.used = true;
    generation++;
    style = next.style ? { id: next.style, genre: next.music.genre, vibe: next.music.vibe } : style && style.genre === next.music.genre && style.vibe === next.music.vibe ? style : null;
    block = blockTimes(clock.now(), blockSettings());
    runner.startBlock(next.music);
    scheduleBlock();
    voteOut.poke();
    if (!options.composer || manualMusic) return;
    // The first track of the block: the one composed since the close, or the generator's sheet right now.
    const composition = next.done ?? (await options.composer.compose(next.music, undefined, { claude: false, ...(next.style && { style: next.style }) }));
    if (closed) return;
    publish(composition, next.music);
    scheduleTrack();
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
    if (removed.rounds + removed.security + removed.audit + removed.daily + removed.labels) log(JSON.stringify({ pruned: removed }));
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
    checkBrain();
    if (JSON.stringify(next.screenMessages) !== JSON.stringify(before.screenMessages)) socket.broadcast({ type: "messages", items: next.screenMessages.items });
    events.emit("settings", next);
  });

  // The next pass, passMinutes after the last one (a new interval applies from the next pass).
  function schedule(from = clock.now()) {
    clock.clearTimeout(timer);
    const now = clock.now();
    nextAt = Math.max(now, from + blockSettings().passMinutes * 60_000);
    socket.broadcast({ type: "next_pass", seconds: Math.max(1, Math.round((nextAt - now) / 1000)) });
    events.emit("next", nextAt);
    events.emit("pace", paceInfo());
    timer = clock.setTimeout(() => void tick(), Math.max(0, nextAt - now));
  }

  function paceInfo(): PaceInfo {
    const settings = { ...blockSettings() };
    const reason = `Claude lee el chat cada ${settings.passMinutes} min · bloques de ${settings.blockMinutes} min, la votación cierra ${settings.closeMinutes} min antes`;
    return { seconds: settings.passMinutes * 60, reason, nextAt, block: { ...block }, settings };
  }

  let lastPassAt = clock.now();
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
      schedule(lastPassAt);
    }
  }

  if (budget) checkBudget();
  // The first block plays the autopilot's choice for the hour, the same the scene plays before any vote.
  runner.startBlock(autopilotState(clock.now()).music);
  scheduleBlock();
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
    endBlockNow() {
      devOnly("endBlockNow");
      return endBlock();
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
      generation++;
      nextBlock = null;
      block = blockTimes(clock.now(), blockSettings());
      runner.startBlock(autopilotState(clock.now()).music);
      scheduleBlock();
      lastPassAt = clock.now();
      schedule();
      void newTrack();
    },
    close() {
      closed = true;
      clock.clearTimeout(timer);
      clock.clearTimeout(closeTimer);
      clock.clearTimeout(endTimer);
      voteOut.cancel();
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
