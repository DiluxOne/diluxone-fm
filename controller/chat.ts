// Where chat messages come from and where the bot's replies go. YouTube plugs in here later
// (liveChatMessages.streamList / insert, docs/SPEC.md 4.4); for now the simulator does.
import { EventEmitter } from "node:events";

// How the bot's replies are named wherever the radio shows them: "(IA)" is part of the AI disclosure.
export const BOT_NAME = "DiluxOne FM (IA)";

export type ChatMessage = {
  id: string;
  author: string;
  text: string;
  at: number; // epoch ms
};

export interface ChatSource {
  // Calls onMessage for every new chat message until stop().
  start(onMessage: (message: ChatMessage) => void): void;
  stop(): void;
}

export interface ChatSink {
  send(text: string): Promise<void> | void;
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
  send(_text: string): void {
    this.#log("chat: reply not sent, YouTube is not connected");
  }
}

// A chat that lives in memory: the simulator page posts viewer messages into it and reads the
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

  post(author: string, text: string): ChatMessage {
    const message = { id: `sim-${++this.#next}`, author, text, at: Date.now() };
    this.emit("message", message);
    this.#onMessage?.(message);
    return message;
  }

  send(text: string): void {
    this.emit("reply", { id: `bot-${++this.#next}`, author: BOT_NAME, text, at: Date.now() });
  }
}
