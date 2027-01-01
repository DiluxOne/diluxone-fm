// Viewers' visits to Estelita, scaled with demand like the chat replies. The controller, not the brain, decides
// what happens from how many different people asked in the round (deterministic and tested); the brain only
// fills names and looks:
// - 1–2 requesters: individual visits (greet, play, treat, pet), each with its name and look.
// - 3–6: one group visit of up to GROUP_MAX people.
// - 7 or more: a greeting to the whole audience ("Estelita saluda a Rogelio, Ana, Leo y 34 más").
// Requesters not served yet keep their place in a FIFO pool (first request first, one entry per author) for
// the next rounds; the pool and the line of planned visits are capped. Planned visits go to the scene one at
// a time, at least GAP_MS apart.
import { voterKey } from "./chat.ts";
import { normalize } from "./filter.ts";
import { fromName } from "./names.ts";
import { asksToPlay, prep } from "./understand.ts";
import { impersonatesBot, sanitizeName, type Friend, type Interaction, type InteractionKind, type Look } from "./validation.ts";

export const GAP_MS = 30_000; // one visit takes 15–35 s on the beach; the next one waits
export const POOL_MAX = 12;
export const LINE_MAX = 3;
export const GROUP_MAX = 4;
export const GROUP_FROM = 3;
export const CROWD_FROM = 7;
export const CROWD_NAMES = 3;
export const FRIENDS_MAX = 3; // viewers waiting to bring a dog friend (a play session lasts minutes)

export type Tier = "none" | "individual" | "group" | "crowd";
export type Requester = { author: string; channel?: string; kind: InteractionKind; name: string; look?: Look; friend?: Friend };
export type SceneVisit =
  | { kind: Exclude<InteractionKind, "play_friend">; name: string; look?: Look }
  | { kind: "play_friend"; name: string; friend?: Friend }
  | { kind: "greet_group"; people: { name: string; look?: Look }[] }
  | { kind: "crowd_greet"; names: string[]; count: number };

// The visit line as the control page and the brain see it: who is on the beach now, who waits (planned visits
// first, then the pool, at most WAITING_SHOWN) and how many more can still join the pool.
export type VisitLine = { now: { kind: string; name: string } | null; waiting: { kind: string; name: string }[]; slots_left: number };
export const WAITING_SHOWN = 8;

// A visit as a line entry: one name, the group's names, or the crowd.
export function lineEntry(v: SceneVisit): { kind: string; name: string } {
  return entry(v);
}
function entry(v: SceneVisit): { kind: string; name: string } {
  if (v.kind === "greet_group") return { kind: v.kind, name: v.people.map((p) => p.name).join(", ") };
  if (v.kind === "crowd_greet") return { kind: v.kind, name: v.names.join(", ") };
  if (v.kind === "play_friend") return { kind: v.kind, name: v.friend?.name ? `${v.name} con ${v.friend.name}` : v.name };
  return { kind: v.kind, name: v.name };
}

export function tierFor(requesters: number): Tier {
  if (requesters >= CROWD_FROM) return "crowd";
  if (requesters >= GROUP_FROM) return "group";
  if (requesters >= 1) return "individual";
  return "none";
}

// Another dog, one or several ("otro perro", "otras perritas"); "otro perreo" is music, not a dog.
const OTHER_DOG = /\botr[oa]s? perr(?!e)\w*/;
// What a visit request looks like, in Spanish, English and Portuguese (text without accents, lowercase).
const KINDS: [InteractionKind, RegExp][] = [
  ["play_friend", new RegExp(String.raw`${OTHER_DOG.source}|\b(un amig[oa]|una amiga|amig[oa] perrun[oa]|mi perr[oa]|mi perrit[oa]|trae a|traigo a|traer a|another dog|other dog|a friend|dog friend|my dog|my puppy|bring \w+|outro cachorro|meu cachorro|minha cachorra|um amigo)\b`)],
  ["treat", /\b(premio|premiecito|galletit[ao]s?|galletas?|comida|de comer|hueso|snack|treats?|biscuits?|cookies?|feed|petiscos?|biscoitos?|comidinha)\b/],
  ["play", /\b(jugar|juegue|jugamos|pelota|pelotita|frisbee|play with|fetch|ball|throw|brincar|bolinha)\b/],
  ["pet", /\b(mimos?|acariciar\w*|rascar\w*|panza|pancita|caricias?|pet|belly|rub|scratch|carinho|cocar|barriga)\b/],
  ["greet", /\b(saludar\w*|conocer\w*|visitar\w*|greet|say hi|meet|cumprimentar|conhecer)\b/],
];
const WANTS = /\b(quiero|quisiera|queremos|puedo|podemos|le doy|doy|traigo|te traigo|want|wanna|can i|could i|may i|let me|give her|quero|queria|posso|vou)\b/;
const ABOUT_HER = /\b(estelita|ella|her|ela)\b/;

// The kind of visit a message asks for, or null when it is not a visit request. It needs a wish or her name, except
// an order to play with another dog ("que juegue con otro perrito"), which in this chat is for her (#630, #689).
export function visitKind(text: string): InteractionKind | null {
  const plain = normalize(text);
  if (!WANTS.test(plain) && !ABOUT_HER.test(plain) && !(OTHER_DOG.test(plain) && asksToPlay(prep(text)))) return null;
  for (const [kind, pattern] of KINDS) if (pattern.test(plain)) return kind;
  return null;
}

// The round's requesters, one per viewer (channel) in the order they first asked.
export function requestersOf(messages: { author: string; channel?: string; text: string }[]): Requester[] {
  const seen = new Set<string>();
  const out: Requester[] = [];
  for (const m of messages) {
    const kind = visitKind(m.text);
    const key = voterKey(m);
    if (!kind || seen.has(key)) continue;
    seen.add(key);
    // A handle named like the radio still visits, but the scene never paints that name.
    const handle = sanitizeName(m.author.replace(/^@/, ""));
    // The author as written too: sanitizeName drops digits, so "D1lo R4dio" would read "D lo R dio" (#578).
    const name = handle && !impersonatesBot(handle) && !impersonatesBot(m.author) ? handle : "Alguien";
    out.push({ author: m.author, ...(m.channel && { channel: m.channel }), kind, name, look: fromName(name) });
  }
  return out;
}

export class VisitPlanner {
  #pool: Requester[] = [];
  #friends: Requester[] = [];
  #line: SceneVisit[] = [];
  #lastAuthor: string | null = null;
  #nextAt = 0;
  #current: SceneVisit | null = null; // on the beach until #nextAt
  #refused = 0;

  // Who (voterKey) had the last individual visit: never the same viewer twice in a row.
  get lastAuthor(): string | null {
    return this.#lastAuthor;
  }

  // How many requesters the last plan() could not take because the pool was full.
  get refused(): number {
    return this.#refused;
  }

  snapshot(now: number): VisitLine {
    const waiting = [...this.#line.map(entry), ...this.#pool.map((r) => ({ kind: r.kind, name: r.name })), ...this.#friends.map((r) => ({ kind: r.kind, name: r.name }))].slice(0, WAITING_SHOWN);
    return { now: this.#current && now < this.#nextAt ? entry(this.#current) : null, waiting, slots_left: POOL_MAX - this.#pool.length };
  }

  // Whether the beach is taken: a visit on it, or planned ones still to come (#619: Estelita's line waits for them).
  busy(now: number): boolean {
    return this.#line.length > 0 || (this.#current !== null && now < this.#nextAt);
  }

  // A visit straight into the line (the dev center's buttons); false when the line is full.
  enqueue(visit: SceneVisit): boolean {
    if (this.#line.length >= LINE_MAX) return false;
    this.#line.push(visit);
    return true;
  }

  get pool(): Requester[] {
    return this.#pool.map((r) => ({ ...r }));
  }

  // Adds the round's requesters (the brain's picks fill their names and looks; picks the patterns missed join
  // too) and plans what goes to the beach for the round's tier. Returns what was planned.
  plan(requesters: Requester[], tier: Tier, picks: Interaction[] = []): SceneVisit[] {
    const byViewer = new Map(picks.map((p) => [voterKey(p), p]));
    const all = [...requesters];
    for (const p of picks) if (!all.some((r) => voterKey(r) === voterKey(p))) all.push({ author: p.author, ...(p.channel && { channel: p.channel }), kind: p.kind, name: p.name });
    this.#refused = 0;
    for (const r of all) {
      const pick = byViewer.get(voterKey(r));
      if ((pick ? pick.kind : r.kind) === "play_friend") {
        // Someone bringing their dog: a short pool of their own; it never counts for groups or crowds.
        const filled: Requester = { author: r.author, ...(r.channel && { channel: r.channel }), kind: "play_friend", name: pick ? pick.name : r.name, ...(pick?.friend && { friend: pick.friend }) };
        const at = this.#friends.findIndex((x) => voterKey(x) === voterKey(r));
        if (at >= 0) this.#friends[at] = filled;
        else if (this.#friends.length < FRIENDS_MAX) this.#friends.push(filled);
        else this.#refused++;
        continue;
      }
      const key = voterKey(r);
      if (this.#lastAuthor && key === this.#lastAuthor) continue;
      const filled: Requester = pick ? { author: r.author, ...(r.channel && { channel: r.channel }), kind: pick.kind, name: pick.name, ...(pick.look && { look: pick.look }) } : r;
      const at = this.#pool.findIndex((x) => voterKey(x) === key);
      if (at >= 0) this.#pool[at] = { ...this.#pool[at], ...filled }; // keeps their place
      else if (this.#pool.length < POOL_MAX) this.#pool.push(filled);
      else this.#refused++; // a full pool takes nobody new
    }
    const planned: SceneVisit[] = [];
    // One play session in the line at a time.
    if (this.#friends.length && this.#line.length < LINE_MAX && !this.#line.some((v) => v.kind === "play_friend")) {
      const r = this.#friends.shift() as Requester;
      planned.push({ kind: "play_friend", name: r.name, ...(r.friend && { friend: r.friend }) });
    }
    if (!this.#pool.length || this.#line.length + planned.length >= LINE_MAX) {
      this.#line.push(...planned);
      return planned;
    }

    const person = (r: Requester) => ({ name: r.name, ...(r.look && { look: r.look }) });
    if (tier === "crowd") {
      const names = [...new Set(this.#pool.map((r) => r.name))].slice(0, CROWD_NAMES); // "fan1" and "fan2" are both "fan"
      // Everyone waiting is greeted, the ones the full pool could not take included.
      const everyone = new Set([...this.#pool, ...all.filter((r) => r.kind !== "play_friend")].map((r) => voterKey(r)));
      planned.push({ kind: "crowd_greet", names, count: Math.max(0, everyone.size - names.length) });
      this.#pool = [];
    } else if (tier === "group" && this.#pool.length >= 2) {
      planned.push({ kind: "greet_group", people: this.#pool.splice(0, GROUP_MAX).map(person) });
    } else {
      while (planned.length < 2 && this.#pool.length && this.#line.length + planned.length < LINE_MAX) {
        const r = this.#pool.shift() as Requester;
        planned.push({ kind: r.kind as Exclude<InteractionKind, "play_friend">, ...person(r) });
        this.#lastAuthor = voterKey(r);
      }
    }
    this.#line.push(...planned);
    return planned;
  }

  // The next visit to play, if the beach is free.
  next(now: number): SceneVisit | null {
    if (!this.#line.length || now < this.#nextAt) return null;
    this.#nextAt = now + GAP_MS;
    this.#current = this.#line.shift() as SceneVisit;
    return this.#current;
  }
}
