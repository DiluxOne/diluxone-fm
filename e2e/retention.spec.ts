// YouTube API Services policy: data derived from the API is kept at most 30 days. A production radio that has
// been running for months starts with old records in its PostgreSQL database (seeded through the store's own API by
// e2e/helpers/records.mts); after it starts and runs its daily prune, nothing derived from the chat and older
// than 30 days may be left.
import { execFileSync } from "node:child_process";
import { test, expect } from "./fixtures";
import { ROOT, startStack, until, type Stack } from "./stack";

const DAY = 86_400_000;
const HELPER = "e2e/helpers/records.mts";
const records = (...args: string[]) => execFileSync(process.execPath, [HELPER, ...args], { cwd: ROOT, encoding: "utf8" });

let stack: Stack;
type Seen = { security: { at: number; author: string; excerpt: string }[]; rounds: { at: number; labels: string[] }[]; daily: { date: string; requests: string[] }[] };
const inspect = (): Seen => JSON.parse(records("inspect", stack.dataDir));
const old = (at: number) => at < Date.now() - 30 * DAY;

test.beforeAll(async () => {
  stack = await startStack("production", {}, (dataDir) => {
    records("seed", dataDir, "45", "31", "29", "2");
  });
});
test.afterAll(async () => stack?.stop());

test("security events (handle and excerpt) older than 30 days are pruned", async () => {
  // The radio records events of its own as it starts (the local door): only the seeded ones count here.
  const seeded = () => inspect().security.filter((e) => e.author?.startsWith("@troll_"));
  await until(() => seeded().length === 2, 15_000);
  expect(seeded().map((e) => e.author).sort()).toEqual(["@troll_2", "@troll_29"]);
  expect(inspect().security.filter((e) => old(e.at))).toEqual([]);
});

test("request labels from the chat older than 30 days are stripped from rounds and the daily summary; counts stay", async () => {
  const cutoff = new Date(Date.now() - 30 * DAY - 3 * 3_600_000).toISOString().slice(0, 10);
  await until(() => inspect().rounds.filter((r) => old(r.at) && r.labels.length).length === 0, 15_000);
  const { rounds, daily } = inspect();
  // Rounds are kept for the rounds window (365 days), without labels once older than 30.
  expect(rounds).toHaveLength(4);
  expect(rounds.filter((r) => old(r.at) && r.labels.length)).toEqual([]);
  expect(rounds.filter((r) => !old(r.at)).map((r) => r.labels).sort()).toEqual([["mas olas 2"], ["mas olas 29"]]);
  expect(daily.filter((d) => d.date < cutoff && d.requests.length)).toEqual([]);
  expect(daily.filter((d) => d.requests.length).map((d) => d.requests).sort()).toEqual([["mas olas 2"], ["mas olas 29"]]);
});
