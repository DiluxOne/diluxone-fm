// Shrinks a round's chat to what the brain needs, so 1000 viewers cost the same as 20: near-identical
// requests are grouped with how many authors asked, the most asked go first, questions are never lost,
// and at most BRAIN_ITEMS_MAX items reach the model (docs/SPEC.md 6.1).
import { voterKey, type ChatMessage } from "./chat.ts";
import { normalize } from "./filter.ts";
import { hintFor } from "./understand.ts";

export const BRAIN_ITEMS_MAX = 50;
const QUESTIONS_MAX = 15;
const SAMPLE_AUTHORS = 3;

// reading/confidence: the pre-classifier's interpretation of the item (controller/understand.ts), for the brain.
export type Request = { text: string; authors: number; sample_authors: string[]; reading?: string[]; confidence?: number };
export type Summary = { audience: { authors: number; messages: number }; messages: Request[] };

const QUESTION = /^(que|como|cual|cuales|cuando|donde|quien|por que|what|how|which|when|where|who|why|qual|quais|onde|quando)\b/;

// "más olas!!", "MAS OLAS" and "más olaaas" share a key.
export function groupKey(text: string): string {
  return key(text) || text;
}
function key(text: string): string {
  return normalize(text)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/(\p{L})\1{2,}/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function isQuestion(text: string): boolean {
  return text.includes("?") || QUESTION.test(key(text));
}

// A viewer may have a few messages in a pass (one vote and their others, #514): `authors` counts people, by channel.
export function summarize(messages: ChatMessage[], hints = true): Summary {
  const groups = new Map<string, Request & { question: boolean; order: number; voters: Set<string> }>();
  for (const m of messages) {
    const k = key(m.text) || m.text;
    const g = groups.get(k);
    if (g) {
      if (g.voters.has(voterKey(m))) continue;
      g.voters.add(voterKey(m));
      g.authors++;
      if (g.sample_authors.length < SAMPLE_AUTHORS) g.sample_authors.push(m.author);
    } else {
      groups.set(k, { text: m.text, authors: 1, sample_authors: [m.author], question: isQuestion(m.text), order: groups.size, voters: new Set([voterKey(m)]) });
    }
  }
  const ranked = [...groups.values()].sort((a, b) => b.authors - a.authors || a.order - b.order);
  const questions = ranked.filter((g) => g.question).slice(0, QUESTIONS_MAX);
  const rest = ranked.filter((g) => !g.question).slice(0, BRAIN_ITEMS_MAX - questions.length);
  const picked = new Set([...questions, ...rest]);
  return {
    audience: { authors: new Set(messages.map(voterKey)).size, messages: messages.length },
    messages: ranked
      .filter((g) => picked.has(g))
      .map(({ text, authors, sample_authors }) => ({ text, authors, sample_authors, ...(hints ? hintFor(text) : {}) })),
  };
}
