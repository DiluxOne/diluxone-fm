// A round (docs/SPEC.md 4.4 and 6): gather the chat, split the greetings, filter, ask the brain,
// validate, apply to the scene and reply once.
import type { AudioQuality } from "./audio-quality.ts";
import type { BandKind, BandSize, PanelMoments, ScreenMessage } from "./screen-messages.ts";
import type { AutopilotTable, BeachSettings } from "./settings.ts";
import type { HolidayBanner } from "./holiday-banner.ts";
import { EventEmitter } from "node:events";
import clock from "../scene/clock.js";
import genres from "../scene/genres.js";
import weatherModel from "../scene/weather-model.js";
import { autopilotState, BrainHealth, type Mode } from "./autopilot.ts";
import type { Playable } from "./library.ts";
import type { Brain, BrainResult } from "./brain.ts";
import { foldName, voterKey, type ChatMessage } from "./chat.ts";
import { groupKey, summarize, type Request } from "./audience.ts";
import { BlockTally, MUSIC_FIELDS, blockScreen, blockVote, musicVotes, passReply, passScreen, resolvedValues, voteMessage, voteResult, type VoteMessage, type VoteResult } from "./block.ts";
import { fromName } from "./names.ts";
import { anyCounted, emptyCounts, type AnnouncementCounts, type AnnouncementKind, type SkipReason } from "./announcements.ts";
import { EstelitaLine, LINE_STATES, LINE_VISITS_MAX, type LineRequest } from "./estelita-line.ts";
import { CLEAR_CONFIDENCE, OUTDOOR, decide, raining, describe, greetingsVoteNothing, listsOptions, optionsLine, type Ask, inStyle, readAsk, tally, templateReply, uncoveredOf, unclear, visitsOf, visitsResolved, genreValue, splitGenre, RESOLVED_FIELDS, type BrainAnswer, type LineItem, type Outcome, type Field, type Resolution, type Change, type Held, type State, type Tie, type Uncovered } from "./decide.ts";
import { asksSomething, understand, votesSomething } from "./understand.ts";
import { inOptions, optionLabel, optionNumber, type VoteOption } from "./vote-options.ts";
import { filterMessages, greetsEstelita, isGreeting, SECURITY_REASONS, STRIKE_REASONS, TEXT_MAX, type Dropped, type DropReason } from "./filter.ts";
import type { Usage } from "./usage.ts";
import { recordSecurityEvent as logSecurityEvent } from "./store/events.ts";
import { lineEntry, requestersOf, tierFor, VisitPlanner, WAITING_SHOWN, type SceneVisit, type Tier, type VisitLine } from "./interactions.ts";
import {
  INTERACTION_KINDS,
  sanitizeName,
  validateDecision,
  replyProblem,
  type ReplyProblem,
  impersonatesBot,
  screenTextProblem,
  validateInteractions,
  validateOnScreen,
  type Decision,
  type Interaction,
  type InteractionKind,
  type Music,
  type Offensive,
  type OnScreenItem,
  type Scene,
  type ValidationContext,
} from "./validation.ts";
import type { ReplyTexts } from "./reply-texts.ts";

export const ROUNDS_PER_HOUR = 20;
export const STRIKES_TO_BLOCK = 3; // the default of the setting (moderation.strikesToBlock): harmful messages per viewer and Argentina day
export const QUEUE_MAX = 2_000; // messages kept between rounds; older ones are counted as "overflow"
const GREETINGS_KEPT = 10;
const PENDING_KEPT = 5;
export const BRAIN_TIMEOUT_MS = 20_000;
const READINGS_MAX = 100;
const CHAT_REPLY_MAX = 200; // schema/round.schema.json
const OFFERED_KEPT = 24; // the option sets offered before, for the rotation (controller/vote-options.ts)

export type Reading = { author: string; text: string; reading: string[]; confidence: number; brain?: string[] };

// The brain names visitors by handle only: each takes the channel of the round's first message with that handle.
function withChannels<T extends { author: string; channel?: string }>(list: T[], accepted: ChatMessage[]): T[] {
  return list.map((x) => {
    const channel = x.channel || accepted.find((m) => foldName(m.author) === foldName(x.author))?.channel;
    return channel ? { ...x, channel } : x;
  });
}

// A request of Estelita's line as the reply tells it (#619): a state, or a visit's kind and visitor.
function lineItem(r: LineRequest): LineItem {
  if (r.kind === "state") return { state: r.state };
  const v = r.visit;
  return { visit: v.kind, name: "name" in v ? v.name : "" };
}

// A bubble's author and words, to know it again after the filter's copies.
const bubbleKey = (m: { author: string; text: string }) => `${m.author}\u0000${m.text.trim()}`;

// What the report keeps of a visit: the channel only keys the planner, and never leaves the round.
function withoutChannel({ channel: _, ...visit }: Interaction): Interaction {
  return visit;
}

// Each message with the classifier's reading and, when its item went to the brain, what the brain resolved.
function readingsOf(accepted: ChatMessage[], items: (Request & { id: number })[], resolved: NonNullable<BrainAnswer["resolved"]>): Reading[] {
  return accepted.slice(0, READINGS_MAX).map((m) => {
    const u = understand(m.text);
    const item = items.find((i) => i.text === m.text || i.sample_authors.includes(m.author));
    const r = item && resolved.find((x) => x.id === item.id);
    const brain = r && Object.entries(r).filter(([k]) => k !== "id").map(([k, v]) => `${k}=${v}`);
    return { author: m.author, text: m.text, reading: u.hints, confidence: u.confidence, ...(brain && { brain }) };
  });
} // past it, the round's decision stands with the template reply

// What the scene shows: "off" is Claude switched off on purpose (the scene runs on its own, quietly);
// "autopilot" is Claude failing (the scene shows the siesta note).
export type SceneStatus = Mode | "off";

// One bubble: the author's display name and words; `toEstelita` (#514), only when true and only on a bubble new in
// that message, has her react to it.
export type GreetingItem = { author: string; text: string; toEstelita?: true };

export type SceneMessage =
  | { type: "round"; round: number; scene: Scene; music: Music; screen: string }
  | { type: "greetings"; items: GreetingItem[] }
  | { type: "messages"; items: ScreenMessage[]; panel?: PanelMoments; order?: BandKind[]; size?: BandSize }
  | { type: "track"; title: string; number: number }
  | { type: "status"; mode: SceneStatus }
  | { type: "next_pass"; seconds: number }
  | { type: "block"; endsAt: number; closesAt: number }
  | VoteMessage
  | { type: "track_sheet"; number: number; sheet: unknown }
  // A recorded track of the library (#485): the scene asks the controller for it by this id alone.
  | { type: "library_track"; number: number; id: string; title: string; name?: string; gainDb: number; crossfadeSeconds: number }
  | WeatherMessage
  | ({ type: "interaction" } & SceneVisit)
  | { type: "hello"; mode: "development" | "production" }
  | { type: "chat_replied" } // the bot replied in the chat after a pass (#443): no fields, never the reply's text
  | { type: "estelita_outing"; state: string } // the chat took her out in the rain (#618): a catalog state, one-shot
  // A state Estelita's line starts (#619): her state alone, never a round (a round would end the scene's autopilot and
  // freeze the schedule's music and waves before any round or block decided).
  | { type: "estelita"; state: string }
  | { type: "music_rebuild" } // to the kiosk alone (controller/music-health.ts, #428)
  | { type: "audio"; quality: AudioQuality } // the Audio quality setting, to every scene (#428)
  | { type: "autopilot"; table: AutopilotTable } // the Piloto automático table, to every scene (#529)
  | { type: "mix"; musicDb: number; effectsDb: number } // the music and effects volumes, to every scene (#529)
  | { type: "schedule"; music: Music } // the autopilot's music for the hour as the controller decided it (#561)
  | { type: "liveliness"; level: "calm" | "normal" | "lively" } // how lively Estelita is on her own, to every scene (#556)
  | ({ type: "beach" } & BeachSettings) // "Estelita y la playa" (#530), to every scene
  | ({ type: "banner" } & HolidayBanner); // the holiday banner (#691), whole, to every scene

// The round's asks with the brain's resolutions read into the messages they resolve, every message of the
// resolved item's group taking them (as `#addResolved` does in a pass); the brain's reading of a field wins
// over the classifier's unsure one for the same message.
function withResolvedAsks(asks: Ask[], accepted: ChatMessage[], items: { id: number; text: string }[], resolved: Resolution[]): Ask[] {
  const out = asks.map((a) => ({ ...a, values: { ...a.values } }));
  const seen = new Set<number>();
  for (const r of resolved) {
    const item = items.find((i) => i.id === r.id);
    if (!item || seen.has(r.id)) continue;
    seen.add(r.id);
    const values: Partial<Record<Field, string>> = {};
    for (const [key, field] of RESOLVED_FIELDS) {
      const value = key === "genre" && typeof r.genre === "string" ? genreValue(r.genre, r.style) : r[key];
      if (typeof value === "string") values[field] = value;
    }
    accepted.forEach((m, i) => {
      if (groupKey(m.text) === groupKey(item.text)) out[i].values = { ...out[i].values, ...values };
    });
  }
  return out;
}

// One vote per viewer per parameter, the latest winning (#514): the filter keeps a viewer's non-votes, and the
// brain may read one of them as a vote, so a viewer's earlier value for that field gives way to it.
function oneVotePerViewer(asks: Ask[]): Ask[] {
  const last = new Map<string, number>();
  asks.forEach((a, i) => {
    for (const field of Object.keys(a.values)) last.set(`${voterKey(a)}\u0000${field}`, i);
  });
  return asks.map((a, i) => ({ ...a, values: Object.fromEntries(Object.entries(a.values).filter(([field]) => last.get(`${voterKey(a)}\u0000${field}`) === i)) }));
}

export type RoundReport = {
  at: number;
  kind?: "pass"; // a pass of a block (controller/block.ts); without it, a whole round
  round?: number;
  skipped?: "no-requests" | "hourly-cap" | "brain-off" | "running";
  capped?: boolean; // a pass past ROUNDS_PER_HOUR: it ran without Claude (the count and the template reply)
  accepted: ChatMessage[];
  dropped: Dropped[];
  greetings: ChatMessage[];
  greetingsShown?: number;
  shown?: OnScreenItem[];
  interactions?: Interaction[];
  visits?: { tier: Tier; requesters: number; planned: SceneVisit[] };
  struck?: string[];
  overflow?: number; // messages pushed out of a full queue (QUEUE_MAX) since the last round or pass: a count only
  input?: unknown;
  decision?: Decision;
  errors?: string[];
  rejected?: boolean; // the brain answered and validation turned the answer down (a security event)
  usageLimit?: boolean; // the plan's usage limit (a security event)
  brainMs?: number;
  usage?: Usage;
  normalized?: string[]; // what the api engine trimmed to the schema's limits, and a replaced reply
  replyDropped?: ReplyProblem; // Claude's reply was promotion or quoted a viewer: the template went out instead
  withheld?: string[]; // fields left out of a good decision (a chat reply that named an artist or was offensive)
  decideMs?: number; // the counting part of the round (controller/decide.ts)
  decided?: { changes: Change[]; ties: Tie[]; held: Held[]; waited: boolean };
  fallback?: boolean; // the brain failed, was late or wrote something invalid: the template reply went out
  uncovered?: Uncovered[]; // requests for artists, songs or styles we don't have (the brain says what they were)
  // What each message was read as, by the pre-classifier and (for the items it got) the brain. Chat text: it lives
  // in memory for the control center's "Lo entendió mal" and is never stored with the round.
  readings?: Reading[];
  // The vote announcements sent and skipped since the previous report, by kind (and why skipped): counts only (#518).
  announcements?: AnnouncementCounts;
  mode: SceneStatus;
};

// What the control center decides, read at every round (settings change live).
export type RoundPolicy = {
  brainOn: boolean;
  onScreen: { greetings: boolean; kind: boolean; dedications: boolean };
  blockedAuthors: string[]; // by display name: the older entries, kept until removed
  blockedChannels?: string[]; // by the viewer's stable id, whatever name they write with
  blockedWords: string[];
  replies?: ReplyTexts; // the template replies (controller/reply-texts.ts, #528); the defaults without
  strikesToBlock?: number; // harmful messages in an Argentina day that block the viewer; STRIKES_TO_BLOCK without
};
const OPEN_POLICY: RoundPolicy = { brainOn: true, onScreen: { greetings: true, kind: true, dedications: false }, blockedAuthors: [], blockedChannels: [], blockedWords: [] };

export type RoundDeps = {
  brain: Brain;
  broadcast: (message: SceneMessage) => void;
  // True when the reply really went out (controller/reply.ts); `announcement`: a vote announcement (#518), outside
  // the near-repeat check.
  reply: (text: string, options?: { announcement?: boolean }) => unknown;
  // The bot's messages left today (the limiter's remaining()), to tell the day's quota from a failed post.
  replyRoom?: () => number;
  now?: () => number;
  maxPerHour?: number;
  blocked?: ReadonlySet<string>;
  // When a composer owns the tracks: called when a round changes the genre or the vibe, with the brain's
  // suggested title as a hint. Without it the runner announces the brain's track_title itself.
  // `style`: the artist profile (id) the new music was asked as, for the composer only.
  // `round` and `votes` (counts per value only): what produced it, for the Listening room.
  onMusic?: (change: { music: Music; previous: Music; titleHint?: string; style?: string; round?: number; votes?: Record<string, Record<string, number>> }) => void;
  policy?: () => RoundPolicy;
  // Each item sent to the brain carries the pre-classifier's reading (default on; the eval turns it off to compare).
  hints?: boolean;
  // Ajustes finos (#529, settings.json's `tuning`): a value or a getter read on each pass, the constant without one.
  holdMinutes?: number | (() => number); // a new genre or vibe holds at least this long (decide.ts HOLD_MINUTES)
  brainTimeoutMs?: number | (() => number); // Claude's wait per pass (BRAIN_TIMEOUT_MS)
  clearConfidence?: () => number; // under it, an item goes to Claude (decide.ts CLEAR_CONFIDENCE)
  failuresToAutopilot?: () => number; // failures in a row before the autopilot (autopilot.ts FAILURES_TO_AUTOPILOT)
  // Blocks a viewer in the control center (after STRIKES_TO_BLOCK harmful messages in a day): by `channel` when the
  // message has one, the display name only for one without.
  block?: (author: string, channel?: string) => void;
  // Every dropped message that is a security event (SECURITY_REASONS), once: the author and an excerpt of at
  // most SECURITY_EXCERPT_MAX characters. Where it is kept (and pruned after 30 days) is the store's business.
  recordSecurityEvent?: (event: SecurityEvent) => void;
  // The current weather reading (real, or simulated in the dev center): the sky and the time of day are always
  // real, and the waves stay within what this weather allows (decide.ts).
  weather?: () => WeatherMessage | null;
  // The saved Piloto automático table (#529, settings.json's `autopilot`); without it, today's schedule.
  autopilotTable?: () => unknown;
  // What the library plays per vibe (controller/library.ts libraryPlayable), for the autopilot's hour (#561).
  playable?: () => Playable;
  // "Temas ya creados" (#569): the music that really plays for a decided one (controller/library.ts fitToLibrary),
  // applied wherever the music on air is set, so the vote's result, the block and the title name it. Without it, or
  // with "Compuesta en tiempo real", the music is kept as decided.
  fitMusic?: (music: Music) => Music;
  // #619: Estelita's state pinned by hand (the Laboratorio): the line starts no state while it holds.
  pinned?: () => boolean;
};

// The weather the controller sends the scene (controller/weather.ts, validated by scene/weather-model.js).
export type WeatherMessage = {
  type: "weather";
  temperature: number;
  description: string;
  code?: number;
  cloud?: number;
  precipitation?: { rain: number; showers: number; snow: number };
  wind?: { speed: number; direction: number; gusts?: number };
  visibility?: number;
  isDay?: boolean;
  sunrise?: string;
  sunset?: string;
  moon?: number;
  forced?: boolean;
};

export type SecurityEvent = { at: number; reason: DropReason; author: string; excerpt: string };
export const SECURITY_EXCERPT_MAX = 200;

type Early = { greetings: ChatMessage[]; dropped: Dropped[]; shown: number; struck: string[]; greeted: Set<string> };
const emptyEarly = (): Early => ({ greetings: [], dropped: [], shown: 0, struck: [], greeted: new Set() });

export class RoundRunner extends EventEmitter {
  scene: Scene = { waves: 0.5, estelita: "watching_sea", time_of_day: "auto" };
  music: Music = { genre: "bossa", vibe: "chill", bpm: genres.get("bossa").vibes.chill.bpm };
  track = { number: 1, title: "Estelita persigue la espuma" };

  #deps: RoundDeps;
  #now: () => number;
  #health: BrainHealth;
  #queue: ChatMessage[] = [];
  #overflow = 0; // messages pushed out of the full queue since the last intake
  #round = 0;
  // Which variant of the options line the next reply that lists them says (#562): replies in a row differ.
  #optionsTurn = 0;
  #roundsAt: number[] = [];
  #pending: string[] = [];
  #greetings: GreetingItem[] = [];
  // The greetings taken between passes (takeGreetings), reported with the next one; `greeted` holds the viewers
  // (voterKey) already taken since the last pass, so one viewer shows one greeting a pass, as filterMessages gives a
  // batch.
  #early: Early = emptyEarly();
  #visits = new VisitPlanner();
  // Estelita's line (#619): what the chat clearly asks of her, started as soon as it is read; `served` holds the ids of
  // the messages it took (the pass does not serve them again), `did` what it started since the last pass.
  #line = new EstelitaLine();
  #served = new Set<string>();
  #did: LineRequest[] = [];
  // The last state the line started, for a scene that reconnects with no round to carry it (#621).
  #lineSent: string | null = null;
  // The line's visits: who asked each (for the report's interactions, never the scene), and the viewers whose visit
  // started since the last pass (one visit each a pass, as the pass's planner gives).
  #askedBy = new WeakMap<SceneVisit, Interaction>();
  #didVisits: Interaction[] = [];
  #reported = new WeakSet<Interaction>();
  #visited = new Set<string>();
  #strikes = new Map<string, { day: string; count: number; blocked: boolean }>();
  #last: Extract<SceneMessage, { type: "round" }> | null = null;
  #running = false;
  #announced: SceneStatus = "normal"; // what a fresh scene assumes
  #musicChangedAt: number | undefined;
  // The live count: the block's music votes and the pass's scene votes (controller/block.ts).
  readonly tally = new BlockTally();
  #next: { music: Music; style?: string } | null = null; // what the closed vote chose for the next block
  // The closed vote (#486): the block's three numbered options, or null for the open vote; and the sets offered.
  #options: VoteOption[] | null = null;
  // The closed vote's result (#515), kept for the scene from closeBlock() until startBlock().
  #closed: { result: VoteResult; decidedAt: number } | null = null;
  #offered: string[][] = [];
  // The vote announcements since the last report (#518).
  #announcements: AnnouncementCounts = emptyCounts();
  // #587: a vote counts by when it was written. `closingAt`: the close's time while the close waits for its fresh read
  // of the chat; what was written after it waits in `held` for the next vote. `closedVote`: the closed vote's own
  // tally, options, time and starting state, from closeBlock() until startBlock(), for the votes written before the
  // close that are read after it.
  #closingAt: number | null = null;
  #held: { message: ChatMessage; written: number }[] = [];
  #closedVote: { tally: BlockTally; options: VoteOption[] | null; allowed: string[] | null; at: number; start: State; schedule?: Music } | null = null;
  // The open vote's genres with "Temas ya creados" (#569): only these count; null, any genre of the catalog.
  #allowed: string[] | null = null;

  constructor(deps: RoundDeps) {
    super();
    this.#deps = deps;
    this.#now = deps.now || Date.now;
    this.#health = new BrainHealth(deps.failuresToAutopilot);
  }

  #holdMinutes(): number | undefined {
    const hold = this.#deps.holdMinutes;
    return typeof hold === "function" ? hold() : hold;
  }

  #clearConfidence(): number {
    return this.#deps.clearConfidence?.() ?? CLEAR_CONFIDENCE;
  }

  // Whether a round has decided the music yet (until then the scene plays the autopilot's choice).
  get decided(): boolean {
    return this.#last !== null;
  }

  // Until a vote or a round decides, the music on air is the schedule's (#561): the controller keeps it here, so the
  // vote's "now", its close and the next vote's options start from what really plays. True when it changed.
  followSchedule(music: Music): boolean {
    if (this.#last !== null) return false;
    const fitted = this.#fit(music);
    if (JSON.stringify(fitted) === JSON.stringify(this.music)) return false;
    this.music = { ...fitted };
    return true;
  }

  #fit(music: Music): Music {
    return this.#deps.fitMusic ? { ...this.#deps.fitMusic(music) } : music;
  }

  // The music on air (and the next block's, once its vote closed) fitted again to what plays (#569): after a change of
  // the music's source or of the library. When it changes, the block's line goes to the scene with it and the vote's
  // "ahora" follows. True when the music on air changed.
  refit(): boolean {
    if (this.#next) this.#next = { ...this.#next, music: this.#fit(this.#next.music) };
    const fitted = this.#fit(this.music);
    if (JSON.stringify(fitted) === JSON.stringify(this.music)) return false;
    this.music = fitted;
    if (this.#last) {
      this.#last = { ...this.#last, music: this.music, screen: blockScreen(this.music) };
      this.#deps.broadcast(this.#last);
    }
    this.emit("vote");
    return true;
  }

  // A new track from the composer.
  setTrack(title: string): { number: number; title: string } {
    this.track = { number: this.track.number + 1, title };
    return this.track;
  }

  get mode(): Mode {
    return this.#health.mode;
  }

  #policy(): RoundPolicy {
    return this.#deps.policy ? this.#deps.policy() : OPEN_POLICY;
  }

  // What the scene should show: Claude off on purpose, failing, or deciding.
  get status(): SceneStatus {
    return this.#policy().brainOn ? this.mode : "off";
  }

  // Tells the scene when Claude was switched on or off (by hand, by schedule or by an override).
  refreshStatus(): void {
    const status = this.status;
    if (status === this.#announced) return;
    this.#announced = status;
    this.#deps.broadcast({ type: "status", mode: status });
    this.emit("status", status);
  }

  // The queue keeps the last QUEUE_MAX messages: with Claude off or the hourly cap reached rounds are skipped while
  // the chat keeps writing, so the oldest are pushed out and only counted (the summary's "overflow"). Each text is
  // trimmed and cut to TEXT_MAX first (as the filter does, so spaces cost none of it), so the live vote (understand),
  // the queue and the round never hold a longer one.
  // `published`: the message's `at` is when it was written (YouTube's publishedAt); otherwise it was written now.
  receive(incoming: ChatMessage, published = false): void {
    const message = { ...incoming, text: incoming.text.trim().slice(0, TEXT_MAX) };
    const written = published && Number.isFinite(message.at) ? message.at : this.#now();
    this.#queue.push(message);
    if (this.#queue.length > QUEUE_MAX) {
      this.#queue.shift();
      this.#overflow++;
    }
    this.#liveVote(message, written);
    if (this.#toLine(message)) this.playInteraction();
  }

  // #619: a message the filter keeps and the classifier reads clearly as a state of hers or a visit goes to her line
  // at once, with no call to Claude. A visit joins only while fewer than LINE_VISITS_MAX wait unstarted; the
  // rest wait for the pass's planner (a group, or a greeting to everyone). True when the line took it.
  #toLine(message: ChatMessage): boolean {
    if (isGreeting(message.text) && !asksSomething(message.text)) return false;
    const policy = this.#policy();
    const { accepted } = filterMessages([message], new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]), policy.blockedWords, new Set(policy.blockedChannels));
    if (!accepted.length) return false;
    const m = accepted[0];
    const { ask, u } = readAsk(m);
    if (u.confidence < CLEAR_CONFIDENCE || u.intents.includes("question")) return false;
    const now = this.#now();
    let request: LineRequest | null = null;
    if (u.visit && this.#visited.has(voterKey(m))) {
      // Their visit already started since the last pass: this one is the same visit (served, no new place).
      this.#served.add(m.id);
      return false;
    }
    if (u.visit) {
      if (this.#line.visitsWaiting(now) >= LINE_VISITS_MAX && !this.#line.has(voterKey(m))) return false;
      const kind = requestersOf([m])[0]?.kind ?? u.visit.kind;
      const [kept] = validateInteractions(visitsOf([ask]).map((v) => ({ ...v, kind })), [m.author]).kept;
      if (!kept) return false;
      const visit: SceneVisit = kind === "play_friend" ? { kind, name: kept.name } : { kind, name: kept.name, ...(kept.look && { look: kept.look }) };
      this.#askedBy.set(visit, { ...kept, kind });
      request = { kind: "visit", visit };
    } else if (u.scene?.estelita && LINE_STATES.includes(u.scene.estelita)) request = { kind: "state", state: u.scene.estelita };
    if (!request) return false;
    const offered = this.#line.offer(voterKey(m), request, now);
    if (offered === "full") return false;
    this.#served.add(m.id);
    // A new visit in her line counts as queued in the daily summary, as the planner's do.
    this.emit("visits", { queued: request.kind === "visit" && offered === "added" ? 1 : 0, line: this.visits() });
    return true;
  }

  // The closed vote (#486): the options of the vote that opens now (null: the open vote). The controller chooses
  // them (controller/vote-options.ts) from the sets offered before (`offered`).
  // `allowed` (#569): with no options, the genres the open vote counts (the library's playable ones); null, any.
  openVote(options: VoteOption[] | null, allowed: readonly string[] | null = null): void {
    this.#options = options && options.length ? options.map((o) => ({ ...o })) : null;
    this.#allowed = !this.#options && allowed && allowed.length ? [...allowed] : null;
    if (this.#options) this.#offered = [...this.#offered, this.#options.map((o) => o.value)].slice(-OFFERED_KEPT);
    this.emit("vote");
    // What was written after the close while the close waited for its read: the new vote's (#587).
    const held = this.#held;
    this.#held = [];
    for (const h of held) this.#liveVote(h.message, h.written);
  }

  get options(): VoteOption[] | null {
    return this.#options;
  }

  get offered(): string[][] {
    return this.#offered;
  }

  // In the closed vote a genre counts only for an option, and an option's number alone votes for it; the vibe and the
  // speed count as ever.
  // In the open vote with allowed genres (#569) a genre outside them counts for nothing either. A library-only genre
  // (#575) counts only when the vote lists it (an option, or an allowed genre): never in an open vote that lists none.
  #restrict(values: Ask["values"], text?: string, options = this.#options, allowed = this.#allowed): Ask["values"] {
    if (!options) {
      const genre = values["music.genre"];
      const g = genre === undefined ? undefined : splitGenre(genre).genre;
      if (g === undefined || (allowed ? allowed.includes(g) : genres.composable(g))) return values;
      const { "music.genre": _, ...rest } = values;
      return rest;
    }
    // A number beyond the options ("3" in a vote of two) is no option's number: it votes for no genre.
    const n = text === undefined ? null : optionNumber(text, options);
    const option = n && options.find((o) => o.n === n);
    if (option) return { "music.genre": option.value };
    const genre = values["music.genre"];
    if (genre === undefined || inOptions(genre, options)) return values;
    const { "music.genre": _, ...rest } = values;
    return rest;
  }

  // The live count (controller/block.ts): a valid message that asks for something votes at once, one vote per
  // author per parameter. Emitted as "vote" when the count changes, for the scene's bars.
  // `written`: when the viewer wrote it (#587). While the close waits for its read, one written after it waits for the
  // next vote; after the close, one written before it counts in the closed vote, until the next block starts.
  #liveVote(message: ChatMessage, written: number): void {
    if (this.#closingAt !== null && written > this.#closingAt) {
      this.#held.push({ message, written });
      return;
    }
    const closed = this.#closedVote && written <= this.#closedVote.at ? this.#closedVote : null;
    const options = closed ? closed.options : this.#options;
    const number = options && optionNumber(message.text, options);
    if (!number && isGreeting(message.text) && !asksSomething(message.text)) return;
    const policy = this.#policy();
    const { accepted } = filterMessages([message], new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]), policy.blockedWords, new Set(policy.blockedChannels));
    if (!accepted.length) return;
    const { ask } = readAsk(accepted[0]);
    if (!closed) {
      if (this.tally.add({ ...ask, values: this.#restrict(ask.values, accepted[0].text) })) this.emit("vote");
      return;
    }
    // Written before the close: its music votes go to the closed vote (with its options), the waves' and Estelita's
    // to the pass as ever.
    const values = this.#restrict(ask.values, accepted[0].text, closed.options, closed.allowed);
    const music = Object.fromEntries(Object.entries(values).filter(([f]) => MUSIC_FIELDS.includes(f as never)));
    const scene = Object.fromEntries(Object.entries(values).filter(([f]) => !MUSIC_FIELDS.includes(f as never)));
    if (Object.keys(scene).length && this.tally.add({ ...ask, values: scene })) this.emit("vote");
    if (Object.keys(music).length && closed.tally.add({ ...ask, values: music })) this.#revote();
  }

  // The count per parameter next to what is on air, for the scene (counts and labels only).
  vote(block: { endsAt: number; closesAt: number }): VoteMessage {
    return voteMessage(this.tally, { music: this.music, scene: this.scene }, block, this.#options, this.#closed);
  }

  // What a scene that just connected needs to show the current state.
  snapshot(): SceneMessage[] {
    const out: SceneMessage[] = [
      { type: "status", mode: this.status },
      { type: "track", title: this.track.title, number: this.track.number },
    ];
    if (this.#last && this.status === "normal") out.push(this.#last);
    else if (this.#lineSent) out.push({ type: "estelita", state: this.scene.estelita }); // the line works with Claude off too
    if (this.#greetings.length) out.push({ type: "greetings", items: this.#greetings });
    return out;
  }

  async runRound(): Promise<RoundReport> {
    // Rounds never overlap: one that is still waiting for the brain keeps the next one out (its messages wait).
    if (this.#running) return this.#report({ accepted: [], dropped: [], greetings: [], skipped: "running" });
    this.#running = true;
    try {
      return await this.#run();
    } finally {
      this.#running = false;
    }
  }

  async #run(): Promise<RoundReport> {
    const now = this.#now();
    const policy = this.#policy();
    const { base, accepted, requests, greeted, served, line } = this.#intake(now, policy);
    if (!accepted.length) return this.#report({ ...base, skipped: "no-requests" });
    // Claude off (by hand or by schedule): no call at all; the scene keeps going on its own.
    if (!policy.brainOn) return this.#report({ ...base, skipped: "brain-off" });
    if (this.#overCap(now)) return this.#report({ ...base, skipped: "hourly-cap" });

    // The schedule at the radio's hour (the dev center's clock when it simulates one), as the scene hears it.
    if (this.mode === "autopilot") {
      const auto = autopilotState(clock.now(now).getTime(), this.#deps.playable?.(), undefined, undefined, this.#deps.autopilotTable?.());
      this.scene = { ...auto.scene, estelita: this.scene.estelita }; // her state is her line's (#619)
      this.music = auto.music;
    }
    const round = ++this.#round;
    const weatherNow = this.#deps.weather ? this.#deps.weather() : null;

    // The decision, by counting (controller/decide.ts).
    const started = performance.now();
    const asks = accepted.map((m) => readAsk(m).ask);
    const summary = summarize(accepted, this.#deps.hints !== false);
    const items = summary.messages.map((m, id) => ({ id, ...m }));
    const toBrain = unclear(items, this.#clearConfidence());
    const asksQuestion = items.some((m) => m.reading?.includes("question"));
    // The state the round started from: the brain's resolutions are counted against it too.
    const start: State = { round, scene: this.scene, music: this.music, screen: this.#last?.screen ?? "", now, holdMinutes: this.#holdMinutes(), weather: weatherNow, ...(this.#musicChangedAt !== undefined && { lastMusicChangeAt: this.#musicChangedAt }) };
    const context: ValidationContext = { round, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) };
    const counted = tally(asks);
    let outcome = decide(counted, start);
    // What Estelita's line already served (#619) is not planned again.
    const picks = visitsOf(asks.filter((_, i) => !served.has(accepted[i].id)));
    const decideMs = Math.round((performance.now() - started) * 10) / 10;

    // How many different people asked to visit her decides what happens on the beach.
    const requesters = requestersOf(accepted.filter((m) => !served.has(m.id)));
    // Bringing a dog friend is its own thing: it never makes a group or a crowd.
    const visitors = new Set([...requesters, ...picks].filter((r) => r.kind !== "play_friend").map(voterKey)).size;
    const tier = tierFor(visitors);
    const lineVisits = line.visits; // the visits Estelita's line started since the last pass (#619)
    outcome = this.#withLine(outcome, line.done, now);
    const input = {
      round,
      // The radio's hour (the dev center's clock when it simulates one) and the period the scene shows for it.
      argentina_time: clock.hhmm(clock.now(now)),
      current_state: {
        scene: this.scene,
        music: this.music,
        current_track: this.track.title,
        // The sky, the hour and the rain are real (Mar de Ajó, now): the chat cannot change them.
        real_time: true,
        period: weatherModel.periodAt(clock.argentinaHour(clock.now(now)), weatherNow),
        ...(weatherNow && { weather: { description: weatherNow.description, temperature: weatherNow.temperature } }),
      },
      audience: { ...summary.audience, messages: accepted.length + requests.dropped.length },
      decided: describe(outcome, { tier, requesters: visitors, names: picks.map((p) => p.name), ...this.visits() }),
      messages: toBrain.map(({ id, text, authors, sample_authors, reading }) => ({ id, text, authors, sample_authors, ...(reading && { reading }) })),
      // Which viewer messages the brain may pick for the screen; none means it should not pick any.
      on_screen: [policy.onScreen.kind && "kind", policy.onScreen.dedications && "dedication"].filter(Boolean),
    };

    // Clear requests go on air now; what the classifier couldn't read waits for the brain (or its timeout).
    const waits = toBrain.some((m) => (m.confidence ?? 0) < this.#clearConfidence());
    if (!waits) this.#apply(outcome.decision, outcome.style);
    const result = await this.#ask(input);
    const spent = { round, input, brainMs: result.durationMs, decideMs, ...(result.usage && { usage: result.usage }), ...(result.ok && result.normalized && { normalized: result.normalized }) };
    const errors: string[] = [];
    let texts: Pick<Decision, "screen" | "chat_reply" | "track_title" | "on_screen"> | null = null;
    let resolved: Interaction[] = [];
    let uncovered: Uncovered[] = [];
    let brainResolved: BrainAnswer["resolved"] = [];
    let rejected = false;
    if (result.ok) {
      const brain = result.decision as BrainAnswer;
      if (brain.resolved) brain.resolved = greetingsVoteNothing(brain.resolved);
      if (brain.resolved?.length) outcome = decide(tally(oneVotePerViewer(withResolvedAsks(asks, accepted, items, brain.resolved))), start);
      resolved = visitsResolved(items, brain.resolved || []);
      uncovered = uncoveredOf(items, brain.resolved || []);
      brainResolved = brain.resolved || [];
      texts = { screen: brain.screen, chat_reply: brain.chat_reply, ...(brain.track_title && { track_title: brain.track_title }), ...(brain.on_screen && { on_screen: brain.on_screen }) };
    } else errors.push(result.error);

    // The brain's texts go through the same checks as ever; a bad one is replaced by the template reply.
    // The visits' names go through their checks first: the template reply names them too.
    const visits = validateInteractions([...picks, ...withChannels(resolved, accepted).filter((r) => !picks.some((p) => voterKey(p) === voterKey(r)))], accepted.map((m) => m.author));
    this.#recordOffensive(round, now, visits.offensive);
    const visitNames = visits.kept.map((p) => p.name);
    if (outcome.style) context.style = outcome.style;
    const template = { screen: this.#last?.screen ?? "", chat_reply: templateReply(outcome, { tier, names: visitNames }, summary.audience.authors, asksQuestion, null, 0, policy.replies) };
    let check = validateDecision({ ...outcome.decision, ...(texts || template) }, context);
    if (texts) this.#recordOffensive(round, now, check.offensive);
    if (!check.ok && texts) {
      errors.push(...check.errors);
      rejected = true;
      check = validateDecision({ ...outcome.decision, ...template }, context);
    }
    if (!check.ok) return this.#fail({ ...base, ...spent, rejected: true }, [...errors, ...check.errors], false);
    const decision = check.decision;
    // Estelita's state is her line's (#619): what it started while the brain thought stays.
    decision.scene = { ...decision.scene, estelita: this.scene.estelita };
    // Validation starts a new genre at its typical bpm: one asked as an artist's style keeps that style's tempo.
    decision.music.bpm = inStyle(decision.music.bpm, outcome.style, decision.music.genre);
    // A reply that named an artist or was offensive goes out as the template instead.
    const withheldReply = Boolean(check.withheld?.includes("chat_reply"));
    if (withheldReply) decision.chat_reply = template.chat_reply;
    // A reply that would read as spam in YouTube's chat (promotion, a call to subscribe, a viewer's message quoted
    // verbatim) is dropped the same way: the template goes out, the rest of the round stands (a normalization).
    const replyDropped = texts && !withheldReply && decision.chat_reply ? replyProblem(decision.chat_reply, accepted.map((m) => m.text)) : null;
    if (replyDropped) decision.chat_reply = template.chat_reply;
    // Questions always get an answer (AGENTS.md), even when the brain left the reply empty or is down.
    if (!decision.chat_reply && asksQuestion) decision.chat_reply = template.chat_reply;
    // Waiting, or the brain read something that changes what already went on air ("bossita para la tarde").
    const changed = JSON.stringify([decision.scene, decision.music]) !== JSON.stringify([this.scene, this.music]);
    if (waits || changed) this.#apply(decision, outcome.style);
    if (!(waits || changed) && decision.screen !== this.#last?.screen && this.#last) {
      this.#last = { ...this.#last, screen: decision.screen };
      this.#deps.broadcast(this.#last);
    }
    if (decision.track_title && !this.#deps.onMusic && decision.track_title !== this.track.title && (outcome.changes.some((c) => c.field === "music.genre" || c.field === "music.vibe"))) {
      this.track = { number: this.track.number + 1, title: decision.track_title };
      this.#deps.broadcast({ type: "track", ...this.track });
    }
    // What the brain read as a greeting goes to the greetings queue (#514), and not a second time as its pick.
    const brainGreet = this.#brainGreetings(items, accepted, brainResolved, policy, greeted);
    const onScreen = validateOnScreen(decision.on_screen, accepted, { kind: policy.onScreen.kind, dedication: policy.onScreen.dedications });
    onScreen.kept = onScreen.kept.filter((k) => !brainGreet.greetings.some((g) => g.author === k.author && g.text === k.text));
    if (onScreen.kept.length) this.#showOnScreen(onScreen.kept);
    const forPlanner = this.#brainToLine(brainResolved || [], items, accepted, served, visits.kept, picks);
    const planned = this.#visits.plan(requesters, tier, forPlanner);
    if (planned.length || this.#visits.refused) this.emit("visits", { queued: planned.length, dropped: this.#visits.refused, line: this.visits() });
    this.playInteraction();
    if (decision.chat_reply) await this.#replyInChat(decision.chat_reply);
    if (result.ok && !rejected) this.#health.success();
    else this.#health.failure(!result.ok && result.usageLimit);
    this.refreshStatus();

    return this.#report({
      ...base,
      ...spent,
      ...(brainGreet.greetings.length && { greetings: [...base.greetings, ...brainGreet.greetings], greetingsShown: (base.greetingsShown ?? 0) + brainGreet.shown }),
      decision,
      decided: { changes: outcome.changes, ties: outcome.ties, held: outcome.held, waited: waits },
      ...(check.withheld && { withheld: check.withheld }),
      ...(errors.length && { errors }),
      ...(rejected && { rejected }),
      ...(!result.ok && result.usageLimit && { usageLimit: true }),
      ...(!texts || rejected || withheldReply || replyDropped ? { fallback: true } : {}),
      ...(replyDropped && { replyDropped, normalized: [...(spent.normalized || []), `chat_reply dropped (${replyDropped})`] }),
      ...(uncovered.length && { uncovered }),
      readings: readingsOf(accepted, items, brainResolved),
      shown: onScreen.kept,
      interactions: [...lineVisits, ...visits.kept].map(withoutChannel),
      visits: { tier, requesters: visitors, planned },
    });
  }

  // What came in since the last round or pass: greetings to the screen, the filter, strikes and security events.
  #intake(now: number, policy: RoundPolicy) {
    const batch = this.#queue.splice(0);
    // What Estelita's line already took (#619): the pass does not serve it again. Every queued message is taken now.
    const served = this.#served;
    this.#served = new Set();
    // What Estelita's line started since the last pass, taken by every pass, skipped ones too (#619).
    const line = { done: this.#did.map(lineItem), visits: this.#didVisits };
    this.#did = [];
    this.#didVisits = [];
    this.#visited.clear();
    const overflow = this.#overflow;
    this.#overflow = 0;
    const blocked = new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]);
    const channels = new Set(policy.blockedChannels);

    // Greetings never vote: they go straight to the scene's on-screen queue, when the control center allows it.
    // One that also asks for something ("saludos desde Córdoba! pongan cumbia") is a request too.
    const greeting = batch.filter((m) => isGreeting(m.text));
    const greet = this.#checkGreetings(greeting, policy, this.#early.greeted);
    // One vote per viewer: only a second vote is a repeat; their other messages are kept and handled by their kind.
    const requests = filterMessages(batch.filter((m) => !greeting.includes(m) || asksSomething(m.text)), blocked, policy.blockedWords, channels, (t) => this.#isVote(t));
    const accepted = requests.accepted;
    // A greeting that also asks and was a repeat on screen still counts as a request: it is not a drop.
    const asked = new Set(accepted.map(voterKey));
    const greetDropped = greet.dropped.filter((d) => !(d.reason === "repeat" && asksSomething(d.message.text) && asked.has(voterKey(d.message))));
    const dropped = [...greetDropped, ...requests.dropped.filter((d) => !greeting.includes(d.message))];
    const struck = this.#punish(dropped, now);
    const greetingsShown = policy.onScreen.greetings ? greet.accepted.length : 0;
    if (greetingsShown) this.#showOnScreen(greet.accepted);
    // The greetings already taken since the last pass (takeGreetings) are reported with this one.
    const early = this.#early;
    this.#early = emptyEarly();
    const allStruck = [...early.struck, ...struck];
    const base = {
      accepted,
      dropped: [...early.dropped, ...dropped],
      greetings: [...early.greetings, ...greet.accepted],
      greetingsShown: early.shown + greetingsShown,
      ...(allStruck.length && { struck: allStruck }),
      ...(overflow && { overflow }),
    };
    return { base, accepted, requests, greeted: early.greeted, served, line };
  }

  // A vote: what the classifier reads as music or scene, or an option's number in a closed vote. A visit request is
  // not a vote: it is kept with the viewer's other messages, and the visits count one per viewer on their own.
  #isVote(text: string): boolean {
    return votesSomething(text) || Boolean(this.#options && optionNumber(text, this.#options));
  }

  // The greetings' checks: the filter, then on screen the screen line's (one with a link, an artist or a promotion
  // stays off), and one from an author named like the radio ("Dilo Radio (IA)", the old "DiloFM (IA)" and "DiluxOne FM (IA)",
  // "Moderador") never goes on screen: it would read as the radio speaking.
  // A viewer already in `greeted` (taken since the last pass) is a `repeat`; the ones accepted join it.
  #checkGreetings(greeting: ChatMessage[], policy: RoundPolicy, greeted: Set<string>): { accepted: ChatMessage[]; dropped: Dropped[] } {
    const blocked = new Set([...(this.#deps.blocked || []), ...policy.blockedAuthors]);
    const greet = filterMessages(greeting, blocked, policy.blockedWords, new Set(policy.blockedChannels));
    const offScreen: Dropped[] = [];
    const accepted = greet.accepted.filter((message) => {
      if (greeted.has(voterKey(message))) {
        offScreen.push({ message, reason: "repeat" });
        return false;
      }
      const named = impersonatesBot(message.author);
      const problem = named ? null : screenTextProblem(message.text);
      if (named || problem) offScreen.push({ message, reason: named || problem!.startsWith("names ") ? "screen" : "link" });
      return !named && !problem;
    });
    for (const message of accepted) greeted.add(voterKey(message));
    return { accepted, dropped: [...greet.dropped, ...offScreen] };
  }

  // Strikes and security events for what was dropped; the authors blocked by it.
  #punish(dropped: Dropped[], now: number): string[] {
    const struck = this.#strike(dropped, now);
    for (const d of dropped) {
      if (!SECURITY_REASONS.has(d.reason)) continue;
      this.#deps.recordSecurityEvent?.({ at: now, reason: d.reason, author: d.message.author, excerpt: d.message.text.slice(0, SECURITY_EXCERPT_MAX) });
    }
    return struck;
  }

  // #443: the greetings read since the last look go to the scene now, not at the next pass, through the same checks,
  // strikes and security events as a pass. Only a greeting that asks for nothing: one that also asks waits for the
  // pass, which counts it. What it took is reported with the next pass. Returns how many went on screen.
  takeGreetings(): number {
    const pure = this.#queue.filter((m) => isGreeting(m.text) && !asksSomething(m.text));
    if (!pure.length) return 0;
    const taken = new Set(pure);
    this.#queue = this.#queue.filter((m) => !taken.has(m));
    const policy = this.#policy();
    const greet = this.#checkGreetings(pure, policy, this.#early.greeted);
    const struck = this.#punish(greet.dropped, this.#now());
    const shown = policy.onScreen.greetings ? greet.accepted.length : 0;
    if (shown) this.#showOnScreen(greet.accepted);
    this.#early.greetings.push(...greet.accepted);
    this.#early.dropped.push(...greet.dropped);
    this.#early.shown += shown;
    this.#early.struck.push(...struck);
    return shown;
  }

  // Claude wrote an insult, a threat, harm or sexual content (a jailbreak got through): one `manipulation` event per
  // answer, with the first offending text as the excerpt and every field it was in. No author: Claude wrote it.
  #recordOffensive(round: number, now: number, offensive: Offensive[] | undefined) {
    if (!offensive?.length) return;
    logSecurityEvent({
      type: "manipulation",
      at: now,
      excerpt: offensive[0].text.slice(0, SECURITY_EXCERPT_MAX),
      details: { round, fields: offensive.map((o) => o.field), kinds: [...new Set(offensive.map((o) => o.kind))] },
    });
  }

  // At most ROUNDS_PER_HOUR (or deps.maxPerHour) Claude rounds in any sliding hour; one under it counts as taken.
  #overCap(now: number): boolean {
    this.#roundsAt = this.#roundsAt.filter((t) => now - t < 3600_000);
    if (this.#roundsAt.length >= (this.#deps.maxPerHour ?? ROUNDS_PER_HOUR)) return true;
    this.#roundsAt.push(now);
    return false;
  }

  // A pass (every few minutes, controller/block.ts): the brain resolves only what the classifier could not read
  // since the last one, the waves' and Estelita's votes apply, the screen gets its summary and the bot replies once.
  // The music is not touched: it changes only when a block ends.
  async runPass(): Promise<RoundReport> {
    if (this.#running) return this.#report({ kind: "pass", accepted: [], dropped: [], greetings: [], skipped: "running" });
    this.#running = true;
    // The votes up to now are this pass's; those that arrive while it waits for the brain are the next one's.
    const mark = this.tally.mark();
    try {
      return await this.#pass(mark);
    } finally {
      this.#running = false;
      // The waves' and Estelita's bars start over each pass.
      this.tally.reset("scene", mark);
      this.emit("vote");
    }
  }

  async #pass(mark: number): Promise<RoundReport> {
    const now = this.#now();
    const policy = this.#policy();
    const intake = this.#intake(now, policy);
    const { accepted, requests, greeted, served, line } = intake;
    const base = { kind: "pass" as const, ...intake.base };
    if (!accepted.length) return this.#report({ ...base, skipped: "no-requests" });
    // Claude off (by hand or by schedule): no call at all, and the scene runs on its own (AGENTS.md).
    if (!policy.brainOn) return this.#report({ ...base, skipped: "brain-off" });

    if (this.mode === "autopilot") this.scene = { ...autopilotState(clock.now(now).getTime(), this.#deps.playable?.(), undefined, undefined, this.#deps.autopilotTable?.()).scene, estelita: this.scene.estelita }; // her state is her line's (#619)
    const pass = ++this.#round;
    const weatherNow = this.#deps.weather ? this.#deps.weather() : null;
    const started = performance.now();
    const asks = accepted.map((m) => readAsk(m).ask);
    const summary = summarize(accepted, this.#deps.hints !== false);
    const items = summary.messages.map((m, id) => ({ id, ...m }));
    // An option's number alone is read in code (#486): it never goes to the brain, nor does a number beyond the options.
    const toBrain = unclear(items, this.#clearConfidence()).filter((m) => !(this.#options && optionNumber(m.text)));
    const asksQuestion = items.some((m) => m.reading?.includes("question"));
    const start: State = { round: pass, scene: this.scene, music: this.music, screen: this.#last?.screen ?? "", now, holdMinutes: this.#holdMinutes(), weather: weatherNow };
    // The closed vote (#486): the options, and how many viewers asked for a genre outside them (counts only).
    const options = this.#options;
    // What the reply lists (#569): the options, or the open vote's allowed genres (numbered 0: named alone).
    const listed: VoteOption[] | null = options ?? (this.#allowed && this.#allowed.map((value) => ({ n: 0 as never, value, label: optionLabel(value) })));
    // The options voted for this pass by name or by number (#562): the reply tells them their vote counts.
    const voted = listed ? listed.filter((o) => accepted.some((m, i) => {
      const value = options && optionNumber(m.text, options) === o.n ? o.value : asks[i].values["music.genre"];
      return Boolean(value && inOptions(value, [o]));
    })).map((o) => o.label.toLowerCase()) : [];
    // With nothing listed, a library-only genre (#575) is the one asked outside what the vote counts.
    const asksOutside = (genre: string | undefined) => Boolean(genre) && (listed ? !inOptions(genre!, listed) : !genres.composable(splitGenre(genre!).genre));
    const outside = new Set(asks.filter((a) => asksOutside(a.values["music.genre"])).map(voterKey)).size;
    // The pass's count: the waves' and Estelita's votes since the last pass, and who asked for another hour (it is
    // always the real one: only the reply says so).
    const realTime = tally(asks)["scene.time_of_day"];
    const counted = () => ({ ...this.tally.counts("scene"), ...(realTime && { "scene.time_of_day": realTime }) });
    let outcome = decide(counted(), start, "scene");
    // What Estelita's line already served (#619) is not planned again.
    const picks = visitsOf(asks.filter((_, i) => !served.has(accepted[i].id)));
    const decideMs = Math.round((performance.now() - started) * 10) / 10;
    const requesters = requestersOf(accepted.filter((m) => !served.has(m.id)));
    const visitors = new Set([...requesters, ...picks].filter((r) => r.kind !== "play_friend").map(voterKey)).size;
    const tier = tierFor(visitors);
    const lineVisits = line.visits; // the visits Estelita's line started since the last pass (#619)
    outcome = this.#withLine(outcome, line.done, now);
    const input = {
      pass,
      argentina_time: clock.hhmm(clock.now(now)),
      current_state: {
        scene: this.scene,
        music: this.music,
        current_track: this.track.title,
        real_time: true,
        period: weatherModel.periodAt(clock.argentinaHour(clock.now(now)), weatherNow),
        ...(weatherNow && { weather: { description: weatherNow.description, temperature: weatherNow.temperature } }),
      },
      audience: { ...summary.audience, messages: accepted.length + requests.dropped.length },
      decided: { ...describe(outcome, { tier, requesters: visitors, names: picks.map((p) => p.name), ...this.visits() }), block: blockVote(this.tally) },
      // Only what the classifier could not read since the last pass (and the questions), deduplicated, at most 50.
      messages: toBrain.map(({ id, text, authors, sample_authors, reading }) => ({ id, text, authors, sample_authors, ...(reading && { reading }) })),
      on_screen: [policy.onScreen.kind && "kind", policy.onScreen.dedications && "dedication"].filter(Boolean),
      // The block's vote (#486): closed with its numbered options, or open; labels and counts only.
      vote: { mode: options ? "closed" : "open", options: options && options.map(({ n, value, label }) => ({ n, value, label })), outside_options: outside },
    };

    // Nothing unread and no question: no call; the code writes the summary and the reply. Past the hourly cap the
    // same: the pass runs on the count and the template reply, whatever the chat's size or the pass interval.
    const capped = toBrain.length > 0 && this.#overCap(now);
    const result: BrainResult | null = toBrain.length && !capped ? await this.#ask(input) : null;
    const spent = { round: pass, input, decideMs, ...(result && { brainMs: result.durationMs }), ...(result?.usage && { usage: result.usage }), ...(result?.ok && result.normalized && { normalized: result.normalized }) };
    const errors: string[] = [];
    let texts: Pick<Decision, "screen" | "chat_reply" | "on_screen"> | null = null;
    let resolved: Interaction[] = [];
    let uncovered: Uncovered[] = [];
    let brainResolved: BrainAnswer["resolved"] = [];
    let rejected = false;
    if (result?.ok) {
      const brain = result.decision as BrainAnswer;
      brainResolved = greetingsVoteNothing(brain.resolved || []);
      // What the brain read joins the live count: one vote per author of each item, as if the classifier had read it.
      if (brainResolved.length && this.#addResolved(items, accepted, brainResolved, mark)) {
        outcome = decide(counted(), start, "scene");
        this.emit("vote");
      }
      resolved = visitsResolved(items, brainResolved);
      uncovered = uncoveredOf(items, brainResolved);
      texts = { screen: brain.screen, chat_reply: brain.chat_reply, ...(brain.on_screen && { on_screen: brain.on_screen }) };
    } else if (result) errors.push(result.error);

    // The visits' names go through their checks first: the template reply names them too.
    const visits = validateInteractions([...picks, ...withChannels(resolved, accepted).filter((r) => !picks.some((p) => voterKey(p) === voterKey(r)))], accepted.map((m) => m.author));
    this.#recordOffensive(pass, now, visits.offensive);
    const visitNames = visits.kept.map((p) => p.name);
    const context: ValidationContext = { round: pass, scene: this.scene, music: this.music, authors: accepted.map((m) => m.author) };
    const template = { screen: passScreen(this.tally, outcome) || (this.#last?.screen ?? ""), chat_reply: passReply(outcome, { tier, names: visitNames }, summary.audience.authors, asksQuestion, this.tally, { options: listed, outside, turn: this.#optionsTurn, voted }, policy.replies) };
    // A pass never touches the music: it keeps the one on air now, which a block that started meanwhile may have changed.
    const passDecision = { ...outcome.decision, music: this.music };
    let check = validateDecision({ ...passDecision, ...(texts || template) }, context);
    if (texts) this.#recordOffensive(pass, now, check.offensive);
    if (!check.ok && texts) {
      errors.push(...check.errors);
      rejected = true;
      check = validateDecision({ ...passDecision, ...template }, context);
    }
    if (!check.ok) return this.#fail({ ...base, ...spent, rejected: true }, [...errors, ...check.errors], false);
    const decision = check.decision;
    // Estelita's state is her line's (#619): what it started while the brain thought stays.
    decision.scene = { ...decision.scene, estelita: this.scene.estelita };
    const withheldReply = Boolean(check.withheld?.includes("chat_reply"));
    if (withheldReply) decision.chat_reply = template.chat_reply;
    const replyDropped = texts && !withheldReply && decision.chat_reply ? replyProblem(decision.chat_reply, accepted.map((m) => m.text)) : null;
    if (replyDropped) decision.chat_reply = template.chat_reply;
    if (!decision.chat_reply && (asksQuestion || outside)) decision.chat_reply = template.chat_reply;
    // The closed vote (#486): after a request outside the options or a question, the reply lists them; Claude's that
    // leaves them out gets the line added (or the template, when it would not fit).
    if (listed && (outside || asksQuestion) && decision.chat_reply && !listsOptions(decision.chat_reply, listed)) {
      const withOptions = `${decision.chat_reply} ${optionsLine(listed, policy.replies, this.#optionsTurn)}`;
      decision.chat_reply = withOptions.length <= CHAT_REPLY_MAX ? withOptions : template.chat_reply;
    }
    // A reply that said this turn's options line moves the turn on, so the next one says another variant.
    if (listed && decision.chat_reply?.includes(optionsLine(listed, policy.replies, this.#optionsTurn))) this.#optionsTurn++;
    this.#apply(decision);
    // What the brain read as a greeting goes to the greetings queue (#514), and not a second time as its pick.
    const brainGreet = this.#brainGreetings(items, accepted, brainResolved, policy, greeted);
    const onScreen = validateOnScreen(decision.on_screen, accepted, { kind: policy.onScreen.kind, dedication: policy.onScreen.dedications });
    onScreen.kept = onScreen.kept.filter((k) => !brainGreet.greetings.some((g) => g.author === k.author && g.text === k.text));
    if (onScreen.kept.length) this.#showOnScreen(onScreen.kept);
    const forPlanner = this.#brainToLine(brainResolved || [], items, accepted, served, visits.kept, picks);
    const planned = this.#visits.plan(requesters, tier, forPlanner);
    if (planned.length || this.#visits.refused) this.emit("visits", { queued: planned.length, dropped: this.#visits.refused, line: this.visits() });
    this.playInteraction();
    if (decision.chat_reply) await this.#replyInChat(decision.chat_reply);
    if (result?.ok && !rejected) this.#health.success();
    else if (result) this.#health.failure(!result.ok && result.usageLimit);
    this.refreshStatus();

    return this.#report({
      ...base,
      ...spent,
      ...(brainGreet.greetings.length && { greetings: [...base.greetings, ...brainGreet.greetings], greetingsShown: (base.greetingsShown ?? 0) + brainGreet.shown }),
      decision,
      decided: { changes: outcome.changes, ties: outcome.ties, held: outcome.held, waited: Boolean(result) },
      ...(check.withheld && { withheld: check.withheld }),
      ...(errors.length && { errors }),
      ...(rejected && { rejected }),
      ...(result && !result.ok && result.usageLimit && { usageLimit: true }),
      ...(result && (!texts || rejected || withheldReply || replyDropped) ? { fallback: true } : {}),
      ...(capped && { capped }),
      ...(replyDropped && { replyDropped, normalized: [...(spent.normalized || []), `chat_reply dropped (${replyDropped})`] }),
      ...(uncovered.length && { uncovered }),
      readings: readingsOf(accepted, items, brainResolved),
      shown: onScreen.kept,
      interactions: [...lineVisits, ...visits.kept].map(withoutChannel),
      visits: { tier, requesters: visitors, planned },
    });
  }

  // The close's time (#587), marked before the controller reads the chat one more time: until closeBlock(), a vote
  // written after it waits for the next vote.
  closing(at = this.#now()): void {
    this.#closingAt = at;
  }

  // The block's vote closes: the next block's music, by count with today's rules (ties, the hold rule, bpm ±8).
  // The music's bars start over: votes from now on are for the block after. The music on air does not change
  // until startBlock(), so the composer can write the next block's first track meanwhile. The closed vote keeps its
  // own tally until then (#587): a vote written before the close and read after it still counts (#revote).
  // `schedule` (#605): the schedule's music for when the next block starts, the bucket on air avoided; with no music
  // vote it is the next block's music, so a radio nobody votes on never repeats one style forever.
  closeBlock(schedule?: Music): { music: Music; previous: Music; style?: string; changes: Change[]; votes: Record<string, Record<string, number>> } {
    const now = this.#now();
    const at = this.#closingAt ?? now;
    this.#closingAt = null;
    const weather = this.#deps.weather ? this.#deps.weather() : null;
    const round = Math.max(1, this.#round); // a block can close before its first pass
    const start: State = { round, scene: this.scene, music: this.music, screen: this.#last?.screen ?? "", now, holdMinutes: this.#holdMinutes(), weather, ...(this.#musicChangedAt !== undefined && { lastMusicChangeAt: this.#musicChangedAt }) };
    this.#closedVote = { tally: this.tally.take("music"), options: this.#options, allowed: this.#allowed, at, start, ...(schedule && { schedule: { ...schedule } }) };
    const { result, ...decided } = this.#decideClosed();
    this.#next = { music: decided.music, ...(decided.style && { style: decided.style }) };
    // The scene keeps the final counts and the winner until the next block (#515).
    this.#closed = { result, decidedAt: now };
    this.emit("vote");
    return decided;
  }

  // The closed vote's decision, from its own tally and the state at the close, with the close's rules. With no vote
  // for the genre or the vibe and a schedule given (#605), the schedule's music, validated like any decision (the
  // music on air when it fails), with no style profile, no changes and no hold: the hold guards a voted change.
  #decideClosed() {
    const { tally, start, options, schedule } = this.#closedVote!;
    const counts = tally.counts("music");
    if (schedule && !counts["music.genre"]?.length && !counts["music.vibe"]?.length) {
      const check = validateDecision({ round: start.round, groups: [], scene: start.scene, music: { ...schedule }, screen: blockScreen(schedule), chat_reply: null }, { round: start.round, scene: start.scene, music: start.music, authors: [] });
      const music = this.#fit(check.ok ? { ...check.decision.music } : { ...start.music }); // what plays (#569)
      const result = voteResult(tally, music, { music: this.music, scene: this.scene }, options);
      return { music, previous: start.music, changes: [] as Change[], votes: musicVotes(tally), result };
    }
    const outcome = decide(counts, start, "music");
    const context: ValidationContext = { round: start.round, scene: start.scene, music: start.music, authors: [], ...(outcome.style && { style: outcome.style }) };
    const check = validateDecision({ ...outcome.decision, screen: blockScreen(outcome.decision.music), chat_reply: null }, context);
    const decided = check.ok ? { ...check.decision.music } : { ...start.music };
    if (check.ok) decided.bpm = inStyle(decided.bpm, outcome.style, decided.genre);
    const music = this.#fit(decided);
    const style = check.ok && music.genre === decided.genre ? outcome.style : undefined; // a profile is its genre's
    const result = voteResult(tally, music, { music: this.music, scene: this.scene }, options);
    return { music, previous: start.music, ...(style && { style }), changes: check.ok ? outcome.changes : [], votes: musicVotes(tally), result };
  }

  // A vote written before the close came in after it (#587): the closed vote is decided again, the result on screen
  // follows, and "revote" tells the controller the next block's music (`changed` when it is another).
  #revote(): void {
    const { result, ...decided } = this.#decideClosed();
    const before = JSON.stringify(this.#next);
    this.#next = { music: decided.music, ...(decided.style && { style: decided.style }) };
    this.#closed = { result, decidedAt: this.#closed?.decidedAt ?? this.#now() };
    this.emit("vote");
    this.emit("revote", { ...decided, changed: JSON.stringify(this.#next) !== before });
  }

  // The block boundary: the music its vote chose goes on air. Null when it stays the same.
  startBlock(): { music: Music; previous: Music; style?: string } | null {
    const next = this.#next;
    this.#next = null;
    const hadResult = this.#closed !== null;
    this.#closed = null; // the new block's vote: the closed one's result is gone (#515)
    this.#closedVote = null; // and a vote read from now on is the new block's, whenever it was written (#587)
    if (!next || JSON.stringify(next.music) === JSON.stringify(this.music)) {
      if (hadResult) this.emit("vote");
      return null;
    }
    const previous = this.music;
    this.music = next.music;
    if (previous.genre !== next.music.genre || previous.style !== next.music.style || previous.vibe !== next.music.vibe) this.#musicChangedAt = this.#now();
    this.#last = { type: "round", round: Math.max(1, this.#round), scene: this.scene, music: this.music, screen: blockScreen(this.music) };
    this.#deps.broadcast(this.#last);
    this.emit("vote");
    return { music: this.music, previous, ...(next.style && { style: next.style }) };
  }

  // The brain's resolutions into the live count, for every author of each resolved item. True when it changed.
  #addResolved(items: (Request & { id: number })[], accepted: ChatMessage[], resolutions: NonNullable<BrainAnswer["resolved"]>, mark: number): boolean {
    let changed = false;
    const seen = new Set<number>();
    for (const r of resolutions) {
      const item = items.find((i) => i.id === r.id);
      if (!item || seen.has(r.id)) continue;
      seen.add(r.id);
      const values = this.#restrict(resolvedValues(r));
      if (!Object.keys(values).length) continue;
      for (const m of accepted.filter((m) => groupKey(m.text) === groupKey(item.text))) changed = this.tally.add({ author: m.author, channel: m.channel, text: m.text, values }, mark) || changed;
    }
    return changed;
  }

  // The brain, with a time limit: past it the round goes on with the template reply.
  async #ask(input: unknown): Promise<BrainResult> {
    const timeout = this.#deps.brainTimeoutMs;
    const limit = (typeof timeout === "function" ? timeout() : timeout) ?? BRAIN_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<BrainResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: `no answer in ${limit} ms`, usageLimit: false, durationMs: limit }), limit);
    });
    try {
      return await Promise.race([this.#deps.brain(input), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  // Sends the next waiting visit to the scene when the beach is free (the controller calls it every few seconds).
  // The same call is Estelita's line's tick (#619): its head starts when she is free.
  playInteraction(): void {
    const now = this.#now();
    const weather = this.#deps.weather ? this.#deps.weather() : null;
    // Only a state pinned in the Laboratorio holds the line's states; the weather never holds anything: in the rain
    // or a storm what takes her out opens an outing (#618, #631).
    const held = (r: LineRequest) => r.kind === "state" && Boolean(this.#deps.pinned?.());
    const head = this.#line.next(now, this.#visits.busy(now), held);
    if (head?.kind === "state") this.#lineState(head.state, raining(weather));
    else if (head && this.#visits.enqueue(head.visit)) {
      this.#did.push(head);
      const asked = this.#askedBy.get(head.visit);
      if (asked) {
        if (!this.#reported.has(asked)) this.#didVisits.push(asked);
        this.#visited.add(voterKey(asked));
      }
    }
    const next = this.#visits.next(now);
    if (!next) return;
    this.#deps.broadcast({ type: "interaction", ...next });
    this.emit("visits", { done: 1, line: this.visits() });
  }

  // Dev center: a visit by hand, into the same line as the chat's.
  addVisit(kind: InteractionKind, name: string): Interaction | null {
    const clean = sanitizeName(name);
    if (!INTERACTION_KINDS.includes(kind) || !clean) return null;
    const visit = { kind, name: clean, author: "@dev-center" };
    // Who walks in follows the name, as for the chat's visits.
    const queued = this.#visits.enqueue(kind === "play_friend" ? { kind, name: clean } : { kind, name: clean, look: fromName(clean) });
    this.emit("visits", { queued: queued ? 1 : 0, dropped: queued ? 0 : 1, line: this.visits() });
    this.playInteraction();
    return queued ? visit : null;
  }

  // What waits in Estelita's line (#619), in order: catalog values and checked visitor names only.
  waiting(): LineRequest[] {
    return this.#line.waiting(this.#now());
  }

  // The visit line, for the control page and the brain: who is on the beach now, who waits (names only; the visits
  // waiting in Estelita's line, #619, after the planner's) and how many more can still join.
  visits(): VisitLine {
    const now = this.#now();
    const snap = this.#visits.snapshot(now);
    const inLine = this.#line.waiting(now).flatMap((r) => (r.kind === "visit" ? [lineEntry(r.visit)] : []));
    return { ...snap, waiting: [...snap.waiting, ...inLine].slice(0, WAITING_SHOWN) };
  }

  // One strike per message that wants to hurt Estelita, insults or threatens people, or is sexual; reaching the
  // policy's strikesToBlock (3 by default) in an Argentina day blocks the viewer (their channel, so a new name does
  // not start over), once a day: lowered mid-day, the next strike blocks one already past it.
  // Returns the authors blocked now.
  #strike(dropped: Dropped[], now: number): string[] {
    const day = new Date(now - 3 * 3600_000).toISOString().slice(0, 10);
    const limit = this.#policy().strikesToBlock ?? STRIKES_TO_BLOCK;
    const blocked: string[] = [];
    for (const d of dropped) {
      if (!STRIKE_REASONS.has(d.reason)) continue;
      const key = voterKey(d.message);
      const s = this.#strikes.get(key);
      const today = s && s.day === day ? s : null;
      const count = today ? today.count + 1 : 1;
      const block = count >= limit && !today?.blocked;
      this.#strikes.set(key, { day, count, blocked: Boolean(today?.blocked) || block });
      if (block) {
        blocked.push(d.message.author);
        this.#deps.block?.(d.message.author, d.message.channel || undefined);
      }
    }
    return blocked;
  }

  // The bot's reply goes to the chat; when it really went out (the limiter let it through and the post was made), the
  // scene says so in a fixed line (#443). The message has no fields: the reply's text never goes to the scene.
  // A vote announcement (#518, controller/announcements.ts) through the same path as the replies: the screen line's
  // checks (no link, artist or promotion) first, then the limiter (the bot's prefix, the daily cap, the sink). True
  // when it went out; counted either way, for the pass log.
  async announce(kind: AnnouncementKind, text: string): Promise<boolean> {
    if (screenTextProblem(text)) {
      this.announcementSkipped(kind, "text");
      return false;
    }
    // With room left today a refusal is the chat's (the sink skipped or failed the post), not the day's quota.
    // Without a limiter to ask (no `replyRoom`) nothing says the day ran out: a refusal is the post's.
    const room = this.#deps.replyRoom?.() ?? Infinity;
    const sent = (await this.#deps.reply(text, { announcement: true })) === true;
    if (sent) {
      this.#announcements.sent[kind]++;
      this.emit("announcement", { kind, sent: true });
      this.#deps.broadcast({ type: "chat_replied" });
    } else this.announcementSkipped(kind, room > 0 ? "post" : "quota");
    return sent;
  }

  announcementSkipped(kind: AnnouncementKind, reason: SkipReason): void {
    this.#announcements.skipped[kind]++;
    this.#announcements.reasons[reason]++;
    this.emit("announcement", { kind, sent: false });
  }

  async #replyInChat(text: string): Promise<void> {
    if ((await this.#deps.reply(text)) === true) this.#deps.broadcast({ type: "chat_replied" });
  }

  // #514 C5: the messages the brain read as greetings (`greeting` in its answer) go to the greetings queue through
  // the same checks as the code's (`#checkGreetings`, one per viewer a pass); they vote for nothing. Those it read
  // as to Estelita are marked `toEstelita`.
  #brainGreetings(items: (Request & { id: number })[], accepted: ChatMessage[], resolved: NonNullable<BrainAnswer["resolved"]>, policy: RoundPolicy, greeted: Set<string>): { greetings: ChatMessage[]; shown: number } {
    const picked: ChatMessage[] = [];
    const toHer = new Set<string>();
    for (const r of resolved) {
      const item = r.greeting && items.find((i) => i.id === r.id);
      if (!item) continue;
      for (const m of accepted.filter((m) => groupKey(m.text) === groupKey(item.text) && !picked.includes(m))) {
        picked.push(m);
        if (r.greeting === "estelita") toHer.add(bubbleKey(m));
      }
    }
    if (!picked.length) return { greetings: [], shown: 0 };
    const greet = this.#checkGreetings(picked, policy, greeted);
    const shown = policy.onScreen.greetings ? greet.accepted.length : 0;
    if (shown) this.#showOnScreen(greet.accepted, toHer);
    return { greetings: greet.accepted, shown };
  }

  // Greetings and the brain's picks share the scene's small on-screen queue.
  #showOnScreen(items: { author: string; text: string }[], toHer?: Set<string>): void {
    // A greeting to Estelita (#514) says so with a boolean computed in code (or from the brain's `greeting`); it
    // carries no new text.
    const shown = items.map((m) => ({ author: m.author, text: m.text, ...((greetsEstelita(m.text) || toHer?.has(bubbleKey(m))) && { toEstelita: true as const }) }));
    // Only the bubbles new in this message carry it, so the scene reacts once to each, a repeat of the same words
    // later included; the list kept (and resent to a scene that reconnects) never does.
    const listed = [...this.#greetings, ...shown].slice(-GREETINGS_KEPT);
    this.#greetings = listed.map(({ author, text }) => ({ author, text }));
    this.#deps.broadcast({ type: "greetings", items: listed });
  }

  // #619: what the brain read as a state of hers joins her line, for every author of the item the line did not serve
  // yet; a visit it read joins too while the line has room for one (the rest, and the code's own picks, go to the
  // planner, which is returned).
  #brainToLine(resolved: Resolution[], items: (Request & { id: number })[], accepted: ChatMessage[], served: Set<string>, kept: Interaction[], picks: Interaction[]): Interaction[] {
    const now = this.#now();
    for (const r of resolved) {
      const item = r.estelita && LINE_STATES.includes(r.estelita) && items.find((i) => i.id === r.id);
      if (!item) continue;
      for (const m of accepted) if (!served.has(m.id) && groupKey(m.text) === groupKey(item.text)) this.#line.offer(voterKey(m), { kind: "state", state: r.estelita! }, now);
    }
    const rest: Interaction[] = [];
    for (const v of kept) {
      const fromBrain = !picks.some((p) => voterKey(p) === voterKey(v));
      if (fromBrain && !this.#visited.has(voterKey(v)) && this.#line.visitsWaiting(now) < LINE_VISITS_MAX) {
        const visit: SceneVisit = v.kind === "play_friend" ? { kind: v.kind, name: v.name, ...(v.friend && { friend: v.friend }) } : { kind: v.kind, name: v.name, ...(v.look && { look: v.look }) };
        const offered = this.#line.offer(voterKey(v), { kind: "visit", visit }, now);
        if (offered !== "full") {
          if (offered === "added") this.emit("visits", { queued: 1, line: this.visits() });
          this.#askedBy.set(visit, v);
          this.#reported.add(v); // this pass reports it: when it starts it is not reported again
          continue;
        }
      }
      rest.push(v);
    }
    return rest;
  }

  // What Estelita's line did since the last pass and what still waits (#619), for the reply and the brain. No weather
  // holds anything (#631), so nothing waits for the storm.
  #withLine(o: Outcome, done: LineItem[], now: number): Outcome {
    const waiting = this.#line.waiting(now);
    if (!done.length && !waiting.length) return o;
    return { ...o, line: { done, waiting: waiting.map(lineItem) } };
  }

  // A state from the line (#619): her state alone, as its own scene message. It never writes the round the runner
  // keeps (#last), so before any round the runner stays undecided, the schedule keeps the music and the waves, and the
  // scene keeps its autopilot; after one, the kept round carries her state for a scene that reconnects. In the rain
  // or a storm one that takes her out opens an outing too (#618, #631).
  #lineState(state: string, outdoorRain: boolean): void {
    this.scene = { ...this.scene, estelita: state };
    if (this.#last) this.#last = { ...this.#last, scene: this.scene };
    this.#lineSent = state;
    this.#deps.broadcast({ type: "estelita", state });
    if (outdoorRain && OUTDOOR.includes(state)) this.#deps.broadcast({ type: "estelita_outing", state });
    this.#did.push({ kind: "state", state });
  }

  // The decision's scene and music go on air (and a new track when the genre or the vibe changed).
  #apply(decision: Decision, style?: string): void {
    const previous = this.music;
    this.scene = decision.scene;
    this.music = decision.music;
    this.#pending = decision.groups.filter((g) => !g.applied).map((g) => g.request).slice(0, PENDING_KEPT);
    this.#last = { type: "round", round: decision.round, scene: decision.scene, music: decision.music, screen: decision.screen };
    this.#deps.broadcast(this.#last);
    if (previous.genre !== decision.music.genre || previous.style !== decision.music.style || previous.vibe !== decision.music.vibe) {
      this.#musicChangedAt = this.#now();
      this.#deps.onMusic?.({ music: decision.music, previous, titleHint: decision.track_title, ...(style && { style }), round: decision.round, votes: musicVotes(this.tally) });
    }
  }

  #fail(report: Omit<RoundReport, "at" | "mode">, errors: string[], usageLimit: boolean): RoundReport {
    this.#health.failure(usageLimit);
    this.refreshStatus();
    return this.#report({ ...report, errors });
  }

  #report(report: Omit<RoundReport, "at" | "mode">): RoundReport {
    const announced = anyCounted(this.#announcements) ? this.#announcements : null;
    if (announced) this.#announcements = emptyCounts();
    const full = { ...report, ...(announced && { announcements: announced }), at: this.#now(), mode: this.status };
    this.emit("report", full);
    return full;
  }
}
