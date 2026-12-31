// How long a line of the band (scene/ticker.js) may take to get its turn after a block's moments (#646).
import ticker from "../../scene/ticker.js";

const { MOMENT_MS, STALE_MS, GAP_MS }: { MOMENT_MS: Record<string, number>; STALE_MS: Record<string, number>; GAP_MS: number } = ticker;

// The latest the band is free of moments of these `kinds` ("round", "track"…) that arrived together: one still waiting,
// or hidden halfway by Estelita, may start until it is stale, then stays its own seconds, and a gap follows.
export function bandTurnMs(kinds: string[]): number {
  const ends = kinds.map((kind) => {
    const ms = STALE_MS[kind] + MOMENT_MS[kind];
    if (!Number.isFinite(ms)) throw new Error(`"${kind}" is not a moment of the band`);
    return ms;
  });
  return Math.max(0, ...ends) + GAP_MS;
}
