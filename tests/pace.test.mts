import test from "node:test";
import assert from "node:assert/strict";
import { Pace, hourlyCap, targetSeconds, type PaceSettings } from "../controller/pace.ts";
import { DEFAULTS, validateSettings, mergeSettings } from "../controller/settings.ts";

const T0 = Date.parse("2026-10-25T21:00:00-03:00");
const S: PaceSettings = { roundSeconds: 180, minSeconds: 60, adaptive: true, earlyRound: true, maxPerHour: null };

// n distinct requesters, spread over the last `overMs`.
function crowd(pace: Pace, n: number, at: number, overMs = 60_000, prefix = "@p") {
  for (let i = 0; i < n; i++) pace.seen({ author: `${prefix}${i}`, text: "más cumbia" }, at - overMs + Math.round((i * overMs) / n));
}

test("traffic maps to an interval, clamped to [min, default]", () => {
  assert.equal(targetSeconds(0, S), 180);
  assert.equal(targetSeconds(4.5, S), 180);
  assert.equal(targetSeconds(5, S), 120);
  assert.equal(targetSeconds(14, S), 120);
  assert.equal(targetSeconds(15, S), 90);
  assert.equal(targetSeconds(29, S), 90);
  assert.equal(targetSeconds(30, S), 60);
  assert.equal(targetSeconds(300, S), 60);
  // A narrow range clamps every step.
  assert.equal(targetSeconds(10, { ...S, roundSeconds: 100 }), 100);
  assert.equal(targetSeconds(20, { ...S, minSeconds: 100 }), 100);
  assert.equal(targetSeconds(40, { ...S, adaptive: false }), 180);
});

test("requesters per minute: distinct authors over the last two minutes, greetings left out", () => {
  const pace = new Pace();
  pace.seen({ author: "@a", text: "más olas" }, T0 - 130_000); // out of the window
  pace.seen({ author: "@b", text: "más olas" }, T0 - 100_000);
  pace.seen({ author: "@b", text: "y cumbia" }, T0 - 50_000); // same author
  pace.seen({ author: "@c", text: "saludos desde Córdoba" }, T0 - 10_000); // a greeting
  pace.seen({ author: "@d", text: "un perro" }, T0 - 5_000);
  assert.equal(pace.perMinute(T0), 1); // @b and @d over two minutes
});

test("shorter at once, longer only after three rounds in a row ask for it", () => {
  const pace = new Pace();
  assert.equal(pace.next(S, T0).seconds, 180);

  crowd(pace, 80, T0, 120_000); // 40 per minute
  let p = pace.next(S, T0);
  assert.equal(p.seconds, 60);
  assert.equal(p.reason, "cada 60 s · 40 personas pidiendo por minuto");

  // The chat goes quiet: 60 s for two more rounds, then the default.
  const later = T0 + 5 * 60_000;
  assert.equal(pace.next(S, later).seconds, 60);
  assert.equal(pace.next(S, later + 60_000).seconds, 60);
  p = pace.next(S, later + 120_000);
  assert.equal(p.seconds, 180);
  assert.equal(p.reason, "cada 180 s · 0 personas pidiendo por minuto");

  // A blip in between resets the count.
  crowd(pace, 60, T0 + 20 * 60_000, 120_000, "@q"); // 30 per minute
  assert.equal(pace.next(S, T0 + 20 * 60_000).seconds, 60);
  crowd(pace, 20, T0 + 22 * 60_000, 120_000, "@r"); // 10 per minute: wants 120
  assert.equal(pace.next(S, T0 + 22 * 60_000).seconds, 60);
  assert.equal(pace.next(S, T0 + 22 * 60_000 + 1).seconds, 60);
  crowd(pace, 60, T0 + 23 * 60_000, 120_000, "@s"); // busy again
  assert.equal(pace.next(S, T0 + 23 * 60_000).seconds, 60);
  crowd(pace, 20, T0 + 30 * 60_000, 120_000, "@t");
  pace.next(S, T0 + 30 * 60_000);
  pace.next(S, T0 + 30 * 60_000 + 1);
  assert.equal(pace.next(S, T0 + 30 * 60_000 + 2).seconds, 120);
});

test("fixed interval when adaptive is off; the budget stretches it back to the default", () => {
  const pace = new Pace();
  crowd(pace, 80, T0, 120_000);
  assert.deepEqual(pace.next({ ...S, adaptive: false }, T0), { seconds: 180, reason: "cada 180 s · fijo", perMinute: 40, stretched: false });
  const tight = pace.next(S, T0, { budgetTight: true });
  assert.equal(tight.seconds, 180);
  assert.equal(tight.stretched, true);
  assert.equal(tight.reason, "cada 180 s · presupuesto de Claude al 80% · 40 personas pidiendo por minuto");
  // Not tight any more: shorter again at once.
  assert.equal(pace.next(S, T0).seconds, 60);
});

test("early round: 20 distinct requesters within 30 s since the last round, never sooner than the minimum", () => {
  const pace = new Pace();
  const last = T0;
  // 19 people: not yet.
  crowd(pace, 19, T0 + 70_000, 20_000);
  assert.equal(pace.earlyAt(S, last, T0 + 70_000), null);
  // The 20th: due at once, because a minute has gone by since the last round.
  pace.seen({ author: "@late", text: "cumbia" }, T0 + 70_000);
  assert.equal(pace.earlyAt(S, last, T0 + 70_000), T0 + 70_000);
  // Twenty people at 20 s after a round: they wait for the minimum.
  const p2 = new Pace();
  crowd(p2, 25, T0 + 20_000, 15_000);
  assert.equal(p2.earlyAt(S, last, T0 + 20_000), T0 + 60_000);
  // Requesters from before the last round already had their round; greetings do not count.
  const p3 = new Pace();
  crowd(p3, 25, T0 - 1000, 15_000);
  for (let i = 0; i < 25; i++) p3.seen({ author: `@g${i}`, text: "saludos desde Mar de Ajó" }, T0 + 50_000);
  assert.equal(p3.earlyAt(S, last, T0 + 70_000), null);
  // Off by setting, or while the budget is tight.
  assert.equal(pace.earlyAt({ ...S, earlyRound: false }, last, T0 + 70_000), null);
  assert.equal(pace.earlyAt(S, last, T0 + 70_000, { budgetTight: true }), null);
});

test("the hourly cap is 3600 / min unless a lower one is set by hand", () => {
  assert.equal(hourlyCap(S), 60);
  assert.equal(hourlyCap({ ...S, minSeconds: 90 }), 40);
  assert.equal(hourlyCap({ ...S, maxPerHour: 20 }), 20);
  assert.equal(hourlyCap({ ...S, maxPerHour: 200 }), 60);
  assert.equal(hourlyCap({ ...S, adaptive: false }), 20); // fixed: 3600 / default
  assert.equal(hourlyCap({ ...S, adaptive: false, maxPerHour: 12 }), 12);
});

test("settings: the new round settings and 30 ≤ min ≤ default ≤ 600", () => {
  assert.deepEqual(
    { ...DEFAULTS.rounds, repliesPerDay: undefined },
    { roundSeconds: 180, minSeconds: 60, adaptive: true, earlyRound: true, maxPerHour: null, repliesPerDay: undefined },
  );
  const ok = (rounds: object) => { const r = validateSettings(mergeSettings(DEFAULTS, { rounds } as any)); return r.ok ? [] : r.errors; };
  assert.deepEqual(ok({ minSeconds: 30, roundSeconds: 600 }), []);
  assert.deepEqual(ok({ minSeconds: 120, roundSeconds: 120, maxPerHour: 10 }), []);
  assert.ok(ok({ minSeconds: 29 }).length);
  assert.ok(ok({ roundSeconds: 601 }).length);
  assert.match(ok({ minSeconds: 200, roundSeconds: 180 }).join(), /minSeconds/);
  assert.ok(ok({ adaptive: "yes" }).length);
  assert.ok(ok({ earlyRound: 1 }).length);
  assert.ok(ok({ maxPerHour: 0 }).length);
});
