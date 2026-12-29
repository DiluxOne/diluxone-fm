// C3 (#594): two stations' rows in one database; every repository reads only the running station's rows (rounds,
// tracks, costs, security, audit, daily), and one station's spend never turns another's Claude off.
import test from "node:test";
import assert from "node:assert/strict";
import { BudgetWatch } from "../controller/costs.ts";
import { DEFAULTS } from "../controller/settings.ts";
import { Storage } from "../controller/storage.ts";
import { openTestDb } from "./helpers/pg.mts";
import { ensureStation, migrate } from "../controller/store/migrations.ts";

const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const NOW = ar("2026-11-10T12:00:00");
const RANGE = { from: "2026-11-10", to: "2026-11-10" };

async function twoStations() {
  const db = await openTestDb();
  await migrate(db);
  await ensureStation(db, "villa-gesell");
  return { db, a: Storage.fromDb(db, "mar-de-ajo"), b: Storage.fromDb(db, "villa-gesell") };
}

const round = (at: number, screen: string) => ({
  at, round: 1, mode: "brain", accepted: [{ author: "x", text: "hola" }], dropped: [], greetings: [],
  decision: { groups: [{ request: "cumbia", votes: 1, applied: true }], scene: { waves: 0.5 }, music: { genre: "cumbia" }, screen },
});
const call = (at: number, costUsd: number) => ({
  at, kind: "round" as const, model: "unknown-model", engine: "api" as const, billing: "api" as const, durationMs: 100,
  inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd, ok: true, usageLimit: false,
});
const track = (at: number, title: string) => ({ at, number: 1, bpm: 90, source: "procedural" as const, sheet: { title, genre: "cumbia", vibe: "chill" } });

test("rounds: each station reads only its own", async () => {
  const { a, b } = await twoStations();
  await a.recordRound(round(NOW - 1000, "en Mar de Ajó"));
  const idB = await b.recordRound(round(NOW - 2000, "en Villa Gesell"));
  const pageA = await a.rounds({ ...RANGE }, NOW);
  assert.deepEqual(pageA.items.map((r) => r.screen), ["en Mar de Ajó"]);
  assert.equal(pageA.total, 1);
  assert.equal(await a.round(idB), null, "another station's round is not found by id");
  assert.equal((await b.round(idB))!.screen, "en Villa Gesell");
});

test("tracks: the Listening room, the ratings and the repertoire stay per station", async () => {
  const { a, b } = await twoStations();
  const ta = await a.recordTrack(track(NOW - 1000, "Ola uno"));
  const tb = await b.recordTrack(track(NOW - 2000, "Ola dos"));
  assert.deepEqual((await a.tracks({})).items.map((t) => t.title), ["Ola uno"]);
  assert.equal((await a.tracks({})).total, 1);
  assert.equal(await a.rateTrack(tb, 5, NOW), null, "rating another station's track finds nothing");
  assert.equal(await a.trackSheet(tb), null);
  assert.equal(await a.recordReplay(tb, { at: NOW, number: 2 }), false);
  await b.rateTrack(tb, 5, NOW);
  assert.deepEqual((await a.ratedSheets("cumbia", "chill")).best, []);
  assert.equal((await b.ratedSheets("cumbia", "chill")).best.length, 1);
  assert.ok(ta > 0);
});

test("costs: the calls, the report and the budget are per station; one station's spend never stops another", async () => {
  const { a, b } = await twoStations();
  await b.recordCall(call(NOW - 1000, 50)); // far over both caps, on the other station
  await a.recordCall(call(NOW - 2000, 0.01));
  assert.equal((await a.calls({ startMs: NOW - 86_400_000, endMs: NOW })).length, 1);
  const report = await a.costs(RANGE, DEFAULTS, "api", NOW);
  assert.equal(report.days[0].claude.calls.rounds, 1);
  const checkA = await new BudgetWatch(a).check(DEFAULTS, NOW);
  assert.equal(checkA.stopUntil, null, "Mar de Ajó keeps Claude on");
  assert.deepEqual(checkA.events, []);
  const checkB = await new BudgetWatch(b).check(DEFAULTS, NOW);
  assert.ok(checkB.stopUntil, "Villa Gesell is over its own cap");
  assert.equal((await a.security.page({ ...RANGE }, NOW)).total, 0, "the other station's budget events are not this one's");
});

test("security: events, their counts per day and retention per station", async () => {
  const { a, b } = await twoStations();
  await a.security.record({ at: NOW - 1000, type: "spam_link", author: "@a" });
  await b.security.record({ at: NOW - 1000, type: "injection", author: "@b" });
  await b.security.record({ at: NOW - 40 * 86_400_000, type: "injection", author: "@old" });
  const page = await a.security.page({ ...RANGE }, NOW);
  assert.deepEqual(page.items.map((e) => e.type), ["spam_link"]);
  assert.equal(await a.security.happenedOn("2026-11-10", "injection"), false);
  assert.deepEqual((await a.stats(RANGE, NOW)).days[0].security.byType, { spam_link: 1 });
  // A's retention never deletes B's rows.
  await a.prune({ roundsDays: 1, securityDays: 1, auditDays: 1 }, NOW + 10 * 86_400_000);
  assert.equal((await b.security.page({ from: "2026-09-01", to: "2026-11-10" }, NOW)).total, 2);
});

test("audit: each station's entries, plus those that belong to no station", async () => {
  const { db, a, b } = await twoStations();
  await a.audit({ at: NOW - 1000, actor: "dilo@a", action: "settings.update" });
  await b.audit({ at: NOW - 1000, actor: "dilo@b", action: "settings.update" });
  await db.query("INSERT INTO admin_audit (station_id, at, day, actor, action, details) VALUES (NULL, $1, '2026-11-10', 'dilo@all', 'station.add', '{}')", [NOW - 500]);
  const page = await a.auditPage({ ...RANGE }, NOW);
  assert.deepEqual(page.items.map((e) => e.actor).sort(), ["dilo@a", "dilo@all"]);
  assert.equal(page.total, 2);
  assert.equal((await db.one<{ station_id: string }>("SELECT station_id FROM admin_audit WHERE actor = 'dilo@a'"))!.station_id, "mar-de-ajo");
});

test("daily: the summary of one day is per station", async () => {
  const { a, b } = await twoStations();
  await a.dailyStore().save({ date: "2026-11-10", rounds: 3 } as any);
  await b.dailyStore().save({ date: "2026-11-10", rounds: 7 } as any);
  assert.equal(((await a.dailyStore().load("2026-11-10")) as any).rounds, 3);
  assert.equal(((await b.dailyStore().load("2026-11-10")) as any).rounds, 7);
  assert.equal((await a.stats(RANGE, NOW)).totals.rounds, 3);
});

test("the other tables: uncovered requests, the backlog, reviews and demo ratings per station", async () => {
  const { a, b } = await twoStations();
  await b.recordUncovered({ at: NOW, uncovered: [{ kind: "artist", name: "Alguien", mapped_to: null, votes: 2 }] });
  assert.deepEqual((await a.uncovered({ ...RANGE }, NOW)).items, []);
  await b.promoteUncovered("artist", "Alguien", NOW);
  assert.deepEqual(await a.backlog(), []);
  await b.addReview({ at: NOW, text: "cumbia", understood: {}, expected: { intents: ["music"] } });
  assert.deepEqual(await a.reviews(), []);
  await b.rateDemo("cuarteto", null, 4, NOW);
  assert.deepEqual((await a.demoRatings()).items, []);
  assert.equal((await b.demoRatings()).items.length, 1);
});
