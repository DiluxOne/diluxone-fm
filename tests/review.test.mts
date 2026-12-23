import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, mergeSettings, validateSettings } from "../controller/settings.ts";
import { RoundRunner } from "../controller/round.ts";
import { openTestStorage } from "./helpers/pg.mts";

const ar = (iso: string) => Date.parse(`${iso}-03:00`);

test("review is opt-in and keeps chat text 30 days at most", () => {
  assert.equal(DEFAULTS.review.enabled, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { review: { enabled: true, days: 30 } })).ok, true);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { review: { days: 31 } })).ok, false);
});

test("a case keeps the text without handles, only known expected values, and exports as a golden-dataset line", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  const c = await s.addReview({
    at: ar("2026-10-24T21:00:00"),
    text: "@mar_azul bossita para la tarde",
    understood: { reading: ["chatter"] },
    expected: { music: { genre: "bossa", tempo: "x" }, scene: { estelita: "volar" } },
    note: "diminutivo",
  });
  assert.equal(c.text, "bossita para la tarde");
  assert.deepEqual(c.expected, { music: { genre: "bossa" }, intents: ["music"] });
  const line = JSON.parse(await s.reviewsJsonl());
  assert.deepEqual(line, { id: `r${c.id}`, text: "bossita para la tarde", expect: { music: { genre: "bossa" }, intents: ["music"] }, tags: ["review"], note: "diminutivo" });
  // "No pedía nada"
  assert.deepEqual((await s.addReview({ at: ar("2026-10-24T21:01:00"), text: "qué linda la tarde", understood: {}, expected: { intents: ["chatter"] } })).expected, { intents: ["chatter"] });
  await assert.rejects(s.addReview({ at: 0, text: "@solo", understood: {}, expected: {} }), /text/);
});

test("cases go after the days chosen, never more than 30", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  await s.addReview({ at: ar("2026-10-10T12:00:00"), text: "viejo", understood: {}, expected: {} });
  await s.addReview({ at: ar("2026-10-24T12:00:00"), text: "nuevo", understood: {}, expected: {} });
  const now = ar("2026-10-25T03:00:00");
  assert.equal((await s.prune({ roundsDays: 365, securityDays: 30, auditDays: 365, reviewDays: 7 }, now)).reviews, 1);
  assert.deepEqual((await s.reviews()).map((r) => r.text), ["nuevo"]);
  await s.addReview({ at: ar("2026-09-01T12:00:00"), text: "muy viejo", understood: {}, expected: {} });
  assert.equal((await s.prune({ roundsDays: 365, securityDays: 30, auditDays: 365, reviewDays: 90 }, now)).reviews, 1);
  const [only] = await s.reviews();
  assert.equal(await s.deleteReview(only.id), true);
  assert.equal((await s.reviews()).length, 0);
});

test("the round report says what each message was read as (in memory, for the control center)", async () => {
  const runner = new RoundRunner({
    brain: async (input: any) => ({ ok: true, decision: { resolved: input.messages.length ? [{ id: input.messages[0].id, genre: "cumbia" }] : [], screen: "x", chat_reply: null }, durationMs: 1 }),
    broadcast: () => {},
    reply: () => {},
    maxPerHour: 100,
  });
  runner.receive({ id: "1", author: "@a", text: "más olas", at: 0 });
  runner.receive({ id: "2", author: "@b", text: "algo de los wachiturros", at: 0 });
  const report = await runner.runRound();
  assert.deepEqual(report.readings?.find((r) => r.author === "@a")?.reading, ["waves=up"]);
  assert.deepEqual(report.readings?.find((r) => r.author === "@b")?.brain, ["genre=cumbia"]);
});
