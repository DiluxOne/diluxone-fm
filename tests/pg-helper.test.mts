// The tests' throwaway databases (tests/helpers/pg.mts): each one holds about 200 MB, so a file that kept every test's
// until its end passed 5 GB, and a few such files at once, which is how the parts of CI's `unit` job run them (#568,
// #695), ran the machine out of memory.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import type { Db } from "../controller/store/db.ts";
import { openMigratedDb, openTestDb } from "./helpers/pg.mts";

const answers = (db: Db) => db.one("SELECT 1 AS n").then((r) => r?.n === 1, () => false);

let shared: Db;
let empty: Db;
let migrated: Db;
let usableInCleanup = false;

before(async () => {
  shared = await openTestDb();
});

test("a test's databases work until its own cleanup is over", async (t) => {
  empty = await openTestDb();
  migrated = await openMigratedDb();
  // Registered after the databases: a radio a test stops in its cleanup still writes its last records.
  t.after(async () => {
    usableInCleanup = (await answers(empty)) && (await answers(migrated));
  });
  assert.equal(await answers(empty), true);
  assert.equal(await answers(migrated), true);
});

test("the next test's first database closes the ones of the tests that ended, never one opened outside a test", async () => {
  assert.equal(usableInCleanup, true, "open during the cleanup of the test that opened them");
  const own = await openTestDb();
  const second = await openMigratedDb();
  assert.equal(await answers(empty), false);
  assert.equal(await answers(migrated), false);
  assert.equal(await answers(own), true);
  assert.equal(await answers(second), true, "a test's own databases stay open together");
  assert.equal(await answers(shared), true, "the one opened before the tests is every test's");
});
