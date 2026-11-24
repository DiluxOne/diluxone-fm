// The keyboard walk of ux.spec.ts (#364): press Tab in batches and read what got focus once per batch, instead of
// a round trip to the page after every press. It stops at the end of the batch that reached every expected control,
// or at `cap` presses, and returns the expected controls never reached, in their order.
export async function walkKeyboard(o: { expected: string[]; press: () => Promise<void>; reached: () => Promise<string[]>; cap: number; batch: number }): Promise<string[]> {
  let pressed = 0;
  let missed = o.expected;
  do {
    const until = Math.min(o.cap, pressed + Math.max(1, o.batch));
    for (; pressed < until; pressed++) await o.press();
    const seen = new Set(await o.reached());
    missed = o.expected.filter((e) => !seen.has(e));
  } while (missed.length > 0 && pressed < o.cap);
  return missed;
}
