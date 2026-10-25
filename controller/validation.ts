// Every brain decision goes through here before it touches the scene (AGENTS.md, docs/SPEC.md 4.4):
// the schema, the change limits per round, no links and no @ that is not among the round's authors.
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/round.schema.json" with { type: "json" };
import { LINK, normalize } from "./filter.ts";

export type Scene = { waves: number; estelita: string; time_of_day: string };
export type Music = { genre: string; vibe: string; bpm: number };
export type Group = { request: string; votes: number; applied: boolean; note?: string };
export type Decision = {
  round: number;
  groups: Group[];
  scene: Scene;
  music: Music;
  track_title?: string;
  screen: string;
  chat_reply: string | null;
  on_screen?: OnScreenItem[];
};

export type ValidationContext = { round: number; scene: Scene; music: Music; authors: string[] };
export type Validation = { ok: true; decision: Decision } | { ok: false; errors: string[] };

export const BPM_STEP_MAX = 8;
export const WAVES_STEP_MAX = 0.3;

const ajv = new Ajv2020({ allErrors: true });
const checkSchema = ajv.compile(schema);

const MENTION = /@[\p{L}\p{N}_.-]*[\p{L}\p{N}_]/gu;

export function validateDecision(raw: unknown, context: ValidationContext): Validation {
  if (!checkSchema(raw)) {
    return { ok: false, errors: (checkSchema.errors || []).map((e) => `schema: ${e.instancePath || "/"} ${e.message}`) };
  }
  const decision = raw as Decision;
  const errors: string[] = [];

  if (decision.round !== context.round) errors.push(`round: expected ${context.round}, got ${decision.round}`);

  const bpmStep = Math.abs(decision.music.bpm - context.music.bpm);
  if (bpmStep > BPM_STEP_MAX) errors.push(`bpm: moved ${bpmStep}, at most ${BPM_STEP_MAX}`);
  const wavesStep = Math.abs(decision.scene.waves - context.scene.waves);
  if (wavesStep > WAVES_STEP_MAX + 1e-9) errors.push(`waves: moved ${wavesStep.toFixed(2)}, at most ${WAVES_STEP_MAX}`);

  const authors = new Set(context.authors.map((a) => a.toLowerCase()));
  const texts: [string, string | null | undefined][] = [
    ["screen", decision.screen],
    ["chat_reply", decision.chat_reply],
    ["track_title", decision.track_title],
  ];
  for (const [field, text] of texts) {
    if (!text) continue;
    if (LINK.test(text)) errors.push(`${field}: contains a link`);
    for (const mention of text.match(MENTION) || []) {
      if (!authors.has(mention.toLowerCase())) errors.push(`${field}: mentions ${mention}, who is not in this round`);
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, decision };
}

// ---- what viewers wrote that may go on screen ----------------------------------------------------------

export type OnScreenCategory = "kind" | "dedication";
export type OnScreenItem = { author: string; text: string; category: OnScreenCategory };
const ON_SCREEN_MIN_CUT = 8; // a shortened quote keeps at least this much of the message
const plain = (text: string) => normalize(text).replace(/\s+/g, " ").trim();

// The brain's picks are kept only when they are an enabled category and the author's own words from this
// round (whole, or a cut of them), without links. A bad pick drops that pick, never the round.
export function validateOnScreen(
  items: OnScreenItem[] | undefined,
  messages: { author: string; text: string }[],
  enabled: Record<OnScreenCategory, boolean>,
): { kept: OnScreenItem[]; dropped: { item: OnScreenItem; reason: string }[] } {
  const kept: OnScreenItem[] = [];
  const dropped: { item: OnScreenItem; reason: string }[] = [];
  for (const item of items || []) {
    const quote = plain(item.text);
    const own = messages.filter((m) => m.author.toLowerCase() === item.author.toLowerCase()).map((m) => plain(m.text));
    let reason = "";
    if (!enabled[item.category]) reason = "category off";
    else if (!own.length) reason = "author not in this round";
    else if (LINK.test(item.text)) reason = "contains a link";
    else if (!own.some((text) => text.includes(quote) && quote.length >= Math.min(ON_SCREEN_MIN_CUT, text.length))) reason = "not the author's words";
    if (reason) dropped.push({ item, reason });
    else kept.push({ author: item.author, text: item.text.trim(), category: item.category });
  }
  return { kept, dropped };
}
