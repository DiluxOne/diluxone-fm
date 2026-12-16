// The closed vote (#486, docs/SPEC.md 4.4): each block's music vote offers three numbered options, chosen in code
// among the genres the library can play (controller/library.ts `eligibleGenres`), and the chat answers with the
// number or the name. Pure functions: the runner (controller/round.ts) keeps the options and what was offered, and
// the controller wires the library and the settings in. With fewer than 3 eligible genres the vote is the open one.
import genres from "../scene/genres.js";
import { splitGenre } from "./decide.ts";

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
export function chooseOptions(eligible: readonly string[], onAir: string, history: readonly (readonly string[])[]): VoteOption[] | null {
  const known = [...new Set(eligible)].filter((g) => order(g) >= 0);
  if (known.length < OPTIONS_COUNT) return null;
  const playing = splitGenre(onAir).genre;
  const pool = known.length > OPTIONS_COUNT ? known.filter((g) => g !== playing) : known;
  const lastOffered = (g: string) => history.findLastIndex((set) => set.includes(g));
  const picked = [...pool].sort((a, b) => lastOffered(a) - lastOffered(b) || order(a) - order(b)).slice(0, OPTIONS_COUNT);
  return picked.sort((a, b) => order(a) - order(b)).map((value, i) => ({ n: (i + 1) as OptionNumber, value, label: optionLabel(value) }));
}
