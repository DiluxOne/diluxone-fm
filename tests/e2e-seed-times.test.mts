// The e2e suite's seeded rows of "today" stay on today's Argentina day at any hour. Seeded a minute apart, they fell on
// yesterday when the suite ran just after midnight there, and "Pedidos sin cubrir filters by date" counted one too many.
import test from "node:test";
import assert from "node:assert/strict";
import { argentinaDate } from "../controller/usage.ts";

const load = async () => (await import("../e2e/helpers/seed-times.mts").catch(() => null))?.todayTimes;

test("the rows seeded for today are all on today's Argentina day just after midnight, the newest first", async () => {
  const todayTimes = await load();
  assert.ok(todayTimes, "e2e/helpers/seed-times.mts gives the seed's times");
  for (const time of ["00:00:05", "00:01:10", "00:01:59", "00:29:00"]) {
    const now = Date.parse(`2026-12-30T${time}-03:00`);
    for (const count of [3, 30]) {
      const times = todayTimes(count, now);
      assert.equal(times.length, count);
      assert.deepEqual([...new Set(times.map(argentinaDate))], ["2026-12-30"], `${count} rows at ${time}`);
      assert.ok(times.every((t, i) => i === 0 || t < times[i - 1]), `${count} rows at ${time} are in order`);
    }
  }
});

test("at any other hour they are a minute apart", async () => {
  const todayTimes = await load();
  assert.ok(todayTimes, "e2e/helpers/seed-times.mts gives the seed's times");
  const now = Date.parse("2026-12-30T15:00:00-03:00");
  assert.deepEqual(todayTimes(3, now), [now, now - 60_000, now - 120_000]);
});
