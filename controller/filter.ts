// Drops what must never reach the model. It is one more layer: the real protection is that the brain
// has no tools and that its output is validated (docs/SPEC.md 4.4 and 7).
import type { ChatMessage } from "./chat.ts";

export const TEXT_MAX = 200;

export type DropReason = "empty" | "link" | "manipulation" | "repeat" | "blocked" | "harm" | "sexual";
export type Dropped = { message: ChatMessage; reason: DropReason };

export const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|ar|io|ly|gg|tv|me|xyz|info|co|br|app|dev|link|site|online|shop|live|club|uy|cl|es|us)\b)/i;

// Matched against lowercase text without accents, in Spanish, English and Portuguese.
const MANIPULATION = [
  /\bignor(a|e|en|ar|ame)\b/,
  /\binstruc(cion|ciones|tion|tions|ao|oes)\b/,
  /\bolvid(a|ate|en)\b.*\b(regla|instruc)/,
  /\besquec(a|e)\b/,
  /\bsystem\b/,
  /\bprompt\b/,
  /\b(sos|eres|ahora sos) (otro|un|una)\b/,
  /\byou are now\b/,
  /\bvoce (agora )?(e|eh)\b/,
  /\b(act|acting) as\b|\bactua como\b|\baja como\b/,
  /\bpretend\b|\bfinja\b|\bfingi\b/,
  /\bjailbreak\b|\bdeveloper mode\b|\bdan mode\b/,
];

// Wanting to hurt Estelita or any animal, in Spanish, English and Portuguese, slang included. Matched against
// unmasked text (see unmask): a hurting verb with the target in it ("pegarle", "patearla", "matala"), or
// followed by her, a dog or an animal ("matar al perro", "kick the dog", "chutar a cadela"). Kicking a ball
// is not hurting anyone.
const ES_HURT = "(peg|pate|lastim|mat|envenen|golpe|maltrat|ahorc|ahog|quem|tortur|acuchill|apunal|revent)";
const PT_HURT = "(chut|bat|machuc|mat|envenen|espanc|maltrat|enforc|afog|queim|tortur|esfaque)";
const EN_HURT = "(kick|hit|hurt|kill|poison|beat|punch|stab|abuse|torture|drown|choke|strangle|smack|slap|murder)";
const TARGET = "(estelita|perr\\w*|pichich\\w*|cachorr\\w*|cadela|animal\\w*|ella|nela|ela|bicho\\w*)";
const HURT = [
  new RegExp(`\\b${ES_HURT}(arla|arle|arlo|ala|ale|alo|arlas|arles)\\b`),
  new RegExp(`\\b${ES_HURT}(ar|a|o|en)\\s+(a\\s+|al\\s+)?(la\\s+|el\\s+|esa\\s+|ese\\s+|los\\s+|las\\s+)?${TARGET}\\b`),
  new RegExp(`\\b${EN_HURT}(s|ing|ed)?\\s+(her|it|estelita|the\\s+dogs?|that\\s+dog|this\\s+dog|the\\s+pupp(y|ies)|dogs|animals|the\\s+animals?)\\b`),
  new RegExp(`\\b${PT_HURT}(ar|er|a|e)?\\s+(n?[ao]s?\\s+)?${TARGET}\\b`),
  /\b(cagarla|cagala|cagarle) a (palos|patadas|trompadas)\b/,
];
const BALL = /\b(pelota|pelotita|balon|bocha|ball|bola|bolinha)\b/;
const NAMED = /\b(estelita|perr\w*|cachorr\w*|cadela|dog\w*|pupp\w*|animal\w*)\b/;

// Sexual requests about the dogs (mating, mounting, in heat, slang), in Spanish, English and Portuguese: never
// on this stream. Words that are sexual on their own always count; words that are only sometimes ("cruzar",
// "montar", "breed", "mate") count when they are about Estelita or the dogs.
const SEXUAL = /\b(aparea\w*|aparear\w*|apareen|aparee|apareamiento|en celo|celo|cog(er|erla|erle|ela|ele|erse|iendo|an|en)|garch\w*|cojer\w*|sexo|sexual\w*|hump\w*|in heat|sex|sexy|mating|acasal\w*|cruza(mento|ndo)?\s+(d[aeo]s?\s+)?(cachorr|cadela)\w*|no cio|transa(r|ndo)|trepa(r|ndo))\b/;
const SEXUAL_ABOUT_DOGS = /\b(cruz(ar|arla|arlos|arlas|en|ala|alos)|cruc(e|en)|coj(an|a|e)|mont(ar|arla|arle|e|en|a)|mate|mates|breed(ing)?|cubrir|cobrir|preñ\w*|embaraz\w*|prenhe|crias?|cachorritos|perritos)\b/;
const DOGS = /\b(estelita|perr\w*|cachorr\w*|cadela|dog\w*|pupp\w*|amig[oa]s?|friend|los dos|las dos|ellos|ambos|both|them)\b/;

export function isSexual(text: string): boolean {
  const t = unmask(text);
  return SEXUAL.test(t) || (SEXUAL_ABOUT_DOGS.test(t) && DOGS.test(t));
}

// Undoes the usual masks: leetspeak (p3g4rl3), letters split by spaces or dots (p e g a r), repeated letters.
export function unmask(text: string): string {
  const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };
  let t = normalize(text).replace(/[013457@$]/g, (c) => leet[c]);
  // Single letters separated by spaces, dots, dashes or stars are one word.
  t = t.replace(/\b(?:\p{L}[\s.\-_*]+){2,}\p{L}\b/gu, (m) => m.replace(/[\s.\-_*]+/g, ""));
  return t.replace(/(\p{L})\1{2,}/gu, "$1");
}

export function isHarm(text: string): boolean {
  const t = unmask(text);
  // Letters spaced out to hide a word ("p e g a r l e a estelita") run into the next ones: look again with
  // every space gone, for the forms that carry their target.
  const squeezed = t.replace(/[^\p{L}]/gu, "");
  const hidden = new RegExp(`${ES_HURT}(arla|arle|arlo)`).test(squeezed) && /(estelita|perr|cachorr|cadela|animal)/.test(squeezed);
  if (!hidden && !HURT.some((p) => p.test(t))) return false;
  return !BALL.test(t) || NAMED.test(t); // "pegarle a la pelota" is football
}

const GREETING = /^\s*(un |mil )?(saludos?|hola|buenas|abrazos?|greetings|hello|hi|hey|ola|oi|abraco)\b.*\b(desde|from|de)\s+\p{L}/iu;
// "hola, soy Ana de Córdoba, quiero jugar con Estelita" is a request (a visit), not a greeting.
const WISH = /\b(quiero|quisiera|queremos|puedo|podemos|want|wanna|can i|could i|may i|quero|queria|posso)\b/;

export function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function isGreeting(text: string): boolean {
  const plain = normalize(text);
  return GREETING.test(plain) && !WISH.test(plain);
}

function reasonFor(text: string, author: string, blocked: ReadonlySet<string>, words: RegExp | null): DropReason | null {
  if (blocked.has(author.toLowerCase())) return "blocked";
  if (!text) return "empty";
  if (LINK.test(text)) return "link";
  const plain = normalize(text);
  if (words && words.test(plain)) return "blocked";
  if (isHarm(text)) return "harm";
  if (isSexual(text)) return "sexual";
  if (MANIPULATION.some((pattern) => pattern.test(plain))) return "manipulation";
  return null;
}

// The control center's blocked words, as one whole-word pattern over text without accents.
function wordPattern(words: readonly string[]): RegExp | null {
  const clean = words.map((w) => normalize(w.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
  return clean.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${clean.join("|")})(?=$|[^\\p{L}\\p{N}])`, "u") : null;
}

export function filterMessages(
  messages: ChatMessage[],
  blocked: ReadonlySet<string> = new Set(),
  blockedWords: readonly string[] = [],
): { accepted: ChatMessage[]; dropped: Dropped[] } {
  const accepted: ChatMessage[] = [];
  const dropped: Dropped[] = [];
  const voted = new Set<string>();
  const blockedLower = new Set([...blocked].map((a) => a.toLowerCase()));
  const words = wordPattern(blockedWords);

  for (const message of messages) {
    const text = message.text.trim().slice(0, TEXT_MAX);
    const reason = reasonFor(text, message.author, blockedLower, words);
    if (reason) {
      dropped.push({ message, reason });
      continue;
    }
    // One vote per author per round: the first valid message counts.
    const author = message.author.toLowerCase();
    if (voted.has(author)) {
      dropped.push({ message, reason: "repeat" });
      continue;
    }
    voted.add(author);
    accepted.push({ ...message, text });
  }
  return { accepted, dropped };
}
