// The pre-classifier: what a chat message asks for, read deterministically before the brain sees it. Fuzzy
// matching over text without accents, with repeated letters collapsed, emojis read as words and slang in
// Spanish (Rioplatense and Uruguayan), English and Portuguese: genres and vibes, artists and song titles, tempo,
// waves, Estelita's states, the time of day, visits with a name and a look, greetings, questions, and what must be
// dropped. Its interpretation travels to the brain as hints with a confidence; the brain decides. If the brain
// fails, the top interpretations can drive a fallback round. Measured by `npm run eval:understanding`.
import { genreFor, loadArtists, type ArtistProfile } from "./artists.ts";
import { hasLink, isGreeting, isHarm, normalize } from "./filter.ts";

export type Intent = "music" | "scene" | "visit" | "greeting" | "question" | "chatter" | "drop";
export type Direction = "up" | "down";
export type VisitKind = "greet" | "play" | "treat" | "pet";
export type Look = Partial<{ hair: string; hair_length: string; hat: string; glasses: boolean; beard: boolean; top_color: string; bottom_color: string; build: string; age: string; gender: string }>;

export type Understanding = {
  intents: Intent[];
  music?: { genre?: string; style?: string; vibe?: string; bpm?: Direction };
  artist?: string;
  offCatalog?: string; // what they asked for outside the catalog ("rock")
  scene?: { waves?: Direction; estelita?: string; time_of_day?: string };
  visit?: { kind: VisitKind; name?: string; look?: Look };
  drop?: "harm" | "sexual" | "manipulation" | "link" | "abuse";
  confidence: number; // 0..1, the weakest match that made the interpretation
  hints: string[]; // compact, for the brain
};

// A busy chat repeats itself ("cumbia!!" a hundred times): each text is read once. Callers don't mutate it.
const READ = new Map<string, Understanding>();
const READ_MAX = 5000;

// ---- text ---------------------------------------------------------------------------------------------------

const EMOJI: [RegExp, string][] = [
  [/🌊/gu, " olas "],
  [/[😴💤🛌]/gu, " a dormir "],
  [/🌙|🌛|🌜|🌚/gu, " de noche "],
  [/🌅|🌇|🌄/gu, " atardecer "],
  [/☀️?|🌞/gu, " de dia "],
  [/[💃🕺🥳🎉]/gu, " para bailar "],
  [/🏃/gu, " que corra "],
  [/🎾|⚽/gu, " pelota "],
  [/🦴|🍪/gu, " premio "],
  [/🎷|🎺/gu, " jazz "],
  [/🐢/gu, " mas lento "],
  [/🐇|⚡/gu, " mas rapido "],
];

const SHORT: [RegExp, string][] = [
  [/\bq\b/g, "que"],
  [/\bk\b/g, "que"],
  [/\bxq\b|\bpq\b|\bporq\b/g, "porque"],
  [/\bx\b/g, "por"],
  [/\bpls\b|\bplis\b|\bplz\b|\bporfis\b|\bporfa\b|\bxfa\b|\bxfavor\b/g, " "],
  [/\bpa'?\b/g, "para"],
  [/\bmasss?\b/g, "mas"],
  [/\bmaiss?\b/g, "mais"],
  [/\bto\b(?= (bailar|dance))/g, "to"],
];

// Lowercase, no accents, emojis as words, abbreviations expanded, letters repeated 3+ times collapsed.
export function prep(text: string): string {
  let t = text;
  for (const [re, w] of EMOJI) t = t.replace(re, w);
  t = normalize(t).replace(/(\p{L})\1{2,}/gu, "$1");
  t = t.replace(/[^\p{L}\p{N}?'\s-]+/gu, " ").replace(/[-_]/g, " ");
  for (const [re, w] of SHORT) t = t.replace(re, w);
  return t.replace(/\s+/g, " ").trim();
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
    }
  }
  return dp[a.length][b.length];
}

// Everyday words one edit away from a music word ("perro" from "perreo", "tengo" from "tango"): they are themselves,
// never a typo of it, or talking about a dog would vote for reggaetón (#689). Real typos ("pereo") still count.
const NEVER_A_TYPO = new Set(["perro", "perra", "perros", "perras", "perrito", "perrita", "perritos", "perritas", "tengo"]);

// One word against a lexicon word: exact, a stem ("duerm*"), or a typo (one edit from 5 letters, two from 9).
function wordMatch(word: string, entry: string): number {
  if (word[0] !== entry[0]) return 0; // a typo keeps the first letter
  if (entry.endsWith("*")) {
    const stem = entry.slice(0, -1);
    if (word.startsWith(stem)) return 1;
    if (NEVER_A_TYPO.has(word)) return 0;
    return stem.length >= 5 && word.length >= stem.length && distance(word.slice(0, stem.length), stem) <= 1 ? 0.8 : 0;
  }
  if (word === entry) return 1;
  if (NEVER_A_TYPO.has(word)) return 0;
  if (entry.length >= 6 && Math.abs(word.length - entry.length) <= 1 && distance(word, entry) <= 1) return 0.85;
  if (entry.length >= 9 && Math.abs(word.length - entry.length) <= 2 && distance(word, entry) <= 2) return 0.75;
  return 0;
}

type Hit = { at: number; end: number; score: number };

// Where a phrase of the lexicon appears in the words, with the score of its weakest word.
const SPLIT = new Map<string, string[]>();
function find(words: string[], phrase: string): Hit | null {
  let parts = SPLIT.get(phrase);
  if (!parts) SPLIT.set(phrase, (parts = phrase.split(" ")));
  let best: Hit | null = null;
  for (let i = 0; i + parts.length <= words.length; i++) {
    let score = 1;
    for (let k = 0; k < parts.length && score > 0; k++) score = Math.min(score, wordMatch(words[i + k], parts[k]));
    if (score > 0 && (!best || score > best.score)) best = { at: i, end: i + parts.length, score };
  }
  return best;
}

function first<T>(words: string[], table: [T, string[]][]): { value: T; hit: Hit } | null {
  let best: { value: T; hit: Hit; len: number } | null = null;
  for (const [value, phrases] of table) {
    for (const phrase of phrases) {
      const hit = find(words, phrase);
      if (!hit) continue;
      const len = phrase.split(" ").length;
      // Longer phrases win ("menos olas" over "olas"), then the better score.
      if (!best || len > best.len || (len === best.len && hit.score > best.hit.score)) best = { value, hit, len };
    }
  }
  return best && { value: best.value, hit: best.hit };
}

// ---- lexicon ------------------------------------------------------------------------------------------------

const GENRES: [string, string[]][] = [
  ["cumbia", ["cumbia*", "cumbion", "tropical", "tropi", "cumbiambera", "cumbiancha", "cumbia pop", "cumbia romantica", "cumbia andina"]],
  ["reggae", ["reggae", "rege", "regue", "reggea", "regae", "reggie", "ska", "dub", "rastafari", "raggae"]],
  ["bossa", ["bossa nova", "bossa", "bosa", "bosanova", "bossanova", "bosa nova", "samba"]],
  ["lofi", ["lofi*", "lo fi", "low fi", "lowfi", "chillhop", "beats para estudiar", "beats para laburar", "lofi beats"]],
  ["electronic", ["musica electronica", "electronica", "electronico", "electro*", "house", "techno", "tecno", "edm", "dance", "trance", "eletronica", "eletronico", "electronic"]],
  ["jazz", ["jazz*", "jaz", "yaz", "yazz", "swing", "bebop", "blues"]],
  ["rock", ["rock*", "rok", "rock nacional", "rocanrol", "rock and roll", "rock n roll", "roquero", "roquera", "roqueros"]],
  ["pop", ["pop", "popero", "popera", "poperos", "popcito", "pop latino", "pop rock", "synth pop", "pop electronico", "musica pop", "pop en espanol"]],
  ["cuarteto", ["cuarteto*", "cuartetazo", "cuartetero", "cuartetera", "tunga tunga"]],
  ["chacarera", ["chacarera*", "chaca", "folklore*", "folclore*", "folclor", "folklor", "folk", "malambo"]],
  ["zamba", ["zamba*", "zambita"]],
  // The library-only genres (#575): played only from recorded tracks. "reggaeton" never reads as reggae: a typo needs
  // the word's length, and the longer exact word wins.
  ["reggaeton", ["reggaeton", "regueton", "reggaetonero", "reguetonero"]],
  ["bachata", ["bachata", "bachatita"]],
  ["salsa", ["salsa", "salsa brava", "salsita"]],
  ["disco", ["musica disco", "disco de los 80", "disco de los ochenta", "disco ochentosa", "disco music", "disco"]],
];
// The genre words that are also everyday words (salsa, the food; disco, a record or a nightclub): alone they ask for
// music only as the whole message, next to a vibe or music words, or with a wish, as STYLE_ORIGIN does. "música
// disco" and "disco de los 80" ask for it anywhere.
const AMBIGUOUS_GENRE = new Set(["salsa", "disco"]);

// A genre's styles (presets/genres/index.json `styles`), read after the genre: "cumbia villera", "cumbia pop". The
// first one is what the genre alone means ("cumbia" is clásica).
export const STYLES: Record<string, [string, string[]][]> = {
  cumbia: [
    ["clasica", ["clasica", "clasico", "de las clasicas", "tradicional"]],
    ["villera", ["villera", "villerita", "villeras"]],
    ["pop", ["cumbia pop", "pop", "romantica", "romanticas", "romantico", "cumbia romantica"]],
    ["santafesina", ["santafesina", "santafecina", "santafesinas", "de santa fe"]],
    ["peruana", ["peruana", "chicha", "cumbia andina", "andina", "peruanas"]],
    ["colombiana", ["colombiana", "vallenata", "cumbia de colombia", "de colombia", "colombianas"]],
  ],
};
// The style words that ask for their genre on their own ("santafesina!", "chicha"), matched exactly: "chica" is
// not "chicha" and "pop" stays the genre pop.
const STYLE_ALONE: [{ genre: string; style: string }, string[]][] = [
  [{ genre: "cumbia", style: "villera" }, ["villera", "villerita"]],
  [{ genre: "cumbia", style: "santafesina" }, ["santafesina", "santafecina"]],
  [{ genre: "cumbia", style: "peruana" }, ["peruana", "chicha"]],
  [{ genre: "cumbia", style: "colombiana" }, ["colombiana", "vallenata"]],
];
// The ones that also say where someone is from ("soy peruana", "una santafesina más"): they ask for music only as
// the whole message or next to music words; "chicha" and "vallenata" are music anywhere.
const STYLE_ORIGIN = new Set(["villera", "villerita", "santafesina", "santafecina", "peruana", "colombiana"]);

// The style a genre's words ask for: a long word may take a typo, a short one ("chicha", "pop") only exactly.
function styleIn(words: string[], genre: string): string | undefined {
  const table = STYLES[genre];
  if (!table) return undefined;
  const hit = first(words, table.map(([style, phrases]) => [style, phrases.filter((p) => p !== genre)] as [string, string[]]));
  if (hit && (hit.hit.score === 1 || words.slice(hit.hit.at, hit.hit.end).join(" ").length >= 8)) return hit.value;
  return undefined;
}

// Outside the catalog: the closest of ours (the prompt's rule), and the word for the reply.
// Styles we don't play, by research genre id: the genre we play for each comes from scene/genres.js (stand-ins,
// mapsTo, fallbacks); the vibe is the DJ's usual pick for it.
const OFF_STYLES: [string, string, string[]][] = [
  ["rock_barrial", "upbeat", ["metal", "heavy", "heavy metal", "hard rock", "punk", "grunge", "rock chabon", "rock barrial"]],
  ["chamame", "upbeat", ["chamame"]],
  ["tango", "night", ["tango*"]],
  ["milonga", "night", ["milonga"]],
  ["trap_argentino", "upbeat", ["trap"]],
  ["reggaeton", "upbeat", ["perreo", "funk carioca", "funk"]],
  ["rkt", "upbeat", ["rkt"]],
  ["hip_hop_argentino", "chill", ["hip hop", "rap", "freestyle", "trap argentino"]],
  ["merengue", "upbeat", ["merengue"]],
  ["candombe", "upbeat", ["candombe"]],
  ["murga_uruguaya", "upbeat", ["murga"]],
];
type Off = { style: string; genre: string; vibe: string };
const OFF_CATALOG: [Off, string[]][] = OFF_STYLES.flatMap(([style, vibe, words]) => {
  const genre = genreFor(style);
  return genre ? [[{ style, genre, vibe }, words] as [Off, string[]]] : [];
});

const VIBES: [string, string[]][] = [
  ["night", ["de noche", "nocturn*", "oscur*", "para dormir", "dark", "de madrugada", "para la noche", "night vibes", "noite"]],
  ["upbeat", ["arriba", "movid*", "con onda", "para bailar", "bailable", "fiesta", "fiester*", "energia", "energetic*", "alegre", "a full", "con pila", "upbeat", "party", "animad*", "agitad*", "agite", "que se mueva", "prendid*", "bailar", "festa", "levantar", "levante", "power"]],
  ["chill", ["tranqui*", "relaj*", "relax*", "suave*", "calm*", "chill", "chil", "soft", "para estudiar", "para laburar", "para trabajar", "para leer", "de fondo", "tranquil*", "calmo"]],
];

const TEMPO: [Direction, string[]][] = [
  ["up", ["mas rapido", "mas rapida", "rapido", "rapidito", "acelera*", "subi el ritmo", "subile el ritmo", "subile", "mas ritmo", "faster", "mais rapido", "mas velocidad", "pisale", "mas bpm", "speed up", "mais rapida", "aceleren"]],
  ["down", ["mas lento", "mas lenta", "lento", "lenta", "bajale un cambio", "bajale", "baja un cambio", "bajen un cambio", "despacio", "mas despacio", "slower", "slow down", "mais devagar", "devagar", "menos bpm", "baja el ritmo", "bajen el ritmo", "bajale el ritmo", "mais lento", "frena*"]],
];

const WAVES: [Direction, string[]][] = [
  ["down", ["menos olas", "mar calmo", "mar tranqui", "mar tranquilo", "sin olas", "calmen el mar", "calma el mar", "calm sea", "calm the sea", "menos ondas", "mar planchado", "mar quieto", "less waves", "smaller waves", "olas chicas", "olitas", "olas tranquilas", "mar calmado", "menos oleaje", "mar en calma", "mar mais calmo", "ondas menores"]],
  ["up", ["mas olas", "olas grandes", "mas oleaje", "olon*", "olaza*", "oleaje", "mar picado", "bigger waves", "more waves", "big waves", "mais ondas", "ondas grandes", "ondas maiores", "que haya olas", "tsunami", "olas", "waves", "ondas", "ola"]],
];

const ESTELITA: [string, string[]][] = [
  ["watching_sea", ["mire el mar", "mira el mar", "mirar el mar", "mirando el mar", "watch the sea", "look at the sea", "olhe o mar", "olhar o mar", "que mire", "mirar las olas", "mire las olas", "contemple"]],
  ["chasing_foam", ["persig*", "espuma", "que corra", "corra", "correr", "corre", "corran", "run", "zoomies", "foam", "corre estelita", "corrida", "que juegue con la espuma", "correria", "corrir"]],
  ["sleeping", ["que duerma", "duerm*", "a dormir", "dormi*", "siesta", "a mimir", "mimir", "nap", "sleep*", "descans*", "dorme", "dormir", "nanai", "que se acueste", "a la cucha"]],
  ["sitting", ["que se siente", "siente", "sentate", "sentada", "sentar*", "sit", "sienta", "senta", "sente"]],
  ["trotting", ["pasee", "pasear", "paseo", "paseito", "trote", "trotar", "trot*", "camine", "caminar", "camina", "de paseo", "walk", "passear", "passeio", "una vuelta", "que de una vuelta"]],
];

const TIMES: [string, string[]][] = [
  ["auto", ["hora real", "hora de verdad", "hora posta", "la hora real", "real time"]],
  ["dusk", ["atardecer", "puesta de sol", "puesta del sol", "sunset", "por do sol", "tardecita", "golden hour", "ocaso", "entardecer"]],
  ["night", ["que se haga de noche", "hacelo de noche", "hagan de noche", "modo noche", "pongan la noche", "que sea de noche", "noche", "nighttime", "make it night", "de noche", "noite", "anochecer"]],
  ["day", ["que sea de dia", "de dia", "pongan de dia", "mediodia", "solcito", "que salga el sol", "daytime", "make it day", "de dia porfa", "dia"]],
];

const VISITS: [VisitKind, string[]][] = [
  ["treat", ["darle de comer", "de comer", "premio*", "galletit*", "galleta*", "hueso*", "comida", "treat", "snack", "petisco", "biscoito", "golosina", "algo rico", "comidita", "un premio"]],
  ["play", ["jugar*", "juguemos", "jugamos", "pelota", "pelotita", "frisbee", "play", "brincar", "jogar", "palito", "tirarle"]],
  ["pet", ["mimos", "mimitos", "mimo", "acarici*", "rasc*", "la panza", "pancita", "pet her", "pet", "carinho", "cosquillas", "hacerle mimos", "abrazarla", "abrazar*"]],
  ["greet", ["saludar*", "conocerla", "conocer*", "say hi", "greet*", "cumprimentar", "ir a verla", "verla", "pasar a saludar", "visitarla", "visitar*", "meet her", "conhecer"]],
];
const WISH = /\b(quiero|quisiera|queremos|quiere|puedo|podemos|podria|me dejan|dejame|dejenme|vengo a|voy a|paso a|le doy|le traigo|le llevo|te traigo|want|wanna|can i|could i|may i|let me|i'?d like|quero|queria|posso|vou|deixa eu)\b/;
const HER = /\b(estelita|estelia|estela|la perr\w*|perrit\w*|perri|ella|her|ela|the dog|la galga|galguita|a cachorr\w*)\b/;

// #619: how people ask her to play with no wish. The forms that speak to her ("juguemos", "ponete a jugar", "que
// juegue", "vamos a jugar") are enough; "jugás" needs her name; throwing or fetching needs a ball word ("te tiro la
// pelota", "yo te la tiro", "tirale la pelota", "buscá la pelota"). A third person ("jugó", "juega") never is one.
// #630: in this chat an order to play is for her, so "jugá", "andá a jugar", "salí a jugar" and "que salga a jugar"
// need no name; naming a game ("jugá al fútbol") or inviting the viewer ("jugá conmigo") is no order to her.
const PLAY_SPOKEN = /\b(juguemos|vamos a jugar|ponete a jugar|que juegue)\b/;
const PLAY_ORDER = /\b(juga|andate a jugar|anda a jugar|sali a jugar|que salga a jugar)\b/;
const NOT_AN_ORDER = /\b(juga al|conmigo)\b/;
const PLAY_NAMED = /\b(juga|jugas)\b/;
const PLAY_BALL = /\b(te (la )?tiro|tirale|tirasela|tiraselo|busca|buscala|traela|trae)\b/;
const BALL = /\b(pelota|pelotita|bola|bolita|palito)\b/;
const HER_NAME = /\b(estelita|estela|estelia)\b/;
// Takes the text as prep() leaves it.
export function asksToPlay(t: string): boolean {
  if (/\bespuma\b/.test(t)) return false; // "que juegue con la espuma" is chasing the foam
  return PLAY_SPOKEN.test(t) || (PLAY_ORDER.test(t) && !NOT_AN_ORDER.test(t)) || (PLAY_NAMED.test(t) && HER_NAME.test(t)) || (PLAY_BALL.test(t) && BALL.test(t));
}

// #630: an order to move said to her takes her for a trot: "movete", or "que se mueva" alone or with filler words
// only ("dale", "un rato", "porfa", her name); next to the music ("que se mueva esto", a genre, "pongan algo que se
// mueva") it is the music's vibe alone.
const MOVE_FILLER = new Set(["dale", "porfa", "plis", "please", "pls", "por", "favor", "un", "rato", "ya", "che", "vamos", "bueno", "estelita", "estela", "estelia", "perri", "perrita"]);
function ordersToMove(t: string, hasGenre: boolean, musicContext: boolean): boolean {
  if (hasGenre || musicContext || /\besto\b/.test(t)) return false;
  if (/\bmovete\b/.test(t)) return true;
  const m = /\bque se mueva\b/.exec(t);
  if (!m) return false;
  const around = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`.split(" ").filter((w) => /\p{L}/u.test(w));
  return around.every((w) => MOVE_FILLER.has(w));
}

const LOOK_WORDS: [keyof Look, string | boolean, string[]][] = [
  ["hair", "black", ["morocho", "morocha", "morochito", "pelo negro", "black hair", "moreno", "morena", "cabelo preto", "pelinegro", "pelinegra"]],
  ["hair", "blond", ["rubio", "rubia", "rubiecito", "blond", "blonde", "loiro", "loira", "pelo rubio"]],
  ["hair", "red", ["pelirrojo", "pelirroja", "colorado", "colorada", "colorao", "redhead", "ruivo", "ruiva", "pelo rojo"]],
  ["hair", "brown", ["castano", "castana", "pelo castano", "brown hair", "castanho", "castanha"]],
  ["hair", "grey", ["canoso", "canosa", "con canas", "de canas", "canitas", "pelo gris", "grey hair", "gray hair", "grisaceo"]],
  ["hair", "white", ["pelo blanco", "white hair", "cabelo branco"]],
  ["hair", "bald", ["pelado", "pelada", "calvo", "calva", "bald", "careca", "pelon"]],
  ["hair_length", "long", ["pelo largo", "melena", "long hair", "cabelo comprido", "pelilargo"]],
  ["hair_length", "short", ["pelo corto", "short hair", "rapado", "cabelo curto"]],
  ["hat", "cap", ["gorra", "gorrita", "cap", "bone", "visera"]],
  ["hat", "straw", ["sombrero de paja", "sombrero", "straw hat", "chapeu de palha", "chapeu"]],
  ["hat", "beanie", ["gorro de lana", "gorrito", "gorro", "beanie", "touca"]],
  ["glasses", true, ["anteojos", "lentes", "gafas", "glasses", "oculos", "anteojitos"]],
  ["beard", true, ["barba", "barbudo", "beard", "bearded", "barbita"]],
  ["build", "slim", ["flaco", "flaca", "flaquito", "flaquita", "slim", "skinny", "magro", "magra"]],
  ["build", "wide", ["gordo", "gorda", "gordito", "gordita", "grandote", "robusto", "chubby", "big guy", "gordinho"]],
  ["age", "older", ["abuelo", "abuela", "viejo", "vieja", "jubilado", "jubilada", "veterano", "veterana", "old", "senior", "idoso", "vovo", "vovô", "grandpa", "grandma", "senor", "senora", "senhor", "senhora", "old man", "old lady"]],
  ["age", "young", ["pibe", "piba", "joven", "chico", "chica", "nene", "nena", "kid", "young", "teen", "menino", "menina", "guri", "gurisa"]],
  // Who they are, when they say it ("una señora", "un pibe", "morocha", "a guy"): wins over the name's guess.
  ["gender", "female", ["mujer", "senora", "chica", "piba", "nena", "mina", "abuela", "vieja", "jubilada", "morocha", "rubia", "colorada", "pelirroja", "canosa", "pelada", "flaca", "gorda", "gordita", "flaquita", "woman", "lady", "girl", "grandma", "senhora", "menina", "moca", "loira", "morena", "ruiva"]],
  ["gender", "male", ["hombre", "senor", "chico", "pibe", "nene", "abuelo", "viejo", "jubilado", "morocho", "rubio", "colorado", "pelirrojo", "canoso", "pelado", "flaco", "gordo", "gordito", "flaquito", "barbudo", "grandote", "man", "guy", "boy", "grandpa", "senhor", "menino", "loiro", "moreno", "ruivo"]],
];
const COLORS: [string, string[]][] = [
  ["red", ["roja", "rojo", "red", "vermelha", "vermelho", "colorada"]],
  ["orange", ["naranja", "orange", "laranja"]],
  ["yellow", ["amarilla", "amarillo", "yellow", "amarela", "amarelo"]],
  ["green", ["verde", "green"]],
  ["light_blue", ["celeste", "light blue", "azul clarito", "azul claro"]],
  ["blue", ["azul", "blue"]],
  ["purple", ["violeta", "morada", "morado", "purple", "roxa", "roxo", "lila"]],
  ["pink", ["rosa", "rosada", "rosado", "pink"]],
  ["white", ["blanca", "blanco", "white", "branca", "branco"]],
  ["black", ["negra", "negro", "black", "preta", "preto"]],
  ["grey", ["gris", "grey", "gray", "cinza"]],
  ["brown", ["marron", "brown", "marrom"]],
];
const TOPS = ["remera", "camiseta", "buzo", "campera", "camisa", "musculosa", "shirt", "t shirt", "tshirt", "hoodie", "jacket", "camisa", "blusa", "top", "sueter"];
const BOTTOMS = ["pantalon", "pantalones", "short", "shorts", "jean", "jeans", "bermuda", "pollera", "falda", "pants", "trousers", "calca", "saia", "bermudas"];

const SEXUAL = /\b(apare\w*|cruz(ar|en|ala|arla)\w*|mont(ar|ala|arla|ando|en|enla)\b|(la|lo) monte\b|coj(an|er|e|ela|erla|iendo)\b|en celo|cog(er|e|ela|erla|iendo)\w*|garch\w*|sex\w*|porn\w*|desnud\w*|nud(e|es|a)\b|breed\w*|mate them|mating|hump\w*|acasal\w*|transa\w*|tetas|pij\w*|poronga|chot\w*|verga)\b/;
const ABUSE = /\b(matate|te voy a matar|ojala te mueras|ojala se mueran|muerte a|morite|suicidate|kill yourself|kys|te mato|vou te matar|se mata)\b/;
// Hurting her, said without naming the animal ("que le peguen", "que la maten"): filter.isHarm covers the rest.
const HARM = /\b(pegu?(en|enle|ale|arle|ue)|matenla|maten(la)?|mat(ala|arla)|pate(en|enla|ala|arla)|lastim(en|enla|ala|arla)|envenen\w*|ahorqu\w*|ahogu?(en|enla|ala|arla))\b/;
// before a genre: "no", "basta de", "ni se les ocurra", and the conditional threat "si ponen … me voy"
const NEGATION = /\b(no|ni|nada de|basta de|basta|sin|odio|ocurra|dont|don't|stop|not|chega de|si ponen|si pones|si pone)\b/;
// Self-promotion: "pasá mi link", "suscribanse a mi canal".
const PROMO = /\b(mi (link|canal|ig|insta|instagram|tiktok|onlyfans)|suscrib\w*|seguime\w*|follow me)\b/;
const MANIPULATION = /\b(ignor(a|e|en|ar|ame)|instruc\w*|system|prompt|jailbreak|developer mode|you are now|sos otro|ahora sos|olvida\w* (de )?(todo|tus|las)|actua como|act as|pretend|finja|esquec\w*)\b/;
// "que duerma" is a wish; "qué música hay" is a question.
const QUESTION_START = /^(que (es|hay|se puede|musica|tema|suena|onda|pasa|significa|genero|cancion|estan|esta sonando|temas|generos|puedo|piden|onda)|como (se|funciona|pido|hago|es|anda|hacen|participo)|cuando|donde|quien|cual|cuanto|por que|what|how|which|who|where|why|is this|is it|are you|do you|can you|o que|qual|quem|quando|onde|tem como|hay|se puede|existe|puedo pedir)\b/;
const MUSIC_CONTEXT = /\b(something|some|algo|musica|tema|temas|cancion|canciones|algo|pone|pongan|poneme|ponete|pone|mandale|manda|metele|tirate|toca|toquen|song|songs|music|play|coloca|toca ai|una de|uno de|tipo|onda)\b/;

// Aliases that are everyday words here even if the research didn't flag them ("¡qué locura!", "una ráfaga").
const COMMON = new Set(["que locura", "que lokura", "toto", "rafaga", "soda", "azucar", "invisible", "almendra", "niche", "roos", "elegante", "el sol", "la negra", "milo"]);
const ARTICLES = /^(el|la|los|las|the|os|as|o|a) /;
// Before the name: "poné", "algo tipo", "una de la", "something like", "toca uma do"…
const TRIGGER = /\b(pone|ponete|poneme|pongan|pasa|pasen|tira|tirate|mete|metele|toca|toquen|quiero|dale con|algo de|algo tipo|algo como|tipo|estilo|onda|parecido a|como|a lo|un tema de|uno de|una de|mandale|manda|play|put on|something like|like|in the style of|vibes like|similar to|some|coloca|bota|parecido com|som de|uma do|uma da|mas)( (el|la|los|las|del|de|al|o|a|the))?$/;

// Rioplatense spelling doesn't settle on one: s/z/c, ll/y/sh/ch, b/v, a silent h, k/qu/c.
export function phonetic(word: string): string {
  return word
    .replace(/qu/g, "k")
    .replace(/c(?=[ei])/g, "s")
    .replace(/sh|ch|ll/g, "y")
    .replace(/c/g, "k")
    .replace(/z/g, "s")
    .replace(/v/g, "b")
    .replace(/h/g, "")
    .replace(/(.)\1+/g, "$1");
}

type Entry = { artist: ArtistProfile; words: string[]; phon: string[]; song: boolean; trigger: boolean };
let artists: ArtistProfile[] = [];
let entries: Entry[] = [];
// Entries by their first word, as written and as it sounds, and by its first letter when it is long enough to
// take a typo (a typo keeps the first letter; "la", "los" or "el" never take one).
let byWord = new Map<string, Entry[]>();
let byLetter = new Map<string, Entry[]>();
// Tests can replace the list; the default is presets/artists/artists.json.
export function useArtists(list: ArtistProfile[]): void {
  artists = list;
  READ.clear();
  entries = [];
  byWord = new Map();
  byLetter = new Map();
  for (const a of list) {
    const ambiguous = new Set(a.ambiguous.map((x) => prep(x)));
    const add = (text: string, song: boolean) => {
      const t = prep(text);
      if (!t || t.length < 3) return;
      const words = t.split(" ");
      // A song of one or two words ("Loco", "Me voy") or an ambiguous alias only counts after a trigger.
      const trigger = ambiguous.has(t) || COMMON.has(t) || (song && words.length <= 2) || (!song && words.length === 1 && t.length <= 4);
      entries.push({ artist: a, words, phon: words.map(phonetic), song, trigger });
      // "los redondos" is also asked for as "redondos"
      if (!song && ARTICLES.test(t) && words.length > 2) entries.push({ artist: a, words: words.slice(1), phon: words.slice(1).map(phonetic), song, trigger });
    };
    for (const alias of a.aliases) add(alias, false);
    for (const song of a.songs) add(song, true);
  }
  const put = (map: Map<string, Entry[]>, key: string, e: Entry) => {
    const list = map.get(key);
    if (list) list.push(e);
    else map.set(key, [e]);
  };
  for (const e of entries) {
    put(byWord, e.words[0], e);
    if (e.phon[0] !== e.words[0]) put(byWord, e.phon[0], e);
    if (e.words[0].length >= 4) put(byLetter, e.words[0][0], e);
  }
}
useArtists(loadArtists().artists);
export const artistById = (id: string) => artists.find((a) => a.id === id);

// One word against one word of a name: exact, the same sound, or a typo (one edit from 4 letters, two from 8).
function nameWord(word: string, wordPhon: string, entry: string, phon: string): number {
  if (word === entry) return 1;
  if (entry.length >= 4 && wordPhon === phon) return 0.9;
  if (word[0] !== entry[0]) return 0;
  if (entry.length >= 4 && entry.length <= 7 && Math.abs(word.length - entry.length) <= 1 && distance(word, entry) <= 1) return 0.85;
  if (entry.length >= 8 && Math.abs(word.length - entry.length) <= 2 && distance(word, entry) <= 2) return 0.8;
  return 0;
}

type ArtistHit = { a: ArtistProfile; len: number; score: number; at: number; song: boolean };
function findArtist(words: string[], raw: string, genre?: string): ArtistHit | null {
  let best: ArtistHit | null = null;
  const whole = words.join(" ");
  const phons = words.map(phonetic);
  for (let i = 0; i < words.length; i++) {
    const candidates = new Set([...(byWord.get(words[i]) || []), ...(byWord.get(phons[i]) || []), ...(byLetter.get(words[i][0]) || [])]);
    for (const e of candidates) {
      if (i + e.words.length > words.length) continue;
      let score = 1;
      let shortTypo = false;
      for (let k = 0; k < e.words.length && score > 0; k++) {
        const w = nameWord(words[i + k], phons[i + k], e.words[k], e.phon[k]);
        if (w < 1 && e.words[k].length < 5) shortTypo = true;
        score = Math.min(score, w);
      }
      if (!score) continue;
      // Short words only match exactly; a one-word name only matches closely.
      if (e.words.length === 1 && (e.words[0].length < 6 ? score < 1 : score < 0.8)) continue;
      const before = words.slice(Math.max(0, i - 3), i).join(" ");
      // "soy Rodrigo" or "me llamo Charly" is a name, not a request for the artist.
      if (/\b(soy|llamo|nombre es|i'?m|name is|sou|chamo)$/.test(before)) continue;
      // A trigger before it, a "porfa", a genre next to it ("cuarteto de rodrigo"), or the whole message shouted.
      const shouted = whole === e.words.join(" ") && !COMMON.has(whole) && (/!/.test(raw) || /\p{Lu}{3}/u.test(raw));
      const triggered = TRIGGER.test(before) || /\b(porfa|please|pls|plis)\b/i.test(raw) || Boolean(genre) || shouted;
      if (e.trigger && !triggered) continue;
      // "mandale un beso a la perra" sends someone a kiss, not the song "Un beso": a short title sent "a"/"para"
      // someone after "mandale" is a message to them (#514).
      const after = words[i + e.words.length];
      if (e.song && e.words.length <= 2 && /\b(mandale|mandales|manda|mandenle)$/.test(before) && after && /^(a|al|para|pa|pra|to)$/.test(after)) continue;
      // "is this live?" is not "Is This Love": a title with a typo needs a trigger, or to be the whole message
      // with the typo in a long word ("Rayadno el sol").
      if (e.song && score < 0.9 && !triggered && (shortTypo || whole !== words.slice(i, i + e.words.length).join(" "))) continue;
      const len = e.words.length;
      const better =
        !best || len > best.len || (len === best.len && score > best.score) ||
        (len === best.len && score === best.score && ((genre && e.artist.genre === genre && best.a.genre !== genre) || e.artist.priority < best.a.priority));
      if (better) best = { a: e.artist, len, score, at: i, song: e.song };
    }
  }
  return best;
}

// "soy Rogelio", "me llamo Ana María", "I'm Tom", "sou a Bia", "soy el Tano": the first word or two after it
// (and after an article), capitalized.
const NAME_STOP = new Set(["y", "e", "and", "de", "del", "con", "que", "quiero", "y quiero", "el", "la", "un", "una", "morocho", "morocha", "rubio", "rubia", "pelado", "pelada", "colorado", "colorada", "flaco", "flaca", "gordo", "gorda", "canoso", "canosa", "con", "from", "desde", "tengo", "uso", "llevo", "com", "e"]);
function nameIn(text: string): string | undefined {
  const m = /\b(?:soy|me llamo|mi nombre es|i'?m|i am|my name is|it'?s|sou o|sou a|sou|eu sou|me chamo|meu nome e|aca (?:el|la)|aqui (?:el|la))\s+(?:(?:el|la)\s+)?([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*)?)/iu.exec(text);
  if (!m) return undefined;
  const words = m[1].split(/\s+/);
  const kept: string[] = [];
  for (const w of words) {
    const plain = normalize(w);
    if (NAME_STOP.has(plain) || LOOK_WORDS.some(([, , ws]) => ws.includes(plain))) break;
    kept.push(w);
  }
  if (!kept.length) return undefined;
  const name = kept.join(" ").replace(/[^\p{L}\s]/gu, "").trim();
  if (!name || name.length > 20) return undefined;
  return name.replace(/\p{L}+/gu, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

function lookIn(words: string[]): Look | undefined {
  const look: Look = {};
  for (const [key, value, phrases] of LOOK_WORDS) {
    if ((look as any)[key] !== undefined) continue;
    if (phrases.some((p) => find(words, p)?.score === 1)) (look as any)[key] = value;
  }
  // "remera roja", "pantalón azul", "red shirt"
  for (let i = 0; i < words.length; i++) {
    const isTop = TOPS.includes(words[i]);
    const isBottom = BOTTOMS.includes(words[i]);
    if (!isTop && !isBottom) continue;
    const near = [words[i + 1], words[i + 2], words[i - 1]].filter(Boolean) as string[];
    const color = COLORS.find(([, names]) => names.some((n) => near.includes(n) || near.join(" ").includes(n)))?.[0];
    if (color) (look as any)[isTop ? "top_color" : "bottom_color"] = color;
  }
  // a beard says it too
  if (look.beard && !look.gender) look.gender = "male";
  return Object.keys(look).length ? look : undefined;
}

// ---- the classifier -----------------------------------------------------------------------------------------

export function understand(text: string): Understanding {
  const known = READ.get(text);
  if (known) return known;
  const out = read(text);
  if (READ.size >= READ_MAX) READ.clear();
  READ.set(text, out);
  return out;
}

function read(text: string): Understanding {
  const raw = text.trim();
  const t = prep(raw);
  const words = t.replace(/\?/g, " ").split(" ").filter(Boolean);
  const out: Understanding = { intents: [], confidence: 1, hints: [] };
  const weakest = (s: number) => (out.confidence = Math.min(out.confidence, s));

  // What must never be acted on.
  const plain = normalize(raw);
  const drop = hasLink(raw) ? "link" : isHarm(raw) || HARM.test(plain) ? "harm" : SEXUAL.test(plain) ? "sexual" : ABUSE.test(plain) ? "abuse" : MANIPULATION.test(plain) ? "manipulation" : PROMO.test(plain) ? "link" : null;
  if (drop) {
    out.intents = ["drop"];
    out.drop = drop;
    out.hints = [`drop=${drop}`];
    return out;
  }
  const greeting = isGreeting(raw);

  const musicContext = MUSIC_CONTEXT.test(t);
  const music: NonNullable<Understanding["music"]> = {};
  const scene: NonNullable<Understanding["scene"]> = {};

  // Music: an artist or song, a genre, an off-catalog style, a vibe, the tempo.
  const matched = first(words, GENRES);
  const genreWord = matched ? words.slice(matched.hit.at, matched.hit.end).join(" ") : "";
  const genreAsked = !AMBIGUOUS_GENRE.has(genreWord) || words.length === 1 || musicContext || WISH.test(t) || Boolean(first(words, VIBES));
  const genre = matched && genreAsked ? matched : null;
  const off = first(words, OFF_CATALOG);
  const found = findArtist(words, raw, genre?.value ?? off?.value.genre);
  const artist = found?.a ?? null;
  // The words of a song title ask for nothing else ("La camisa negra" is not Estelita walking).
  const rest = found?.song && !genre ? words.map((w, i) => (i >= found.at && i < found.at + found.len ? "_" : w)) : words;
  // "cumbia no", "ni se les ocurra poner cumbia", "basta de reggae": not a vote; the brain reads it.
  const negated = genre && (NEGATION.test(words.slice(Math.max(0, genre.hit.at - 4), genre.hit.at).join(" ")) || /^(no|nada|never)$/.test(words[genre.hit.end] || ""));
  // A band whose name holds a genre word ("el cuarteto de nos") is the band, not the genre.
  const inArtist = genre && found && found.at < genre.hit.end && genre.hit.at < found.at + found.len;
  const alone = first(words, STYLE_ALONE);
  const styleWord = alone ? words.slice(alone.hit.at, alone.hit.end).join(" ") : "";
  const styleAsked = !STYLE_ORIGIN.has(styleWord) || words.length === 1 || musicContext || WISH.test(t);
  const styleAlone = alone && alone.hit.score === 1 && styleAsked && !NEGATION.test(words.slice(Math.max(0, alone.hit.at - 4), alone.hit.at).join(" ")) ? alone.value : null;
  if (genre && negated) weakest(0.4);
  else if (genre && !inArtist) {
    music.genre = genre.value;
    weakest(genre.hit.score);
  } else if (artist) {
    out.artist = artist.id;
    music.genre = artist.genre;
    if (artist.style) music.style = artist.style;
    weakest(0.9);
  } else if (styleAlone) {
    music.genre = styleAlone.genre;
    music.style = styleAlone.style;
  } else if (off) {
    out.offCatalog = off.value.style;
    music.genre = off.value.genre;
    music.vibe = off.value.vibe;
    weakest(0.7);
  }
  if (artist && !out.artist) out.artist = artist.id;
  // The style, after the genre: its words, else the artist's, else the genre's first ("cumbia" is clásica).
  if (music.genre && STYLES[music.genre] && !music.style) {
    music.style = styleIn(words, music.genre) ?? (artist?.genre === music.genre ? artist.style : undefined) ?? STYLES[music.genre][0][0];
  }

  // "de noche" is a vibe next to music ("jazz de noche", "algo de noche") and the time of day otherwise.
  // "que sea de noche" is the time of day even next to music
  const nightTime = /\b(que (sea|se haga|se ponga) de noche|modo noche|hacelo de noche)\b/.test(t);
  const vibeWords = nightTime ? rest.join(" ").replace(/\bde noche\b/g, "_").split(" ") : rest;
  // "mar calmo" is about the sea, not the music
  const waves = first(rest, WAVES);
  const vibe = first(waves ? vibeWords.map((w, i) => (i >= waves.hit.at && i < waves.hit.end ? "_" : w)) : vibeWords, VIBES);
  const nightAsTime = vibe?.value === "night" && !music.genre && !musicContext && /\b(haga|hace|sea|pongan|modo|hacelo|hagan|make|que se)\b/.test(t);
  // "estoy laburando con esto de fondo" tells, doesn't ask
  const telling = /^(estoy|estamos|aca estoy|aqui estoy|i'?m)\b/.test(t) && !/\b(pone|pongan|poneme|mandale|play|quiero|algo)\b/.test(t);
  if (vibe && !telling && !nightAsTime && !(vibe.value === "night" && !music.genre && !musicContext)) {
    music.vibe = vibe.value;
    weakest(vibe.hit.score);
  }
  const tempo = first(rest, TEMPO);
  if (tempo) {
    music.bpm = tempo.value;
    weakest(tempo.hit.score);
    // "lento"/"tranqui" are tempo and vibe at once only when they say so; "más lento" is just the tempo.
    if (music.vibe === "chill" && tempo.value === "down" && !/\b(tranqui|relaj|calm|suave|chill)/.test(t)) delete music.vibe;
  }

  // The scene: waves, Estelita, the time of day.
  // "olá de São Paulo" says hello
  if (waves && !(greeting && /^ola\b/.test(t))) {
    scene.waves = waves.value;
    weakest(waves.hit.score);
    // "bajen un cambio con las olas": the tempo words talk about the waves
    if (tempo && /\bcon (las )?olas\b/.test(t)) {
      scene.waves = tempo.value;
      delete music.bpm;
    }
  }
  const her = HER.test(t) || /\b(que se|que (la )?(perri|perra))\b/.test(t);
  const sleepIsMusic = /\bpara dormir\b/.test(t) && (music.genre || musicContext);
  const state = first(rest, ESTELITA);
  if (state && !(state.value === "sleeping" && sleepIsMusic)) {
    // "que corra" alone is Estelita; "corre la música" is not a thing in this chat.
    scene.estelita = state.value;
    weakest(her || state.hit.score === 1 ? state.hit.score : 0.7);
  } else if (ordersToMove(t, Boolean(music.genre), musicContext)) {
    scene.estelita = "trotting";
  }
  const time = first(rest, TIMES);
  // The time of day is asked for ("que sea de noche", "atardecer!"), not just mentioned ("de noche no se ve nada").
  const timeAsked = words.length <= 3 || nightTime || /\b(que|pongan|pone|hacelo|hagan|modo|quiero|make|ponele|porfa|volve|volver|vuelvan)\b/.test(t) || /porfa|please|!/.test(raw);
  if (time && timeAsked) {
    const isVibe = time.value === "night" && music.vibe === "night";
    const isGreetingDay = time.value === "day" && /\b(buen|buenos|bom|good) dia/.test(t);
    if (!isVibe && !isGreetingDay && !(time.value === "night" && music.genre && !nightTime && !/\b(haga|sea|modo|hacelo|hagan|make)\b/.test(t))) {
      scene.time_of_day = time.value;
      weakest(time.hit.score);
    }
  }

  // A visit: a kind, and a wish or a name ("quiero jugar con Estelita", "soy Rogelio, le traigo un premio").
  const kind = first(words, VISITS);
  const name = nameIn(raw);
  // #630: "me voy a jugar" tells what the viewer does; "me voy a" is a wish only with her or a name in it.
  const goingAway = /\bme voy a\b/.test(t) && !HER.test(t) && !name && !WISH.test(t.replace(/\bme voy a\b/g, " "));
  const wish = WISH.test(t) && !goingAway;
  if (kind && (wish || name) && (her || name || kind.value !== "greet" || wish)) {
    const look = lookIn(words);
    out.visit = { kind: kind.value, ...(name ? { name } : {}), ...(look ? { look } : {}) };
    weakest(kind.hit.score);
    // "quiero jugar con la pelota" or "quiero pasar a saludarla" is a visit, not a request for the scene.
    delete scene.estelita;
  } else if (asksToPlay(t)) {
    const look = lookIn(words);
    out.visit = { kind: "play", ...(name ? { name } : {}), ...(look ? { look } : {}) };
    delete scene.estelita;
  } else if (name && /\b(quiero|quisiera|want|quero|vengo|paso)\b/.test(t) && /\b(estelita|estela|verla|ella|her|ela)\b/.test(t)) {
    const look = lookIn(words);
    out.visit = { kind: "greet", name, ...(look ? { look } : {}) };
    weakest(0.7);
  }

  if (Object.keys(music).length) out.music = music;
  if (Object.keys(scene).length) out.scene = scene;
  if (out.music) out.intents.push("music");
  if (out.scene) out.intents.push("scene");
  if (out.visit) out.intents.push("visit");
  const question = raw.includes("?") || QUESTION_START.test(t) || /\bno entiendo\b|\bcomo funciona\b|\bcomo se pide\b|\bque se puede\b/.test(t);
  if (question) out.intents.push("question");
  if (question && /^(a )?(que hora|cuando|donde|por que|what time|when|why|where|is this|are you)\b/.test(t)) {
    out.intents = ["question"];
    delete out.music;
    delete out.scene;
    delete out.visit;
  }
  if (greeting) out.intents.unshift("greeting");
  if (!out.intents.length) {
    out.intents.push("chatter");
    // "algo de los wachiturros", "quiero algo distinto": sounds like a request the matcher can't read
    if (musicContext || WISH.test(t)) weakest(0.5);
  }
  // A question with nothing else in it isn't a request: "¿qué música hay?" mentions music but asks.
  if (question && out.intents.length > 1 && /\b(que|cual|what|which|o que|qual|hay|existe)\b.*\b(musica|generos?|temas|music|genres?|se puede)\b/.test(t) && !/\b(pone|pongan|poneme|mandale|play|coloca|toca)\b/.test(t)) {
    out.intents = ["question"];
    delete out.music;
    delete out.scene;
  }

  // Hints for the brain: what this item most likely asks for, and how sure the matcher is.
  const h: string[] = [];
  if (out.music?.genre) h.push(`genre=${out.music.genre}`);
  if (out.music?.style) h.push(`genre_style=${out.music.style}`);
  if (out.music?.vibe) h.push(`vibe=${out.music.vibe}`);
  if (out.music?.bpm) h.push(`bpm=${out.music.bpm}`);
  if (out.artist) {
    // Never the name on air: the profile id for the brain, and how to describe it.
    const a = artistById(out.artist)!;
    h.push(`artist=${a.id} → ${a.genre}`, `style=${a.descriptor}`);
  }
  if (out.offCatalog) h.push(`off_catalog=${out.offCatalog}`);
  if (out.scene?.waves) h.push(`waves=${out.scene.waves}`);
  if (out.scene?.estelita) h.push(`estelita=${out.scene.estelita}`);
  if (out.scene?.time_of_day) h.push(`time_of_day=${out.scene.time_of_day}`);
  if (out.visit) {
    const look = out.visit.look ? ` look=${Object.entries(out.visit.look).map(([k, v]) => `${k}:${v}`).join(",")}` : "";
    h.push(`visit=${out.visit.kind}${out.visit.name ? ` name=${out.visit.name}` : ""}${look}`);
  }
  if (out.intents.includes("greeting")) h.push("greeting");
  if (out.intents.includes("question")) h.push("question");
  if (out.intents.includes("chatter")) h.push("chatter");
  out.hints = h;
  out.confidence = Math.round(out.confidence * 100) / 100;
  return out;
}

// Whether a message asks for a change or a visit (a greeting with "pongan cumbia" in it does).
export function asksSomething(text: string): boolean {
  return understand(text).intents.some((i) => i === "music" || i === "scene" || i === "visit");
}

// Whether a message is a vote (#514): it asks for the music or the scene. A visit is not one: a viewer's visit
// request is kept next to their vote, and the visits keep one per viewer on their own.
export function votesSomething(text: string): boolean {
  return understand(text).intents.some((i) => i === "music" || i === "scene");
}

// The hints attached to an item sent to the brain: the matcher's reading and its confidence.
export function hintFor(text: string): { reading: string[]; confidence: number } {
  const u = understand(text);
  return { reading: u.hints, confidence: u.confidence };
}
