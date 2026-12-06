// The beach log (#332) past the scene: the controller forwards a valid line to the public feed in production, the
// feed's schema takes only the template lines, its enums are up to date with scene/activity.js, and the site keeps
// the last lines.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createPublicFeed, checkFeedMessage } from "../controller/public-feed.ts";
import { createState, BEACH_KEPT } from "../site/state.mjs";

const require = createRequire(import.meta.url);
const activity = require("../scene/activity.js");
const build = require("../scripts/build-beach-log.js");

const message = (data: unknown) => ({ v: 1, type: "beach", at: 1_790_000_000_000, seq: 1, data });

test("the feed takes a beach line of its kind's templates, and refuses free text, a name or an extra field", () => {
  assert.deepEqual(checkFeedMessage(message({ kind: "person", text: "Pasa alguien con el mate →" })), { ok: true });
  assert.deepEqual(checkFeedMessage(message({ kind: "fisherman", text: "Llega un pescador al muelle" })), { ok: true });
  for (const data of [
    { kind: "person", text: "Juan entra a la playa para saludarla" },
    { kind: "visit", text: "Ana está con Estelita" },
    { kind: "watchdog", text: "Llega un pescador al muelle" },
    { kind: "person", text: "Pasa alguien con el mate →", author: "Ana" },
    { kind: "person" },
  ]) {
    assert.equal(checkFeedMessage(message(data)).ok, false, JSON.stringify(data));
  }
});

test("the schema's beach enums are every line scene/activity.js can tell, in both copies", () => {
  for (const file of ["../schema/public-feed.schema.json", "../site/public-feed.schema.json"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(build.render(text), text, `${file} is out of date: run node scripts/build-beach-log.js`);
    const schema = JSON.parse(text);
    assert.deepEqual(schema.$defs.beachKind.enum, Object.keys(activity.BEACH_LINES));
    assert.deepEqual(new Set(schema.$defs.beachText.enum), new Set(Object.values(activity.BEACH_LINES).flat()));
  }
  assert.throws(() => build.render("{}"), /beachKind is missing/);
});

test("the feed sends a beach line as {kind, text} only", async () => {
  const sent: string[] = [];
  let timer: (() => void) | null = null;
  const clock = { now: () => 1_790_000_000_000, setTimeout: (fn: () => void) => ((timer = fn), 1), clearTimeout: () => {} };
  const feed = createPublicFeed({ url: "https://radio.example/ingest", token: "t".repeat(40), clock, log: () => {}, fetch: async (_url, init) => (sent.push(init.body), { status: 202 }) });
  feed.beach({ kind: "dog", text: "Pasa un perro suelto (labrador) →", name: "Firulais" } as any);
  feed.beach({ kind: "dog", text: "Firulais pasa" });
  timer!();
  await new Promise((r) => setImmediate(r));
  feed.close();
  const messages = sent.flatMap((b) => JSON.parse(b).messages);
  assert.deepEqual(messages.map((m: any) => m.data), [{ kind: "dog", text: "Pasa un perro suelto (labrador) →" }]);
  assert.equal(feed.counters().dropped.invalid, 1);
});

test("the site keeps the last beach lines, oldest first, across a restart", () => {
  const state = createState({ now: () => 0 });
  for (let i = 1; i <= BEACH_KEPT + 5; i++) state.apply({ v: 1, type: "beach", at: i, seq: i, data: { kind: "bark", text: "Estelita ladró" } });
  const beach = state.shown().beach;
  assert.equal(beach.length, BEACH_KEPT);
  assert.deepEqual(beach[0], { at: 6, kind: "bark", text: "Estelita ladró" });
  assert.equal(beach.at(-1).at, BEACH_KEPT + 5);
});

test("the site's saved beach lines come back after a restart, within the bound; a saved state without them starts empty", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "beach-"));
  try {
    const file = path.join(dir, "state.json");
    const a = createState({ now: () => 0, file });
    a.apply({ v: 1, type: "beach", at: 5, seq: 1, data: { kind: "fisherman", text: "Llega un pescador al muelle" } });
    a.save();
    const b = createState({ now: () => 0, file });
    b.load();
    assert.deepEqual(b.shown().beach, [{ at: 5, kind: "fisherman", text: "Llega un pescador al muelle" }]);
    const older = path.join(dir, "older.json");
    require("node:fs").writeFileSync(older, JSON.stringify({ lastSeq: 3 }));
    const c = createState({ now: () => 0, file: older });
    c.load();
    assert.deepEqual(c.shown().beach, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
