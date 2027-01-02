// "Respuestas del bot" (#528): the template replies the code writes when Claude writes none, and the win reply's
// crowd cut-off, as settings. The defaults are the texts the radio always wrote. Each text keeps its placeholders
// (in Spanish, as the admin who writes them reads Spanish) and goes through the same checks as the strip's texts:
// no link, artist, promotion or call to subscribe; and through the chat offense filter the round applies to every
// reply (`offenseOf`), so a text it would turn away never makes a pass fail.
import { offenseOf, screenTextProblem } from "./validation.ts";

export const REPLY_TEXT_KEYS = [
  "whatToAsk",
  "whatElse",
  "optionsLine",
  "votedFor",
  "winCrowd",
  "winFew",
  "held",
  "tie",
  "tieCommands",
  "realTime",
  "visitCrowd",
  "visitOne",
  "visitMany",
] as const;
export type ReplyTextKey = (typeof REPLY_TEXT_KEYS)[number];
export type ReplyTexts = Record<ReplyTextKey, string> & { crowdFrom: number };
export const REPLY_KEYS = [...REPLY_TEXT_KEYS, "crowdFrom"] as const;

// The placeholders each text holds: every one is required, and no other is allowed.
export const REPLY_PLACEHOLDERS: Record<ReplyTextKey, readonly string[]> = Object.freeze({
  whatToAsk: [],
  whatElse: [],
  optionsLine: ["opciones"],
  votedFor: ["genero"],
  winCrowd: ["cambios", "votos"],
  winFew: ["cambios"],
  held: ["actual", "pedido"],
  tie: ["a", "b"],
  tieCommands: ["a", "b", "comando_a", "comando_b"],
  realTime: [],
  visitCrowd: [],
  visitOne: ["nombres"],
  visitMany: ["nombres"],
});

export const REPLY_TEXT_MAX = 200;
// From this audience up the win reply says the votes ("¡Ganó … con 12 votos!"); below, "¡Va …!".
export const CROWD_FROM_RANGE = [5, 200] as const;

// The closed vote's options line (#562): an invitation, never an order, saying that the name or the number works.
// A few fixed variants take turns (`optionsLine`'s `turn`) while the setting holds its default, the first of them.
export const OPTIONS_VARIANTS: readonly string[] = Object.freeze([
  "¿Qué ponemos después? Puede ser {opciones}: decilo como quieras, con el nombre o el número 🎶",
  "Lo que sigue lo eligen ustedes entre {opciones}: vale el nombre o el número 🎶",
  "¿Te sumás a elegir lo que viene? Están {opciones}, y sirve tanto el nombre como el número 🎶",
  "Para lo que sigue hay {opciones}: con el nombre o el número alcanza, como te quede cómodo 🎶",
]);
// The open vote's list has no numbers (#569): the line says the name alone.
export const OPEN_OPTIONS_LINE = "¿Qué ponemos después? Puede ser {opciones}: pedilo con el nombre 🎶";

export const REPLY_DEFAULTS: Readonly<ReplyTexts> = Object.freeze({
  // #697: what she is offered to do is said in the order the radio reads ("que corra Estelita", "que juegue con la
  // pelota"); whatElse follows the options' line within the chat's 200 characters, so it stays short.
  whatToAsk: "Podés pedir música (rock, cumbia, reggae, jazz, lofi…) o que corra Estelita, que juegue con la pelota o con otro perro. ¡Y más o menos olas!",
  whatElse: "Y que corra Estelita, juegue con la pelota o con otro perro. ¡Y más o menos olas!",
  optionsLine: OPTIONS_VARIANTS[0],
  // #562: a viewer who voted for an option on offer is told it counts, without the list.
  votedFor: "¡Anotado! El voto por {genero} ya cuenta 🎶",
  winCrowd: "¡Ganó {cambios} con {votos} votos!",
  winFew: "¡Va {cambios}!",
  crowdFrom: 31,
  held: "{actual} sigue un rato más; si siguen pidiendo {pedido}, entra en la próxima.",
  tie: "Empate entre {a} y {b}: ¿quién lo define? 🎶",
  tieCommands: "Empate entre {a} y {b}: ¿quién lo define? Vale {comando_a}, {comando_b} o el nombre 🎶",
  realTime: "Acá el cielo y la hora son los de verdad: es Mar de Ajó en vivo 🌊",
  visitCrowd: "¡Son un montón! Estelita los saluda a todos desde la orilla.",
  visitOne: "¡{nombres} pasa a saludar a Estelita!",
  visitMany: "¡{nombres} pasan a saludar a Estelita!",
});

// The defaults before #562, which read as orders: a saved file still holding one exactly gets today's default on load;
// a text an admin wrote stays.
export const LEGACY_REPLY_DEFAULTS: Readonly<Partial<Record<ReplyTextKey, string>>> = Object.freeze({
  optionsLine: "Para la próxima: escribí {opciones}.",
  tie: "Empate entre {a} y {b}: ¡desempaten!",
  tieCommands: "Empate entre {a} y {b}: escribí {comando_a} o {comando_b}.",
});
// Reply texts the radio no longer writes (#631: `sheltered`, as no weather keeps her in): a saved file holding one
// still loads, the key dropped and the file saved again without it.
export const RETIRED_REPLY_KEYS: readonly string[] = Object.freeze(["sheltered"]);
export function retiredReplies(saved: unknown): string[] {
  return saved && typeof saved === "object" ? RETIRED_REPLY_KEYS.filter((k) => Object.hasOwn(saved, k)) : [];
}
export function withCurrentReplies(replies: ReplyTexts): { value: ReplyTexts; replaced: ReplyTextKey[] } {
  const replaced = (Object.keys(LEGACY_REPLY_DEFAULTS) as ReplyTextKey[]).filter((k) => replies[k] === LEGACY_REPLY_DEFAULTS[k]);
  return { value: { ...replies, ...Object.fromEntries(replaced.map((k) => [k, REPLY_DEFAULTS[k]])) }, replaced };
}

const PLACEHOLDER = /\{([^{}]*)\}/g;
const CONTROL = /[\u0000-\u001f\u007f]/;

// Fills each {name} once (a value holding braces is never filled again); an unknown name stays as written.
export function fillReply(text: string, values: Record<string, string | number>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

// Every problem of the section, each with its setting's path: "replies.held: missing {pedido}".
export function replyTextErrors(replies: unknown): string[] {
  if (!replies || typeof replies !== "object" || Array.isArray(replies)) return ["replies: an object"];
  const r = replies as Record<string, unknown>;
  const errors = Object.keys(r).filter((k) => !(REPLY_KEYS as readonly string[]).includes(k)).map((k) => `replies.${k}: not a setting`);
  const [min, max] = CROWD_FROM_RANGE;
  if (!Number.isInteger(r.crowdFrom) || (r.crowdFrom as number) < min || (r.crowdFrom as number) > max) errors.push(`replies.crowdFrom: an integer from ${min} to ${max}`);
  for (const key of REPLY_TEXT_KEYS) {
    const at = `replies.${key}`;
    const t = r[key];
    if (typeof t !== "string" || !t.trim()) {
      errors.push(`${at}: empty`);
      continue;
    }
    if (t !== t.trim() || CONTROL.test(t)) {
      errors.push(`${at}: no line breaks or spaces at the ends`);
      continue;
    }
    if (t.length > REPLY_TEXT_MAX) {
      errors.push(`${at}: at most ${REPLY_TEXT_MAX} characters`);
      continue;
    }
    const wanted = REPLY_PLACEHOLDERS[key];
    const held = [...t.matchAll(PLACEHOLDER)].map((m) => m[1]);
    for (const name of wanted) if (!held.includes(name)) errors.push(`${at}: missing {${name}}`);
    for (const name of new Set(held)) if (!wanted.includes(name)) errors.push(`${at}: unknown {${name}}`);
    if (/[{}]/.test(t.replace(PLACEHOLDER, ""))) errors.push(`${at}: a brace without its pair`);
    const bare = t.replace(PLACEHOLDER, " ");
    const problem = screenTextProblem(bare);
    if (problem) errors.push(`${at}: ${problem}`);
    const offense = offenseOf(bare);
    if (offense) errors.push(`${at}: ${offense}`);
  }
  return errors;
}
