// The best tracks first (#569, C4): pickLibraryTrack keeps weighing the ratings (unrated counts as 3), and between
// tracks of the same rating the latest imported weighs more, never enough to reach a higher rating.
import test from "node:test";
import assert from "node:assert/strict";
import { pickLibraryTrack, type LibraryTrack } from "../controller/library.ts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";

const NOW = Date.parse("2026-12-20T21:00:00-03:00");
// mulberry32: a seeded random whose integer steps stay exact, so the shares are the weights' every run.
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const track = (id: string, rating: number | null, importedAt: string) => ({ ...libraryTrack(id, { rating }), importedAt }) as LibraryTrack;

function counts(tracks: LibraryTrack[], runs = 40_000, seed = 5) {
  const out: Record<string, number> = Object.fromEntries(tracks.map((t) => [t.id, 0]));
  const rng = seeded(seed);
  for (let i = 0; i < runs; i++) out[pickLibraryTrack(tracks, [], NOW, { repeatHours: 3, block: 1 }, rng)!.id]++;
  return out;
}

test("C4: a track rated 5 plays more than one rated 3, and of two with the same rating the latest imported plays more", () => {
  const tracks = [
    track("cumbia-tranqui-01", 5, "2026-12-01T10:00:00.000Z"),
    track("cumbia-tranqui-02", 3, "2026-12-01T10:00:00.000Z"),
    track("cumbia-tranqui-03", 3, "2026-12-18T10:00:00.000Z"),
  ];
  const n = counts(tracks);
  assert.ok(n["cumbia-tranqui-01"] > n["cumbia-tranqui-03"], JSON.stringify(n));
  assert.ok(n["cumbia-tranqui-03"] / n["cumbia-tranqui-02"] > 1.04, `the latest imported plays more: ${JSON.stringify(n)}`);
});

test("C4: recency never lifts a track over a higher rating, and unrated tracks count as 3", () => {
  const tracks = [
    track("rock-arriba-01", 4, "2026-11-01T10:00:00.000Z"),
    track("rock-arriba-02", 3, "2026-12-19T10:00:00.000Z"),
    track("rock-arriba-03", null, "2026-12-19T11:00:00.000Z"),
    track("rock-arriba-04", null, "2026-10-01T10:00:00.000Z"),
  ];
  const n = counts(tracks);
  assert.ok(n["rock-arriba-01"] > n["rock-arriba-02"] && n["rock-arriba-01"] > n["rock-arriba-03"], JSON.stringify(n));
  // Three tracks count as 3: the latest of them plays the most of the three, the oldest the least.
  assert.ok(n["rock-arriba-03"] > n["rock-arriba-02"] && n["rock-arriba-02"] > n["rock-arriba-04"], JSON.stringify(n));
});

test("C4: the repeat rule stays: a track played within repeatHours is not picked while another is free", () => {
  const tracks = [track("pop-arriba-01", 5, "2026-12-19T10:00:00.000Z"), track("pop-arriba-02", 1, "2026-11-01T10:00:00.000Z")];
  const history = [{ id: "pop-arriba-01", at: NOW - 3_600_000, block: 1 }];
  for (let seed = 1; seed < 30; seed++) assert.equal(pickLibraryTrack(tracks, history, NOW, { repeatHours: 3, block: 2 }, seeded(seed))!.id, "pop-arriba-02");
});
