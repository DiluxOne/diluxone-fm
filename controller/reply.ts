// The bot writes at most once per round (the round runner calls this once) and 300 times per Argentina
// day by default: 300 liveChatMessages.insert calls are 6,000 YouTube quota units (docs/SPEC.md 4.4).
// It never posts nearly the same reply twice within an hour: repeated messages are spam in YouTube's chat.
import { type ChatSink, stripBotPrefix } from "./chat.ts";

export const REPLIES_PER_DAY = 300;
export const REPEAT_WINDOW_MS = 60 * 60_000;
const SIMILAR = 0.8; // share of words two replies have in common to count as the same

// The words of a reply without what changes from round to round: @handles, numbers, punctuation, accents.
export function replyWords(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/@[\p{L}\p{N}_.-]+/gu, " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

// Compared without the bot's prefix: its words are in every posted reply and would make any two look alike.
export function nearlySame(a: string, b: string): boolean {
  const x = replyWords(stripBotPrefix(a));
  const y = replyWords(stripBotPrefix(b));
  if (x.join(" ") === y.join(" ")) return true;
  const sx = new Set(x);
  const sy = new Set(y);
  const shared = [...sx].filter((w) => sy.has(w)).length;
  return shared / Math.max(sx.size, sy.size, 1) >= SIMILAR && Math.min(sx.size, sy.size) >= 3;
}

// Announcements (controller/announcements.ts, #518) share the daily cap but skip the near-repeat check: they differ
// only in numbers, and their own cadence keeps them from repeating; nor do they enter the replies' list.
export type ReplyOptions = { announcement?: boolean };
// remaining: the bot's messages left today; dayCap: how many a whole day holds. Both are the lower of the daily cap
// and what the sink can still pay for (YouTube's messages' share, #513), so the announcements see the real room (#518).
export type ReplyLimiter = ((text: string, options?: ReplyOptions) => Promise<boolean>) & { remaining(): number; dayCap(): number };

// max can be a function: the control center changes the daily cap while the radio runs. onCap hears, once per
// Argentina day, that the cap was reached (a security event).
export function createReplyLimiter(
  sink: ChatSink,
  max: number | (() => number) = REPLIES_PER_DAY,
  now: () => number = Date.now,
  onCap?: (day: string) => void,
): ReplyLimiter {
  const cap = typeof max === "function" ? max : () => max;
  let day = "";
  let count = 0;
  let capped = "";
  let recent: { text: string; at: number }[] = [];
  // Argentina is UTC−3: shift the timestamp and take the UTC date.
  const newDay = (t: number) => {
    const today = new Date(t - 3 * 3600_000).toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      count = 0;
    }
    return today;
  };
  const send = async (text: string, options: ReplyOptions = {}): Promise<boolean> => {
    const t = now();
    const today = newDay(t);
    if (count >= cap()) {
      if (capped !== today) {
        capped = today;
        onCap?.(today);
      }
      return false;
    }
    recent = recent.filter((r) => t - r.at < REPEAT_WINDOW_MS);
    if (!options.announcement && recent.some((r) => nearlySame(r.text, text))) return false;
    count++;
    if (!options.announcement) recent.push({ text, at: t });
    // A sink that skipped or failed the post says false (controller/youtube.ts).
    return (await sink.send(text)) !== false;
  };
  // The bot's messages left today: the cap's, and never more than the sink can pay for.
  const remaining = () => {
    newDay(now());
    return Math.max(0, Math.min(cap() - count, sink.room?.().left ?? Infinity));
  };
  const dayCap = () => Math.max(0, Math.min(cap(), sink.room?.().perDay ?? Infinity));
  return Object.assign(send, { remaining, dayCap });
}
