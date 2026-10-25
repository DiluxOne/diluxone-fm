// YouTube API Services policy: data derived from the API is kept at most 30 days. A production radio that has
// been running for months starts with old files in its data directory; after it starts and prunes, nothing
// derived from the chat and older than 30 days may be left.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startStack, until, type Stack } from "./stack";

const DAY = 86_400_000;
const argentinaDate = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

let stack: Stack;
const old = argentinaDate(Date.now() - 31 * DAY);
const recent = argentinaDate(Date.now() - 29 * DAY);

test.beforeAll(async () => {
  stack = await startStack("production", {}, (dataDir) => {
    const stats = path.join(dataDir, "stats");
    fs.mkdirSync(stats, { recursive: true });
    for (const date of [old, recent]) {
      fs.writeFileSync(path.join(stats, `${date}.json`), JSON.stringify({ date, rounds: 7, messages: 40, valid: 30, requests: { "mas olas": 12, "que duerma estelita": 5 } }));
    }
  });
});
test.afterAll(async () => stack?.stop());

test("the daily summary keeps counts but drops chat-derived request labels older than 30 days", async () => {
  const read = (date: string) => JSON.parse(fs.readFileSync(path.join(stack.dataDir, "stats", `${date}.json`), "utf8"));
  await until(() => Object.keys(read(old).requests).length === 0);
  expect(read(old)).toMatchObject({ rounds: 7, messages: 40, valid: 30, requests: {} });
  expect(read(recent).requests).toEqual({ "mas olas": 12, "que duerma estelita": 5 });

  // Nothing older than 30 days anywhere in the stats still carries a label.
  for (const name of fs.readdirSync(path.join(stack.dataDir, "stats"))) {
    const day = JSON.parse(fs.readFileSync(path.join(stack.dataDir, "stats", name), "utf8"));
    if (day.date < argentinaDate(Date.now() - 30 * DAY)) expect(day.requests ?? {}, name).toEqual({});
  }
});

test("security events (handle and excerpt) older than 30 days are pruned", async () => {
  // Persisted security events land with #56 (controller/store). Once it merges: seed rows dated 31 and 29 days
  // ago through controller/store/repos.ts (not raw SQL), start the stack, and expect only the recent one left.
  test.fixme(true, "#56: security events are not persisted on main yet");
});
