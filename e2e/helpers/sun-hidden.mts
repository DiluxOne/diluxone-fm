// Whether the scene's sky hides the sun, from the luminance (0 to 1) of five points of where it is at noon (#646).
// One pixel could not say: a drifting cloud or band sits on any single one of them.

// The sun's centre at noon, and four points 20 px left, right, up and down: all inside its disc (34 px of radius,
// SUN_R in scene/frame-math.js), so a drawn sun lights the five.
export const SUN_POINTS: [number, number][] = [[560, 96], [540, 96], [580, 96], [560, 76], [560, 116]];

const LIMIT = 0.08; // how close to the sky's a point is when there is no sun on it
const NEEDED = 3; // of the five

// `luminances`: the five points'; `median`: the median of the sun's own row, away from it (the rest of the sky).
export function sunHidden(luminances: number[], median: number): boolean {
  return luminances.filter((l) => Math.abs(l - median) < LIMIT).length >= NEEDED;
}
