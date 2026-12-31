// Where chat messages come from and where the bot's replies go. YouTube plugs in here later
// (liveChatMessages.streamList / insert, docs/SPEC.md 4.4); for now the control center does.
import { EventEmitter } from "node:events";

// How the bot's replies are named wherever the radio shows them: "(IA)" is part of the AI disclosure.
export const BOT_NAME = "Dilo Radio (IA)";
// Every reply the bot posts starts with this: YouTube shows the streaming channel's name on the bot's lines, which
// may be a person's, so the prefix is what tells viewers the AI wrote it.
export const BOT_PREFIX = `🤖 ${BOT_NAME}: `;
// YouTube's limit for a chat message, in characters (counted here in code points, the emoji being one).
export const REPLY_MAX = 200;

// The prefixes from before the radio was renamed Dilo Radio (#578) and, earlier, DiloFM (#421): recognised on the
// radio's own lines (the control center's marking, the YouTube echo drop, the near-repeat check), never written.
export const LEGACY_BOT_PREFIXES: readonly string[] = Object.freeze(["🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): "]);
const PREFIXES = [BOT_PREFIX, ...LEGACY_BOT_PREFIXES];

export function hasBotPrefix(text: string): boolean {
  return PREFIXES.some((p) => text.startsWith(p));
}

export function stripBotPrefix(text: string): string {
  const prefix = PREFIXES.find((p) => text.startsWith(p));
  return prefix ? text.slice(prefix.length) : text;
}

// The prefix plus the text, shortened so the whole message is at most `max` code points: cut at the last whitespace
// that fits, never mid-word, unless a single word is longer than the room left. Never prefixed twice.
export function withBotPrefix(text: string, max = REPLY_MAX): string {
  const room = max - [...BOT_PREFIX].length;
  const body = [...stripBotPrefix(text).trim()];
  if (body.length <= room) return BOT_PREFIX + body.join("");
  // A whitespace at index `room` means the first `room` code points end on a whole word.
  let cut = -1;
  for (let i = room; i > 0; i--) {
    if (/\s/u.test(body[i])) {
      cut = i;
      break;
    }
  }
  const kept = cut > 0 ? body.slice(0, cut).join("").trimEnd() : body.slice(0, room).join("");
  return BOT_PREFIX + kept;
}
// The control center's channel for the bot: a viewer's emulated one is `sim-` plus their name, so a viewer called "bot"
// never gets this one.
export const SIM_BOT_CHANNEL = "sim:bot";

// `author` is the display name, only for what is shown (replies, the screen): it is neither unique nor fixed.
// `channel` is the viewer's stable id (YouTube's `authorDetails.channelId`, an emulated one in the control center), the
// only key for who someone is: votes, strikes and blocks.
export type ChatMessage = {
  id: string;
  author: string;
  channel: string;
  text: string;
  at: number; // epoch ms
};

// Who a message (or a request) comes from, for every one-per-viewer rule: the channel, or the folded name when there
// is none (messages from before channels, and the benches' synthetic ones).
export function voterKey(m: { author: string; channel?: string }): string {
  return m.channel || foldName(m.author);
}

export function foldName(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export interface ChatSource {
  // Calls onMessage for every new chat message until stop().
  start(onMessage: (message: ChatMessage) => void): void;
  stop(): void;
  // One fresh read right before the block's vote closes (#587): resolves once what it brought in was delivered, and
  // never rejects. Without it the close goes on at once.
  readNow?(): Promise<void>;
  // True when each message's `at` is when the viewer wrote it (YouTube's publishedAt), not when it was read: the
  // vote then counts it by that time (#587).
  readonly publishedTimes?: boolean;
}

export interface ChatSink {
  // false when the reply was not posted (no live chat, no quota, an error); anything else means it went out.
  send(text: string): Promise<boolean | void> | boolean | void;
  // The posts the sink can still pay for today and in a whole day (YouTube: the messages' share, #513), when it knows;
  // the bot's daily room is the lower of this and repliesPerDay (#518).
  room?(): { left: number; perDay: number };
}

// Production until YouTube is plugged in: no messages arrive, and replies only go to the log.
export class PendingYouTubeChat extends EventEmitter implements ChatSource, ChatSink {
  #log: (line: string) => void;

  constructor(log: (line: string) => void = console.log) {
    super();
    this.#log = log;
  }

  start(): void {
    this.#log("chat: YouTube is not connected yet (docs/SPEC.md 4.4); no messages will arrive");
  }

  stop(): void {}

  // The reply's text stays out of the logs (YouTube API data rules).
  send(_text: string): false {
    this.#log("chat: reply not sent, YouTube is not connected");
    return false;
  }
}

// A chat that lives in memory: the control center's page posts viewer messages into it and reads the
// bot's replies back from its events ("message" and "reply").
export class SimulatedChat extends EventEmitter implements ChatSource, ChatSink {
  #onMessage: ((message: ChatMessage) => void) | null = null;
  #next = 0;

  start(onMessage: (message: ChatMessage) => void): void {
    this.#onMessage = onMessage;
  }

  stop(): void {
    this.#onMessage = null;
  }

  // `channel`: the emulated viewer's stable id; by default one per folded name, so a name keeps its id.
  post(author: string, text: string, channel?: string): ChatMessage {
    const message = { id: `sim-${++this.#next}`, author, channel: channel || `sim-${foldName(author.replace(/^@/, ""))}`, text, at: Date.now() };
    this.emit("message", message);
    this.#onMessage?.(message);
    return message;
  }

  // The emulated radio's own channel: its replies carry it, and the control center tells them apart by it.
  readonly botChannel = SIM_BOT_CHANNEL;

  send(text: string): void {
    this.emit("reply", { id: `bot-${++this.#next}`, author: BOT_NAME, channel: SIM_BOT_CHANNEL, text: withBotPrefix(text), at: Date.now() });
  }
}
