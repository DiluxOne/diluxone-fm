// Viewers' visits to Estelita, scaled with demand like the chat replies. The controller, not the brain, decides
// what happens from how many different people asked in the round (deterministic and tested); the brain only
// fills names and looks:
// - 1–2 requesters: individual visits (greet, play, treat, pet), each with its name and look.
// - 3–6: one group visit of up to GROUP_MAX people.
// - 7 or more: a greeting to the whole audience ("Estelita saluda a Rogelio, Ana, Leo y 34 más").
// Requesters not served yet keep their place in a FIFO pool (first request first, one entry per author) for
// the next rounds; the pool and the line of planned visits are capped. Planned visits go to the scene one at
// a time, at least GAP_MS apart.
import { normalize } from "./filter.ts";
import { sanitizeName, type Interaction, type InteractionKind, type Look } from "./validation.ts";

export const GAP_MS = 30_000; // one visit takes 15–35 s on the beach; the next one waits
export const POOL_MAX = 12;
export const LINE_MAX = 3;
export const GROUP_MAX = 4;
export const GROUP_FROM = 3;
export const CROWD_FROM = 7;
export const CROWD_NAMES = 3;

export type Tier = "none" | "individual" | "group" | "crowd";
export type Requester = { author: string; kind: InteractionKind; name: string; look?: Look };
export type SceneVisit =
  | { kind: InteractionKind; name: string; look?: Look }
  | { kind: "greet_group"; people: { name: string; look?: Look }[] }
  | { kind: "crowd_greet"; names: string[]; count: number };

export function tierFor(requesters: number): Tier {
  if (requesters >= CROWD_FROM) return "crowd";
  if (requesters >= GROUP_FROM) return "group";
  if (requesters >= 1) return "individual";
  return "none";
}

// What a visit request looks like, in Spanish, English and Portuguese (text without accents, lowercase).
const KINDS: [InteractionKind, RegExp][] = [
  ["treat", /\b(premio|premiecito|galletit[ao]s?|galletas?|comida|de comer|hueso|snack|treats?|biscuits?|cookies?|feed|petiscos?|biscoitos?|comidinha)\b/],
  ["play", /\b(jugar|juegue|jugamos|pelota|pelotita|frisbee|play with|fetch|ball|throw|brincar|bolinha)\b/],
  ["pet", /\b(mimos?|acariciar\w*|rascar\w*|panza|pancita|caricias?|pet|belly|rub|scratch|carinho|cocar|barriga)\b/],
  ["greet", /\b(saludar\w*|conocer\w*|visitar\w*|greet|say hi|meet|cumprimentar|conhecer)\b/],
];
const WANTS = /\b(quiero|quisiera|queremos|puedo|podemos|le doy|doy|traigo|te traigo|want|wanna|can i|could i|may i|let me|give her|quero|queria|posso|vou)\b/;
const ABOUT_HER = /\b(estelita|ella|her|ela)\b/;

// The kind of visit a message asks for, or null when it is not a visit request.
export function visitKind(text: string): InteractionKind | null {
  const plain = normalize(text);
  if (!WANTS.test(plain) && !ABOUT_HER.test(plain)) return null;
  for (const [kind, pattern] of KINDS) if (pattern.test(plain)) return kind;
  return null;
}

// The round's requesters, one per author in the order they first asked.
export function requestersOf(messages: { author: string; text: string }[]): Requester[] {
  const seen = new Set<string>();
  const out: Requester[] = [];
  for (const m of messages) {
    const kind = visitKind(m.text);
    const key = m.author.toLowerCase();
    if (!kind || seen.has(key)) continue;
    seen.add(key);
    out.push({ author: m.author, kind, name: sanitizeName(m.author.replace(/^@/, "")) || "Alguien" });
  }
  return out;
}

const nameOf = (v: SceneVisit): string[] =>
  v.kind === "greet_group" ? v.people.map((p) => p.name) : v.kind === "crowd_greet" ? [] : [v.name];

export class VisitPlanner {
  #pool: Requester[] = [];
  #line: SceneVisit[] = [];
  #lastAuthor: string | null = null;
  #nextAt = 0;

  // The author of the last individual visit: never the same one twice in a row.
  get lastAuthor(): string | null {
    return this.#lastAuthor;
  }

  // Names already planned or waiting, oldest first (the brain mentions who comes next).
  get waiting(): string[] {
    return [...this.#line.flatMap(nameOf), ...this.#pool.map((r) => r.name)].slice(0, 8);
  }

  get pool(): Requester[] {
    return this.#pool.map((r) => ({ ...r }));
  }

  // Adds the round's requesters (the brain's picks fill their names and looks; picks the patterns missed join
  // too) and plans what goes to the beach for the round's tier. Returns what was planned.
  plan(requesters: Requester[], tier: Tier, picks: Interaction[] = []): SceneVisit[] {
    const byAuthor = new Map(picks.map((p) => [p.author.toLowerCase(), p]));
    const all = [...requesters];
    for (const p of picks) if (!all.some((r) => r.author.toLowerCase() === p.author.toLowerCase())) all.push({ author: p.author, kind: p.kind, name: p.name });
    for (const r of all) {
      const key = r.author.toLowerCase();
      if (this.#lastAuthor && key === this.#lastAuthor.toLowerCase()) continue;
      const pick = byAuthor.get(key);
      const filled: Requester = pick ? { author: r.author, kind: pick.kind, name: pick.name, ...(pick.look && { look: pick.look }) } : r;
      const at = this.#pool.findIndex((x) => x.author.toLowerCase() === key);
      if (at >= 0) this.#pool[at] = { ...this.#pool[at], ...filled }; // keeps their place
      else if (this.#pool.length < POOL_MAX) this.#pool.push(filled); // a full pool takes nobody new
    }
    if (!this.#pool.length || this.#line.length >= LINE_MAX) return [];

    const planned: SceneVisit[] = [];
    const person = (r: Requester) => ({ name: r.name, ...(r.look && { look: r.look }) });
    if (tier === "crowd") {
      const names = [...new Set(this.#pool.map((r) => r.name))].slice(0, CROWD_NAMES); // "fan1" and "fan2" are both "fan"
      // Everyone waiting is greeted, the ones the full pool could not take included.
      const everyone = new Set([...this.#pool, ...all].map((r) => r.author.toLowerCase()));
      planned.push({ kind: "crowd_greet", names, count: Math.max(0, everyone.size - names.length) });
      this.#pool = [];
    } else if (tier === "group" && this.#pool.length >= 2) {
      planned.push({ kind: "greet_group", people: this.#pool.splice(0, GROUP_MAX).map(person) });
    } else {
      while (planned.length < 2 && this.#pool.length && this.#line.length + planned.length < LINE_MAX) {
        const r = this.#pool.shift() as Requester;
        planned.push({ kind: r.kind, ...person(r) });
        this.#lastAuthor = r.author;
      }
    }
    this.#line.push(...planned);
    return planned;
  }

  // The next visit to play, if the beach is free.
  next(now: number): SceneVisit | null {
    if (!this.#line.length || now < this.#nextAt) return null;
    this.#nextAt = now + GAP_MS;
    return this.#line.shift() as SceneVisit;
  }
}
