// The closed vote (#486, docs/SPEC.md 4.4): each block's music vote offers three numbered options, chosen in code
// among the genres the library can play (controller/library.ts `eligibleGenres`), and the chat answers with the
// number or the name. Pure functions: the runner (controller/round.ts) keeps the options and what was offered, and
// the controller wires the library and the settings in. With fewer than 3 eligible genres the vote is the open one.
import genres from "../scene/genres.js";
import { genreValue, splitGenre } from "./decide.ts";
import { understand } from "./understand.ts";

export const OPTIONS_COUNT = 3;
export type OptionNumber = 1 | 2 | 3;
// `value`: a genre of the catalog (a style votes for its genre's option); `label`: its on-air name.
export type VoteOption = { n: OptionNumber; value: string; label: string };
export type VoteMode = "closed" | "open";
export const VOTE_MODES: readonly VoteMode[] = ["closed", "open"];

const order = (genre: string) => genres.ORDER.indexOf(genre);
// An option's on-air label: the genre's catalog name, capitalised as a choice ("Cumbia", "Electrónica").
export const optionLabel = (genre: string) => {
  const name = genres.get(genre)?.name || genre;
  return name.charAt(0).toUpperCase() + name.slice(1);
};

// The three options of a block, or null for the open vote (fewer than 3 eligible genres). `history`: the option sets
// offered before, the latest last. The genres offered least recently come first (never offered before any), a tie
// in catalog order, so over consecutive blocks every eligible genre comes up. The genre on air (`onAir`, with its
// style or not) is left out when 4 or more are eligible, so the vote always changes the music; with exactly 3 it is
// one choice among them. The options are numbered in catalog order.
// `min` (#569): the fewest options that make a closed vote; "Temas ya creados" asks for 1, so the vote offers as many
// numbered options as playable genres, 1 to 3.
export function chooseOptions(eligible: readonly string[], onAir: string, history: readonly (readonly string[])[], min = OPTIONS_COUNT): VoteOption[] | null {
  const known = [...new Set(eligible)].filter((g) => order(g) >= 0);
  if (!known.length || known.length < min) return null;
  const playing = splitGenre(onAir).genre;
  const pool = known.length > OPTIONS_COUNT ? known.filter((g) => g !== playing) : known;
  const lastOffered = (g: string) => history.findLastIndex((set) => set.includes(g));
  const picked = [...pool].sort((a, b) => lastOffered(a) - lastOffered(b) || order(a) - order(b)).slice(0, OPTIONS_COUNT);
  return picked.sort((a, b) => order(a) - order(b)).map((value, i) => ({ n: (i + 1) as OptionNumber, value, label: optionLabel(value) }));
}

// A message that is an option's number alone ("2", "#3", " # 1 "), or null. Given the vote's options, only the
// number of one of them: a vote of 1 or 2 options (#569) reads "3" as no number at all.
const NUMBER = /^\s*#?\s*([1-3])\s*$/;
export function optionNumber(text: string, options?: readonly VoteOption[] | null): OptionNumber | null {
  const m = NUMBER.exec(text);
  if (!m) return null;
  const n = Number(m[1]) as OptionNumber;
  return !options || options.some((o) => o.n === n) ? n : null;
}

// Whether a genre vote ("rock", "cumbia/villera") is for one of the options: a style votes for its genre's.
export function inOptions(value: string, options: readonly VoteOption[]): boolean {
  const { genre } = splitGenre(value);
  return options.some((o) => o.value === genre);
}

// The genre vote a message gives against the options (the value music.genre counts: "rock", "cumbia/villera"), or
// null: the number of an option alone, or a genre (or one of its styles) the classifier reads that is an option.
// Anything else, a genre outside the options included, gives no genre vote.
export function readOption(text: string, options: readonly VoteOption[]): string | null {
  if (NUMBER.test(text)) return options.find((o) => o.n === optionNumber(text, options))?.value ?? null;
  const music = understand(text).music;
  if (!music?.genre) return null;
  const value = genreValue(music.genre, music.style);
  return inOptions(value, options) ? value : null;
}
