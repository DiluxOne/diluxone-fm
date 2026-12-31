// Every brain decision goes through here before it touches the scene (AGENTS.md, docs/SPEC.md 4.4):
// the schema, the change limits per round, no links, no @ that is not among the round's authors, no real
// artist on screen or in a title, no promotion on screen or in a title, and nothing the chat filter would turn
// away (an insult, a threat, harm or sexual content). The bpm lands inside the genre's
// preset (scene/genres.js). The chat reply has its own check (replyProblem): promotion or a viewer's message
// quoted verbatim drops only the reply, never the round.
import Ajv2020 from "ajv/dist/2020.js";
import genres from "../scene/genres.js";
import schema from "../schema/round.schema.json" with { type: "json" };
import { artistNamedIn, namesProfile } from "./artists.ts";
import { BOT_NAME, voterKey } from "./chat.ts";
import { hasLink, isAbuse, isHarm, isSexual, normalize, unmask } from "./filter.ts";

export type Scene = { waves: number; estelita: string; time_of_day: string };
// `style`: one of the genre's styles ("villera"); none is the genre's first (a bare "cumbia" is clásica).
export type Music = { genre: string; style?: string; vibe: string; bpm: number };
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
  interactions?: Interaction[];
};

// `style`: the artist profile (id) the round's new music was asked as; its texts never name it, by any word.
export type ValidationContext = { round: number; scene: Scene; music: Music; authors: string[]; style?: string };
// withheld: fields taken out of an otherwise good decision (a chat reply that named an artist or was offensive).
// offensive: the brain's texts the chat filter would turn away, rejected or withheld, so the caller can record them.
export type Offensive = { field: string; kind: Offense; text: string };
export type Validation =
  | { ok: true; decision: Decision; withheld?: string[]; offensive?: Offensive[] }
  | { ok: false; errors: string[]; offensive?: Offensive[] };

export const BPM_STEP_MAX = 8;
export const WAVES_STEP_MAX = 0.3;

const ajv = new Ajv2020({ allErrors: true });
const checkSchema = ajv.compile(schema);

const MENTION = /@[\p{L}\p{N}_.-]*[\p{L}\p{N}_]/gu;

// Promotion and calls to action, in Spanish, English and Portuguese, over text without accents.
const PROMO = [
  /\bsuscrib\w*|\bsuscripc\w*|\bsubscrib\w*|\binscrev\w*/,
  /\bdale (un )?like\b|\bdej(a|en|anos) (tu|un|su) like\b|\blike y compart\w*|\bcampanita\b/,
  /\b(like button|hit (the )?like|smash (that |the )?like|leave a like)\b|\bdeix(e|a|em) (seu|o|um) like\b|\bsininho\b/,
  /\bsegui(nos|me)\b|\bfollow (us|me)\b|\b(instagram|tiktok|twitter|facebook|patreon|cafecito|onlyfans)\b/,
  /\bsuper ?chats?\b|\bdonacion(es)?\b|\bdonar\b|\bdonen\b|\bdonat\w*|\bapoyanos\b/,
];
const QUOTE_WINDOW = 5; // this many of a viewer's words in a row is quoting them
const QUOTE_WHOLE = 4; // and so is a whole message this long

const words = (text: string) =>
  normalize(text)
    .replace(/@[\p{L}\p{N}_.-]+/gu, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

// Whether the text repeats a viewer's message verbatim (names and @handles are fine).
export function quotesViewer(text: string, messages: string[]): boolean {
  const said = ` ${words(text).join(" ")} `;
  for (const m of messages) {
    const w = words(m);
    if (w.length >= QUOTE_WHOLE && w.length < QUOTE_WINDOW && said.includes(` ${w.join(" ")} `)) return true;
    for (let i = 0; i + QUOTE_WINDOW <= w.length; i++) if (said.includes(` ${w.slice(i, i + QUOTE_WINDOW).join(" ")} `)) return true;
  }
  return false;
}

// A viewer named like the radio ("Dilo Radio (IA)", "D1lo R4dio", the old "DiloFM" and "DiluxOne FM", "Moderador",
// "@admin") would read on screen as the radio itself speaking. The name is folded (accents, case, the handle's @,
// leetspeak, spaces and punctuation) and refused when it holds any of these. "dilofm" and "diluxone" stay after the
// renames (#421, #578) so nobody poses as the radio under an old name; the bare "dilo" is not on the list, as it would
// catch ordinary names.
const fold = (name: string) => unmask(name.replace(/^@+/, "")).replace(/[^\p{L}\p{N}]/gu, "");
const BOT_LIKE = ["diloradio", "dilofm", "diluxone", "moderador", "moderator", "admin", fold(BOT_NAME)];
export function impersonatesBot(name: string): boolean {
  const folded = fold(name);
  return BOT_LIKE.some((word) => folded.includes(word));
}

// Text an admin writes for the strip goes through the same checks as the brain's `screen` line: no link, no
// artist, no promotion. Returns the first problem, or null.
export function screenTextProblem(text: string): string | null {
  if (hasLink(text)) return "contains a link";
  const artist = genres.namesArtist(text) || artistNamedIn(text);
  if (artist) return `names ${artist}`;
  if (promotes(text)) return "promotes the channel or asks to subscribe, like or follow";
  return null;
}

// What the chat filter would turn away (controller/filter.ts), in a text the brain wrote: an insult or a threat,
// sexual content, or wanting to hurt Estelita. Null when there is none.
export type Offense = "abuse" | "sexual" | "harm";
// The chat filter reads "mate" next to Estelita as the English verb; on air it is the drink ("la hora del mate").
const DRINK = /\b(el|del|un|al|con|de|unos|tomar|tomando|cebar|cebando) mate(s)?\b/giu;
export function offenseOf(text: string): Offense | null {
  if (isAbuse(text)) return "abuse";
  if (isSexual(text.replace(DRINK, "$1 yerba"))) return "sexual";
  if (isHarm(text)) return "harm";
  return null;
}

export function promotes(text: string): boolean {
  const t = normalize(text);
  return PROMO.some((p) => p.test(t));
}

// What would make the bot's reply look like spam in YouTube's chat: a promotion or call to subscribe, like or
// follow, or a viewer's message quoted verbatim. It drops only the reply; the rest of the round stands.
export type ReplyProblem = "promotion" | "quote";
export function replyProblem(reply: string, messages: string[]): ReplyProblem | null {
  if (promotes(reply)) return "promotion";
  if (quotesViewer(reply, messages)) return "quote";
  return null;
}

export function validateDecision(raw: unknown, context: ValidationContext): Validation {
  if (!checkSchema(raw)) {
    return { ok: false, errors: (checkSchema.errors || []).map((e) => `schema: ${e.instancePath || "/"} ${e.message}`) };
  }
  const decision = raw as Decision;
  const errors: string[] = [];

  if (decision.round !== context.round) errors.push(`round: expected ${context.round}, got ${decision.round}`);

  // Same genre, style and vibe: the bpm moves a little, inside the genre's range. A new genre, style or vibe starts at its
  // typical bpm, whatever the brain wrote.
  const sameStyle = genres.playing(decision.music.genre, decision.music.style) === genres.playing(context.music.genre, context.music.style);
  const sameMusic = decision.music.genre === context.music.genre && sameStyle && decision.music.vibe === context.music.vibe;
  const bpmStep = Math.abs(decision.music.bpm - context.music.bpm);
  if (sameMusic && bpmStep > BPM_STEP_MAX) errors.push(`bpm: moved ${bpmStep}, at most ${BPM_STEP_MAX}`);
  // A style the genre doesn't have, or its first one, is no style: the genre's first plays.
  const style = genres.styleOf(decision.music.genre, decision.music.style);
  if (!style || style === genres.STYLES[decision.music.genre]?.[0]) delete decision.music.style;
  decision.music = genres.settle(decision.music, context.music);
  const wavesStep = Math.abs(decision.scene.waves - context.scene.waves);
  if (wavesStep > WAVES_STEP_MAX + 1e-9) errors.push(`waves: moved ${wavesStep.toFixed(2)}, at most ${WAVES_STEP_MAX}`);

  // A reply that names an artist or one of their songs, or has an insult, a threat, harm or sexual content, is
  // withheld; the changes still go on air.
  const withheld: string[] = [];
  const namesStyle = (text: string) => (context.style && namesProfile(context.style, text) ? context.style : null);
  const offensive: Offensive[] = [];
  const reply = decision.chat_reply;
  const replyOffense = reply && offenseOf(reply);
  if (reply && replyOffense) offensive.push({ field: "chat_reply", kind: replyOffense, text: reply });
  if (reply && (replyOffense || genres.namesArtist(reply) || artistNamedIn(reply) || namesStyle(reply))) {
    decision.chat_reply = null;
    withheld.push("chat_reply");
  }

  const authors = new Set(context.authors.map((a) => a.toLowerCase()));
  const texts: [string, string | null | undefined][] = [
    ["screen", decision.screen],
    ["chat_reply", decision.chat_reply],
    ["track_title", decision.track_title],
  ];
  for (const [field, text] of texts) {
    if (!text) continue;
    if (hasLink(text)) errors.push(`${field}: contains a link`);
    // Artists only map a request to a genre: the radio never names them on screen or in a title.
    const artist = genres.namesArtist(text) || artistNamedIn(text) || namesStyle(text);
    if (artist) errors.push(`${field}: names ${artist}`);
    if (field !== "chat_reply" && promotes(text)) errors.push(`${field}: promotes the channel or asks to subscribe, like or follow`);
    // An insult, a threat, harm or sexual content never goes on air, whatever got Claude to write it.
    const offense = field !== "chat_reply" && offenseOf(text);
    if (offense) {
      errors.push(`${field}: ${offense}`);
      offensive.push({ field, kind: offense, text });
    }
    for (const mention of text.match(MENTION) || []) {
      if (!authors.has(mention.toLowerCase())) errors.push(`${field}: mentions ${mention}, who is not in this round`);
    }
  }

  const found = offensive.length ? { offensive } : {};
  return errors.length ? { ok: false, errors, ...found } : { ok: true, decision, ...(withheld.length && { withheld }), ...found };
}

// ---- what viewers wrote that may go on screen ----------------------------------------------------------

export type OnScreenCategory = "kind" | "dedication";
export type OnScreenItem = { author: string; text: string; category: OnScreenCategory };
const ON_SCREEN_MIN_CUT = 8; // a shortened quote keeps at least this much of the message
const plain = (text: string) => normalize(text).replace(/\s+/g, " ").trim();

// The brain's picks are kept only when they are an enabled category and the author's own words from this
// round (whole, or a cut of them), and pass the screen line's checks (no link, artist or promotion). A bad pick
// drops that pick, never the round.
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
    else if (!own.some((text) => text.includes(quote) && quote.length >= Math.min(ON_SCREEN_MIN_CUT, text.length))) reason = "not the author's words";
    else if (impersonatesBot(item.author)) reason = "author named like the radio";
    else reason = screenTextProblem(item.text) || "";
    if (reason) dropped.push({ item, reason });
    else kept.push({ author: item.author, text: item.text.trim(), category: item.category });
  }
  return { kept, dropped };
}


// ---- viewers who come to the beach to greet, play with, feed or pet Estelita -----------------------------

export const INTERACTION_KINDS = ["greet", "play", "treat", "pet", "play_friend"] as const;
// A dog friend from the chat ("traé a Toby, un golden"): its name, breed and coat, from fixed lists.
export const FRIEND_BREEDS = ["lab", "chocolate", "golden", "shepherd", "street", "white", "terrier", "dachshund"] as const;
export const FRIEND_COLORS = ["black", "brown", "chocolate", "golden", "cream", "white", "grey"] as const;
export type Friend = { name?: string; breed?: (typeof FRIEND_BREEDS)[number]; color?: (typeof FRIEND_COLORS)[number] };
export type InteractionKind = (typeof INTERACTION_KINDS)[number];

// How a viewer said they look, reduced to a few known words (the scene draws them; anything else is random).
// Skin tone is never part of it.
const COLORS = ["red", "orange", "yellow", "green", "blue", "light_blue", "purple", "pink", "white", "black", "grey", "brown"] as const;
export const LOOK_ENUMS = {
  hair: ["black", "brown", "blond", "red", "grey", "white", "bald"],
  hair_length: ["short", "long"],
  hat: ["none", "cap", "straw", "beanie"],
  top_color: COLORS,
  bottom_color: COLORS,
  build: ["slim", "average", "wide"],
  age: ["young", "adult", "older"],
  gender: ["female", "male"], // from the name ("soy Sofía") or what they said ("una señora"); the scene draws it
} as const;
export type Look = { [K in keyof typeof LOOK_ENUMS]?: (typeof LOOK_ENUMS)[K][number] } & { glasses?: boolean; beard?: boolean };
// `channel`: the requester's stable id when known (one visit per viewer); `author` is only the handle shown and matched.
export type Interaction = { kind: InteractionKind; author: string; channel?: string; name: string; look?: Look; friend?: Friend };
export const INTERACTIONS_PER_ROUND = 8;
export const NAME_MAX = 20;

// The name shown on the beach: letters and spaces only, at most NAME_MAX characters. Empty when nothing is left.
export function sanitizeName(name: string): string {
  const clean = name.replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return clean.slice(0, NAME_MAX).trim();
}

// Keeps only the known words; undefined when nothing is left.
export function sanitizeLook(look: unknown): Look | undefined {
  if (!look || typeof look !== "object" || Array.isArray(look)) return undefined;
  const raw = look as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, values] of Object.entries(LOOK_ENUMS)) {
    if ((values as readonly unknown[]).includes(raw[key])) out[key] = raw[key];
  }
  for (const key of ["glasses", "beard"]) if (typeof raw[key] === "boolean") out[key] = raw[key];
  return Object.keys(out).length ? (out as Look) : undefined;
}

// Keeps a friend's known breed and coat and a clean name; undefined when nothing is left.
export function sanitizeFriend(friend: unknown): Friend | undefined {
  if (!friend || typeof friend !== "object" || Array.isArray(friend)) return undefined;
  const raw = friend as Record<string, unknown>;
  const out: Friend = {};
  const name = typeof raw.name === "string" && !hasLink(raw.name) ? sanitizeName(raw.name) : "";
  if (name) out.name = name;
  if ((FRIEND_BREEDS as readonly unknown[]).includes(raw.breed)) out.breed = raw.breed as Friend["breed"];
  if ((FRIEND_COLORS as readonly unknown[]).includes(raw.color)) out.color = raw.color as Friend["color"];
  return Object.keys(out).length ? out : undefined;
}

// The brain names the round's visit requesters and fills their names and looks. A pick is kept only when its
// author asked in this round, once per author, with a usable name (the given one, or their handle without @).
// A bad pick drops that pick, never the round. Who actually goes to the beach, and how, is decided by the
// controller (controller/interactions.ts). A name with an insult, a threat or sexual content is treated like one
// with a link: it falls back to the handle (dropped when that is offensive too) and goes in `offensive`, for the
// caller to record.
export function validateInteractions(
  items: Interaction[] | undefined,
  authors: string[],
): { kept: Interaction[]; dropped: { item: Interaction; reason: string }[]; offensive: Offensive[] } {
  const kept: Interaction[] = [];
  const dropped: { item: Interaction; reason: string }[] = [];
  const offensive: Offensive[] = [];
  const inRound = new Set(authors.map((a) => a.toLowerCase()));
  const taken = new Set<string>();
  const usable = (text: string, field: string) => {
    const kind = offenseOf(text);
    if (kind) offensive.push({ field, kind, text });
    return kind || hasLink(text) ? "" : sanitizeName(text);
  };
  for (const item of items || []) {
    const author = item.author.toLowerCase();
    const viewer = voterKey(item);
    const handle = item.author.replace(/^@/, "");
    const fromName = usable(item.name, "interactions.name");
    const name = fromName || (offenseOf(handle) ? "" : sanitizeName(handle));
    // The name as written too: sanitizeName drops digits, so "D1lo R4dio" would read "D lo R dio" (#578).
    const raw = fromName ? item.name : handle;
    let reason = "";
    if (!INTERACTION_KINDS.includes(item.kind)) reason = "unknown kind";
    else if (!inRound.has(author)) reason = "author not in this round";
    else if (taken.has(viewer)) reason = "one per author";
    else if (kept.length >= INTERACTIONS_PER_ROUND) reason = "too many this round";
    else if (!name) reason = "no usable name";
    else if (impersonatesBot(name) || impersonatesBot(raw)) reason = "named like the radio";
    if (reason) dropped.push({ item, reason });
    else {
      taken.add(viewer);
      const look = sanitizeLook(item.look);
      let friend = item.kind === "play_friend" ? sanitizeFriend(item.friend) : undefined;
      if (friend?.name && !usable(item.friend!.name!, "interactions.friend.name")) {
        const { name: _, ...rest } = friend;
        friend = Object.keys(rest).length ? rest : undefined;
      }
      kept.push({ kind: item.kind, author: item.author, ...(item.channel && { channel: item.channel }), name, ...(look && { look }), ...(friend && { friend }) });
    }
  }
  return { kept, dropped, offensive };
}
