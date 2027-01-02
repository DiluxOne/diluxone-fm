// The daily summary in the admin's own process (#598): the station counts it and writes it to the records, and the
// admin reads it again instead of keeping what it found at its start.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDay, UsageLog, type DayStats } from "../controller/usage.ts";

const NOW = Date.parse("2026-12-24T21:00:00-03:00");

test("refresh() reads the last days again from the store, over what was kept, and writes nothing", async () => {
  const records = new Map<string, DayStats>([["2026-12-24", { ...emptyDay("2026-12-24"), rounds: 1 }]]);
  const saved: string[] = [];
  const usage = new UsageLog({ store: { load: async (d) => records.get(d) ?? null, save: async (d) => void saved.push(d.date) }, now: () => NOW });
  await usage.preload(2);
  assert.equal(usage.today().rounds, 1);
  records.set("2026-12-24", { ...emptyDay("2026-12-24"), rounds: 7, requests: { cumbia: 3 } });
  records.set("2026-12-23", { ...emptyDay("2026-12-23"), rounds: 4 });
  assert.equal(usage.today().rounds, 1, "nothing changes until it is asked to read again");
  await usage.refresh(2);
  assert.deepEqual(usage.lastDays(2).map((d) => d.rounds), [7, 4]);
  assert.deepEqual(usage.topRequests("2026-12-24"), [{ label: "cumbia", votes: 3 }]);
  assert.deepEqual(saved, []);
});

test("refresh() with no store does nothing", async () => {
  const usage = new UsageLog({ now: () => NOW });
  await usage.refresh();
  assert.equal(usage.today().rounds, 0);
});
