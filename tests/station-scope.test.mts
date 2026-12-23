// C3 (#594): two stations' rows in one database; every repository reads only the running station's rows, and one
// station's spend never turns another's Claude off.
import test from "node:test";
import assert from "node:assert/strict";
import { Storage } from "../controller/storage.ts";
import { BudgetWatch } from "../controller/costs.ts";
import { SettingsStore } from "../controller/settings.ts";
import { stationId } from "../controller/store/db.ts";
import { openTestDb } from "./helpers/pg.mts";
import { emptyDay } from "../controller/usage.ts";

const at = Date.parse("2026-10-24T21:00:00-03:00");
const window = { from: "2026-10-24", to: "2026-10-24" };
const sheet = (title: string) => ({ title, genre: "cumbia", vibe: "chill", key: "C", mode: "major", bars: 8 });

async function two() {
  const db = await openTestDb();
  const a = await Storage.fromDb(db, "mar-de-ajo");
  const b = await Storage.fromDb(db, "villa-gesell");
  return { db, a, b };
}

// Writes the same kinds of rows for a station, marked with its name.
async function fill(s: Storage, mark: string, costUsd: number) {
  await s.recordRound({ at, round: 1, mode: "brain", accepted: [], dropped: [], greetings: [], decision: { groups: [], scene: {}, music: {}, screen: mark } } as any);
  await s.security.record({ at, type: "injection", author: `@${mark}`, excerpt: mark });
  await s.audit({ at, actor: `${mark}@example.com`, action: "settings.update" });
  await s.recordCall({ at, kind: "round", model: "claude-sonnet-4-5", engine: "api", billing: "api", durationMs: 10, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd, ok: true, usageLimit: false });
  await s.dailyStore().save({ ...emptyDay("2026-10-24"), rounds: mark.length });
  await s.recordUncovered({ at, uncovered: [{ kind: "artist", name: `artista ${mark}`, mapped_to: null, votes: 1 }] });
  await s.promoteUncovered("artist", `artista ${mark}`, at);
  await s.addReview({ at, text: `texto ${mark}`, understood: {}, expected: { intents: ["music"] } });
  const track = await s.recordTrack({ at, number: 1, sheet: sheet(`tema ${mark}`), bpm: 96, source: "procedural" });
  await s.rateTrack(track, 5, at);
  await s.recordReplay(track, { at: at + 1, number: 2 });
  await s.recordLibraryTrack({ at, number: 3, libraryId: `lib-${mark}`, genre: "pop", vibe: "chill", bpm: 100, title: "Pop tranqui" });
  await s.rateDemo("cuarteto", null, mark === "a" ? 4 : 2, at);
  return track;
}

test("FM_STATION_ID names the station: mar-de-ajo by default, and only a short slug", () => {
  assert.equal(stationId({}), "mar-de-ajo");
  assert.equal(stationId({ FM_STATION_ID: "villa-gesell" }), "villa-gesell");
  assert.throws(() => stationId({ FM_STATION_ID: "x'; DROP TABLE rounds;--" }), /FM_STATION_ID/);
});

test("a new station is added at start, with its id as its name", async () => {
  const { db, b } = await two();
  try {
    assert.equal(b.station, "villa-gesell");
    assert.deepEqual(await db.many("SELECT id, name FROM stations ORDER BY id"), [{ id: "mar-de-ajo", name: "Mar de Ajó" }, { id: "villa-gesell", name: "villa-gesell" }]);
  } finally {
    await db.close();
  }
});

test("rounds, tracks, costs, security, audit and daily each read only the running station's rows", async () => {
  const { db, a, b } = await two();
  try {
    const trackA = await fill(a, "a", 0.5);
    const trackB = await fill(b, "bb", 3);
    // rounds
    assert.deepEqual((await a.rounds(window, at)).items.map((r) => r.screen), ["a"]);
    assert.deepEqual((await b.rounds(window, at)).items.map((r) => r.screen), ["bb"]);
    const roundB = (await b.rounds(window, at)).items[0].id;
    assert.equal(await a.round(roundB), null, "another station's round is not found by id");
    // tracks, their sheets, ratings, replays, the repertoire and the library
    assert.deepEqual((await a.tracks({})).items.map((t) => t.title), ["Pop tranqui", "tema a"]);
    assert.equal((await a.tracks({})).total, 2);
    assert.equal((await a.tracks({})).items[1].plays, 1);
    assert.equal(await a.trackSheet(trackB), null);
    assert.equal(await a.rateTrack(trackB, 1, at), null, "another station's track cannot be rated");
    assert.equal(await a.recordReplay(trackB, { at, number: 9 }), false);
    assert.deepEqual((await a.ratedSheets("cumbia", "chill")).best.map((r) => r.sheet.title), ["tema a"]);
    assert.deepEqual((await a.repertoire({ genre: "cumbia", vibe: "chill", profile: null, minRating: 4, since: at + 1, limit: 5 })).map((r) => r.id), [], "played since");
    assert.deepEqual((await b.repertoire({ genre: "cumbia", vibe: "chill", profile: null, minRating: 4, since: at + 10_000, limit: 5 })).map((r) => r.id), [trackB]);
    assert.deepEqual((await a.libraryPlays(0)).map((p) => p.id), ["lib-a"]);
    assert.equal(await a.libraryIdOf(trackA), null);
    assert.deepEqual((await a.demoRatings()).items.map((d) => d.rating), [4]);
    // costs: the calls, the report and the budget
    assert.deepEqual((await a.calls({ startMs: 0, endMs: at + 1 })).map((c) => c.costUsd), [0.5]);
    const settings = new SettingsStore().get();
    const report = await a.costs(window, settings, "api", at + 1);
    assert.equal(report.days[0].claude.calls.rounds, 1);
    // security
    assert.deepEqual((await a.security.page(window, at)).items.map((e) => e.actor), ["@a"]);
    assert.ok(!(await a.security.csv(window, at)).includes("@bb"));
    assert.deepEqual((await a.stats(window, at)).days[0].security.total, 1);
    // audit, with an entry of no station visible to both
    await db.query("INSERT INTO admin_audit (station_id, at, day, actor, action, details) VALUES (NULL, $1, '2026-10-24', 'root', 'stations.create', '{}')", [at]);
    assert.deepEqual((await a.auditPage(window, at)).items.map((e) => e.actor).sort(), ["a@example.com", "root"]);
    assert.deepEqual((await b.auditPage(window, at)).items.map((e) => e.actor).sort(), ["bb@example.com", "root"]);
    // daily
    assert.equal((await a.dailyStore().load("2026-10-24"))!.rounds, 1);
    assert.equal((await b.dailyStore().load("2026-10-24"))!.rounds, 2);
    assert.equal((await a.stats(window, at)).days[0].rounds, 1);
    // requests we don't cover, the backlog and the review cases
    assert.deepEqual((await a.uncovered(window, at)).items.map((u) => u.name), ["artista a"]);
    assert.deepEqual((await a.backlog()).map((r) => r.name), ["artista a"]);
    const backlogB = (await b.backlog())[0].id;
    assert.equal(await a.setBacklogStatus(backlogB, "agregado", at), false);
    assert.deepEqual((await a.reviews()).map((r) => r.text), ["texto a"]);
    assert.equal(await a.deleteReview((await b.reviews())[0].id), false);
  } finally {
    await db.close();
  }
});

test("one station's spend never turns another's Claude off", async () => {
  const { db, a, b } = await two();
  try {
    const settings = new SettingsStore().get();
    const call = { at, kind: "round" as const, model: "claude-sonnet-4-5", engine: "api" as const, billing: "api" as const, durationMs: 10, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, ok: true, usageLimit: false };
    await b.recordCall({ ...call, costUsd: settings.budget.dailyUsd * 2 });
    await a.recordCall({ ...call, costUsd: 0.01 });
    assert.ok((await new BudgetWatch(b).check(settings, at + 1)).stopUntil, "the station that spent stops");
    const forA = await new BudgetWatch(a).check(settings, at + 1);
    assert.equal(forA.stopUntil, null);
    assert.deepEqual(forA.events, []);
    assert.equal((await new BudgetWatch(a).spent(at + 1)).todayUsd, 0.01);
  } finally {
    await db.close();
  }
});

test("retention deletes only the running station's old rows", async () => {
  const { db, a, b } = await two();
  try {
    await fill(a, "a", 0);
    await fill(b, "bb", 0);
    const later = at + 400 * 86_400_000;
    const removed = await a.prune({ roundsDays: 365, securityDays: 30, auditDays: 365 }, later);
    assert.ok(removed.rounds > 0 && removed.security > 0 && removed.tracks > 0);
    assert.equal((await a.rounds(window, at)).total, 0);
    assert.equal((await b.rounds(window, at)).total, 1);
    assert.equal((await b.security.page(window, at)).total, 1);
    assert.equal((await b.tracks({})).total, 2);
  } finally {
    await db.close();
  }
});
