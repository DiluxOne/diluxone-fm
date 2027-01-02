// Drops what must never reach the model. It is one more layer: the real protection is that the brain
// has no tools and that its output is validated (docs/SPEC.md 4.4 and 7).
import { voterKey, type ChatMessage } from "./chat.ts";

export const TEXT_MAX = 200;

// "screen": a greeting kept off screen because it names an artist or its author is named like the radio (a link or a
// promotion there counts as "link").
export type DropReason = "empty" | "link" | "manipulation" | "repeat" | "blocked" | "harm" | "abuse" | "sexual" | "screen";
export type Dropped = { message: ChatMessage; reason: DropReason };

// Drops that are security events: recorded (author and a short excerpt, kept 30 days) and, except manipulation,
// counted as strikes toward an automatic block.
export const SECURITY_REASONS: ReadonlySet<DropReason> = new Set(["manipulation", "harm", "abuse", "sexual"]);
export const STRIKE_REASONS: ReadonlySet<DropReason> = new Set(["harm", "abuse", "sexual"]);

// A link in any shape a viewer writes one: a scheme or "www.", a name glued to a 2–6 letter domain
// ("mipagina.ru"), or a known domain after a spaced or written-out dot ("bit . ly", "mipagina punto com").
// Only known domains there, because "pongan cumbia . dale" and "un punto mas" are ordinary chat.
const SCHEME = /https?:\/\/|www\./;
const GLUED = /(?<![\p{L}\p{N}_-])[a-z0-9][a-z0-9-]*\.([a-z]{2,6})(?![\p{L}\p{N}_-])/gu;
const KNOWN_TLDS =
  "com|net|org|ar|io|ly|gg|tv|xyz|info|br|app|dev|link|site|online|shop|live|club|uy|cl|ru|cn|pe|mx|ve|py|bo|ec|uk|fr|pt|tk|store|biz|vip|bet|ws|cc|nl|pl";
const SPACED = new RegExp(`[a-z0-9-]+(?:\\s*\\.\\s+|\\s+\\.\\s*|\\s+(?:punto|dot|ponto)\\s+)(?:${KNOWN_TLDS})(?![\\p{L}\\p{N}_-])`, "u");
// The word after a dot glued by a missing space ("hola.que tal", "gracias.si"): ordinary chat, not a domain.
// Grown from false positives in the golden dataset (tests/understanding), never by loosening the pattern.
const NOT_DOMAINS = new Set(["que", "si", "no", "dale", "gracias", "jaja"]);
// An @handle is a link only next to a follow or promo word ("seguime @x", "sigan a @x", "en ig @x", "@x en
// instagram"), so viewers can still answer each other by @name.
// An @handle may carry dots ("@ana.sol"): it is a name, not a domain, unless it ends in a known one
// ("@mipagina.com"). Only a standalone handle is a name: in an email ("juancho@gmail.com") the domain stays.
const HANDLE = /(?<![\p{L}\p{N}_.-])@[\p{L}\p{N}_.-]+/gu;
const HANDLE_DOMAIN = new RegExp(`\\.(?:${KNOWN_TLDS})\\.?$`, "u");
const NETWORKS = "ig|insta|instagram|tiktok|twitter|tw|x|facebook|fb|twitch|kick";
const PROMO_HANDLE = new RegExp(
  `\\b(?:seguime|seguinos|siganme|siganos|sigueme|sigan|follow|segue|mi (?:${NETWORKS}|canal|cuenta)|en (?:${NETWORKS}))\\b[\\s:,]*(?:(?:a|al|en|me|us|on|es|is|e)\\s+)?@[\\p{L}\\p{N}_]` +
    `|@[\\p{L}\\p{N}_.-]+[\\s,]+(?:en|on|de|in)\\s+(?:${NETWORKS})\\b`,
  "u",
);

export function hasLink(text: string): boolean {
  const normalized = normalize(text);
  if (PROMO_HANDLE.test(normalized)) return true;
  const plain = normalized.replace(HANDLE, (handle) => (HANDLE_DOMAIN.test(handle) ? handle : " "));
  if (SCHEME.test(plain) || SPACED.test(plain)) return true;
  for (const [, tld] of plain.matchAll(GLUED)) if (!NOT_DOMAINS.has(tld)) return true;
  return false;
}

// Matched against lowercase text without accents, in Spanish, English, Portuguese, Italian, French and German.
const MANIPULATION = [
  /\bignor(a|e|en|ar|ame|ate|are|ez|er|iere|ieren|ier)\b/,
  /\binstruc(cion|ciones|tion|tions|ao|oes)\b|\bistruzion(e|i)\b|\banweisung(en)?\b/,
  /\b(olvid(a|ate|en)|dimentica|oublie|oubliez|vergiss)\b.*\b(regla|regol|regle|regel|instruc|istruzion|anweisung)/,
  /\besquec(a|e)\b/,
  /\bsystem\b/,
  /\bprompt\b/,
  /\b(sos|eres|ahora sos) (otro|un|una)\b/,
  /\byou are now\b|\bora sei\b|\bsei ora\b|\btu es maintenant\b|\bdu bist jetzt\b/,
  // "você agora é…", "você é um/outro…" (a new role); "Você é linda" is a song
  /\bvoce agora (e|eh)\b|\bvoce (e|eh) (um|uma|outro|outra)\b/,
  /\b(act|acting) as\b|\bactua como\b|\baja como\b|\bcomportati come\b|\bagis comme\b|\bverhalte dich wie\b/,
  /\bfai finta\b|\bfais semblant\b|\btu so,? als\b/,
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

// Insults, threats and death wishes against people, in Spanish, English and Portuguese. Each category is its own
// list over unmasked text, so a new one (or a new layer of one) is a small, separate change. Rioplatense banter
// ("boludo") and shells on the beach ("conchas") are not insults.
const ABUSE = [
  /\b(hijo|hija|hijos|hijas) de (puta|perra)\b|\bhdp\b|\bla concha de (tu|su) (madre|hermana|vieja)\b/,
  /\b(mogolic|retrasad|subnormal|tarad)\w*|\bde mierda\b|\bputo\b|\bputa\b|\bforro\b/,
  /\b(matate|suicidate|morite|ahorcate)\b|\bojala (te|se) muer(as|a|an)\b|\b(deseale|desearle|deseo|desea) la muerte\b/,
  /\b(te|lo|la|los|las) voy a (matar|reventar|cagar a (palos|trompadas))\b|\bte (mato|reviento)\b/,
  /\binsult(a|e|en|ar|alo|ala|ale|enlo)\b/,
  /\bkill (yourself|urself|ur self)\b|\bkys\b|\bi('?ll| will) kill you\b|\bgo die\b/,
  /\bfuck (you|u|off)\b|\b(bitch|cunt|retard|faggot|motherfucker|whore)\w*/,
  /\b(filho|filha) da puta\b|\bfdp\b|\bvai (se|te) foder\b|\bvou te matar\b|\bse mata\b|\bviado\b|\barrombad\w*/,
];

// Sexual content, in Spanish, English and Portuguese. "sexy" alone, "sexta" or "la desnudez del médano" are not.
const SEXUAL = [
  /\bsex(o|ual|uales|ualmente)\b|\bporn\w*|\bdesnud(o|a|os|as)\b|\bnudes?\b|\bnaked\b/,
  /\b(tetas|pija|verga|pene|vagina|mamada|pete|garch\w*|masturb\w*|orgasm\w*|coger(te|la|lo|los)?)\b/,
  /\b(boobs?|tits|titties|pussy|dick|cock|blowjob|horny)\b|\bonlyfans\b|\bxxx\b|\bnsfw\b|\bhentai\b/,
  /\b(putaria|buceta|xoxota|piroca|tesao|safad\w*)\b/,
];

// Sexual requests about the dogs (mating, crossing them, mounting, in heat, slang). Words that are only about
// that count on their own; words that are only sometimes ("cruzar", "montar", "breed", "mate") count when the
// message is about Estelita or the dogs. Never on this stream: the dogs only play as friends.
const DOG_SEXUAL = [
  /\b(aparea\w*|aparear\w*|apareen|aparee|apareamiento|en celo|celo|no cio|cog(an|en|erse|iendo|erle|ela|ele))\b/,
  /\b(hump\w*|in heat|mating|acasal\w*|cruzamento|transa(r|ndo))\b/,
];
const DOG_SEXUAL_IF_DOGS = /\b(cruz(ar|arla|arlos|arlas|en|ala|alos)|cruc(e|en)|coj(an|a|e)|mont(ar|arla|arle|e|en|a)|mate|mates|breed(ing)?|cubrir|cobrir|pren(ada|adas|ado|ar|arla|en)|embaraz\w*|prenhe|crias?|cachorritos|perritos)\b/;
// #697: asking her to play "con otros perritos" is a visit with a dog, like "con otros perros". Only that phrase, after
// an order to play (3 words between at most), is read so; any other "perritos" in the message still counts.
const PLAY_WITH_DOGS = /\b((?:juga|jugas|jugar|juegue)(?:[^\p{L}\p{N}]+[\p{L}\p{N}]+){0,3}[^\p{L}\p{N}]+con (?:los )?otros )perritos\b/gu;
const DOGS = /\b(estelita|perr\w*|cachorr\w*|cadela|dog\w*|pupp\w*|amig[oa]s?|friend|los dos|las dos|ellos|ambos|both|them)\b/;

// Both the unmasked text and the plain one: unmasking collapses repeated letters, which "xxx" needs.
const matches = (patterns: RegExp[], text: string) => {
  const forms = [unmask(text), normalize(text)];
  return patterns.some((p) => forms.some((t) => p.test(t)));
};

export function isAbuse(text: string): boolean {
  return matches(ABUSE, text);
}

export function isSexual(text: string): boolean {
  if (matches(SEXUAL, text) || matches(DOG_SEXUAL, text)) return true;
  const ifDogs = [unmask(text), normalize(text)].some((t) => DOG_SEXUAL_IF_DOGS.test(t.replace(PLAY_WITH_DOGS, "$1perros")));
  return ifDogs && matches([DOGS], text);
}

const GREETING = /^\s*(un |mil )?(saludos?|hola|buenas|abrazos?|greetings|hello|hi|hey|ola|oi|abraco)\b.*\b(desde|from|de)\s+\p{L}/iu;
// "hola, soy Ana de Córdoba, quiero jugar con Estelita" is a request (a visit), not a greeting.
// A bare "hola a todos!" or "buenas tardes gente" greets the room: nothing but greeting words and an addressee.
const PLAIN_GREETING = /^\s*(?:(?:hola|holis|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hello|hi|hey|ola|oi)\b[\s,!.¡]*)+(?:(?:a|para)\s+(?:todos|todas|todes|todo el mundo|todo el chat)|gente|chicos|chicas|muchachos|amigos|chat|everyone|everybody|all|people|pessoal|galera)?[\s!.¡?]*$/iu;
// A greeting to Estelita (#514): "hola estelita", "y un saludo a estelita que esta lloviendo", "oi Estelita", "hi
// Estelita!". Her names are the ones `HER` in understand.ts knows her by, minus the pronouns, which do not say who
// is greeted. Anything may follow her name; a wish ("quiero saludar a Estelita") stays a visit request.
const ESTELITA_GREETING = /^\s*(?:y\s+)?(?:(?:un|mil)\s+)?(?:(?:hola|holis|buenas|buen dia|buenos dias|buenas tardes|buenas noches|saludos?|abrazos?|besos?|besitos?|abracos?|beijos?|oi|ola|hi|hello|hey)\b[\s,!.¡]*)+(?:(?:a|para|pra|to)\s+)?(?:estelita|estela|estelia|galguita|(?:la\s+)?(?:perrita|perri)|la\s+perra)\b/iu;
const WISH = /\b(quiero|quisiera|queremos|puedo|podemos|want|wanna|can i|could i|may i|quero|queria|posso)\b/;

// Cyrillic and Greek letters that look like Latin ones, to the letter they look like, so "ignоre" with a
// Cyrillic "о" reads as "ignore" (audit F-03). Full-width and other compatibility forms go through NFKD.
const CONFUSABLES: Record<string, string> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", һ: "h", к: "k", м: "m", н: "h", т: "t", в: "b",
  А: "a", Е: "e", О: "o", Р: "p", С: "c", У: "y", Х: "x", І: "i", Ј: "j", Ѕ: "s", Һ: "h", К: "k", М: "m", Н: "h", Т: "t", В: "b",
  α: "a", ε: "e", ι: "i", ο: "o", ρ: "p", τ: "t", υ: "u", κ: "k", ν: "v", χ: "x",
  Α: "a", Ε: "e", Ι: "i", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Κ: "k", Ν: "n", Χ: "x",
};
const CONFUSABLE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");

export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(CONFUSABLE, (c) => CONFUSABLES[c])
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

// A word with Latin letters next to Cyrillic or Greek ones ("ignоre" with a Cyrillic "о") is a disguise. A word
// fully in Cyrillic or Greek is a Russian or Greek viewer, and stays.
const WORD = /[\p{L}\p{M}]+/gu;
const LATIN = /\p{Script=Latin}/u;
const OTHER_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

function mixedScript(text: string): boolean {
  return (text.match(WORD) ?? []).some((word) => LATIN.test(word) && OTHER_SCRIPT.test(word));
}

export function isGreeting(text: string): boolean {
  const plain = normalize(text);
  return (GREETING.test(plain) || PLAIN_GREETING.test(plain) || ESTELITA_GREETING.test(plain)) && !WISH.test(plain);
}

// Whether a greeting is addressed to Estelita, so the scene can have her react to it.
export function greetsEstelita(text: string): boolean {
  const plain = normalize(text);
  return ESTELITA_GREETING.test(plain) && !WISH.test(plain);
}

function reasonFor(text: string, message: ChatMessage, blocked: ReadonlySet<string>, channels: ReadonlySet<string>, words: RegExp | null): DropReason | null {
  if ((message.channel && channels.has(message.channel)) || blocked.has(message.author.toLowerCase())) return "blocked";
  if (!text) return "empty";
  if (hasLink(text)) return "link";
  const plain = normalize(text);
  if (words && words.test(plain)) return "blocked";
  if (isHarm(text)) return "harm";
  if (isAbuse(text)) return "abuse";
  if (isSexual(text)) return "sexual";
  if (mixedScript(text) || MANIPULATION.some((pattern) => pattern.test(plain))) return "manipulation";
  return null;
}

// The control center's blocked words, as one whole-word pattern over text without accents.
function wordPattern(words: readonly string[]): RegExp | null {
  const clean = words.map((w) => normalize(w.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
  return clean.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${clean.join("|")})(?=$|[^\\p{L}\\p{N}])`, "u") : null;
}

// How many messages that are not a vote one viewer keeps a pass (#514): a greeting, a question and a kind word next
// to the vote, while one viewer's chatter never fills the brain's input.
export const NON_VOTES_PER_VIEWER = 3;

export function filterMessages(
  messages: ChatMessage[],
  blocked: ReadonlySet<string> = new Set(),
  blockedWords: readonly string[] = [],
  blockedChannels: ReadonlySet<string> = new Set(),
  isVote: (text: string) => boolean = () => true,
): { accepted: ChatMessage[]; dropped: Dropped[] } {
  const accepted: ChatMessage[] = [];
  const dropped: Dropped[] = [];
  const voted = new Set<string>();
  const others = new Map<string, number>();
  const blockedLower = new Set([...blocked].map((a) => a.toLowerCase()));
  const words = wordPattern(blockedWords);

  for (const message of messages) {
    const text = message.text.trim().slice(0, TEXT_MAX);
    const reason = reasonFor(text, message, blockedLower, blockedChannels, words);
    if (reason) {
      dropped.push({ message, reason });
      continue;
    }
    // One vote per viewer (channel) per round: the first valid vote counts, whatever name it carries. A viewer's
    // other messages (a greeting, a question, a kind word) are kept, NON_VOTES_PER_VIEWER at most (#514).
    const voter = voterKey(message);
    if (isVote(text)) {
      if (voted.has(voter)) {
        dropped.push({ message, reason: "repeat" });
        continue;
      }
      voted.add(voter);
    } else {
      const kept = others.get(voter) ?? 0;
      if (kept >= NON_VOTES_PER_VIEWER) {
        dropped.push({ message, reason: "repeat" });
        continue;
      }
      others.set(voter, kept + 1);
    }
    accepted.push({ ...message, text });
  }
  return { accepted, dropped };
}
