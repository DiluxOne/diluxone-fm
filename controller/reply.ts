// The bot writes at most once per round (the round runner calls this once) and 400 times per Argentina
// day: 400 liveChatMessages.insert calls are 8,000 YouTube quota units (docs/SPEC.md 4.4).
import type { ChatSink } from "./chat.ts";

export const REPLIES_PER_DAY = 400;

// max can be a function: the control center changes the daily cap while the radio runs. onCap hears, once per
// Argentina day, that the cap was reached (a security event).
export function createReplyLimiter(
  sink: ChatSink,
  max: number | (() => number) = REPLIES_PER_DAY,
  now: () => number = Date.now,
  onCap?: (day: string) => void,
) {
  const cap = typeof max === "function" ? max : () => max;
  let day = "";
  let count = 0;
  let capped = "";
  return async (text: string): Promise<boolean> => {
    // Argentina is UTC−3: shift the timestamp and take the UTC date.
    const today = new Date(now() - 3 * 3600_000).toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      count = 0;
    }
    if (count >= cap()) {
      if (capped !== today) {
        capped = today;
        onCap?.(today);
      }
      return false;
    }
    count++;
    await sink.send(text);
    return true;
  };
}
