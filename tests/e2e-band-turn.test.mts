// How long the e2e suite waits for a line's turn on the band after a block's moments (#646): "Suena: salsa tranqui"
// comes after "Arranca un bloque de salsa tranqui" and "♪ Salsa tranqui", and a fixed 30 s was not always enough. The
// limit is worked out from the strip's own seconds, and checked here on the real strip (scene/ticker.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ticker = require("../scene/ticker.js");
const stripMessages = require("../scene/strip-messages.js");

const load = async () => (await import("../e2e/helpers/band-turn.mts").catch(() => null)) as typeof import("../e2e/helpers/band-turn.mts") | null;

const T0 = 1_000_000;
const BLOCK = T0 + 100_000; // the block starts with the band's idle line up
const TICK = 100;

// The band as e2e/library-only-genres.spec.ts sets it: only "Suena:", every 10 s and for 60 s.
const PLAYING_ONLY = stripMessages.defaults().map((m: any) => (m.id === "playing" ? { ...m, everySec: 10, showSec: 60 } : { ...m, enabled: false }));

// How long after a block starts the band says `Suena: salsa` (null when it never does within `limit`), and the lines
// it showed. `hides`: Estelita covers each moment just before its end, so it starts over while it is not stale.
function wait({ limit, says = "Suena: salsa tranqui", hides = false }: { limit: number; says?: string; hides?: boolean }) {
  const strip = ticker.createStrip({ start: T0, tips: () => null });
  strip.setMessages(PLAYING_ONLY, T0);
  strip.playing("Suena: rock tranqui");
  for (let t = T0; t < BLOCK; t += TICK) strip.current(t);
  assert.equal(strip.current(BLOCK)?.text, "Suena: rock tranqui");
  strip.round("Arranca un bloque de salsa tranqui", BLOCK);
  strip.playing(says);
  strip.track("♪ Salsa tranqui", BLOCK);
  const shown: string[] = [];
  for (let t = BLOCK; t <= BLOCK + limit; t += TICK) {
    const line = strip.current(t);
    if (line && line.text !== shown.at(-1)) shown.push(line.text);
    if (line && /^Suena: salsa tranqui/i.test(line.text)) return { ms: t - BLOCK, shown };
    if (hides && line && line.kind !== "tip" && t >= line.until - TICK) strip.blocked(t);
  }
  return { ms: null, shown };
}

test("C4: the limit comes from the strip's own seconds: the longest a moment waits, its time on screen and a gap", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/band-turn.mts gives the limit for a line's turn");
  const { MOMENT_MS, STALE_MS, GAP_MS } = ticker;
  assert.equal(helper.bandTurnMs(["track"]), STALE_MS.track + MOMENT_MS.track + GAP_MS);
  assert.equal(helper.bandTurnMs(["round", "track"]), Math.max(STALE_MS.round + MOMENT_MS.round, STALE_MS.track + MOMENT_MS.track) + GAP_MS);
  assert.equal(helper.bandTurnMs(["round", "track"]), 56_500);
  assert.throws(() => helper.bandTurnMs(["tip"]), /tip/, "a line with no seconds of its own gives no limit, never NaN");
});

test("C4: the salsa line comes within the limit, after the block's moments, even when each moment starts over", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/band-turn.mts gives the limit for a line's turn");
  const limit = helper.bandTurnMs(["round", "track"]);
  const clear = wait({ limit });
  assert.deepEqual(clear.shown, ["Arranca un bloque de salsa tranqui", "♪ Salsa tranqui", "Suena: salsa tranqui"]);
  assert.ok(clear.ms !== null && clear.ms > 20_000, `after both moments: ${clear.ms} ms`);
  const hidden = wait({ limit, hides: true });
  assert.ok(hidden.ms !== null, `never said it: ${hidden.shown.join(" | ")}`);
  assert.ok(hidden.ms > 30_000, `longer than the fixed 30 s it had: ${hidden.ms} ms`);
});

test("C4: a band that never says the salsa is still caught at the limit", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/band-turn.mts gives the limit for a line's turn");
  for (const hides of [false, true]) {
    const other = wait({ limit: helper.bandTurnMs(["round", "track"]) + 20_000, says: "Suena: rock tranqui", hides });
    assert.equal(other.ms, null);
    assert.ok(other.shown.includes("Suena: rock tranqui"), other.shown.join(" | "));
  }
});
