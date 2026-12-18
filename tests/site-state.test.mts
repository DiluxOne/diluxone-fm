// The public site's state (site/state.mjs, #331/#463): every feed message type, the 10 passes and the 8 days it keeps,
// the 24-hour window of attacks (with and without the radio's snapshot as its base), the beach log's cap and order,
// and a restart from state.json (save and load, a missing or broken file an empty start). A fake clock and a temp file.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createState, PASSES_SHOWN, DAYS_SHOWN, BEACH_KEPT } from "../site/state.mjs";

const HOUR = 3_600_000;
const AT = Date.UTC(2026, 11, 17, 15, 0);
const kinds = (link = 0, injection = 0, impersonation = 0, abuse = 0) => ({ link, injection, impersonation, abuse });
const VOTE = { fields: [{ field: "music.genre", onAir: { value: "lofi", label: "lofi" }, values: [{ value: "reggae", label: "reggae", count: 3 }] }] };
const BLOCK = { number: 2, genre: "reggae", style: null, vibe: "chill", bpm: 80, composedBy: null, track: null };
const SPEND = { todayUsd: 0.1, monthUsd: 1, dailyCapUsd: 2, monthlyCapUsd: 30 };
const BRAIN = { status: "on", reason: null };
const WEATHER = { temperature: 21, description: "despejado", precipitation: 0, timeOfDay: "day" };
const day = (date: string, passes = 1) => ({ date, passes, genres: {}, vibes: {}, genreMinutes: {}, blocked: kinds(), tokens: { input: 0, output: 0 }, costUsd: 0 });
const pass = (n: number) => ({ pass: n, messages: n });

function clocked(file = "") {
  let now = AT;
  const state = createState({ now: () => now, file });
  let seq = 0;
  const send = (type: string, data: unknown, at = now) => state.apply({ v: 1, type, at, seq: ++seq, data });
  return { state, send, tick: (ms: number) => (now += ms), at: () => now };
}
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "site-state-")), "data", "state.json");

test("a blank state shows nothing yet, with no attacks", () => {
  const { state } = clocked();
  assert.deepEqual(state.shown(), { vote: null, passes: [], block: null, blocked24h: kinds(), spend: null, brain: null, weather: null, today: null, days: [], beach: [], updatedAt: 0 });
  assert.equal(state.lastSeq(), 0);
});

test("each message type keeps its latest, and an unknown type changes nothing", () => {
  const { state, send } = clocked();
  assert.equal(send("vote", VOTE), true);
  assert.equal(send("block", BLOCK), true);
  assert.equal(send("spend", SPEND), true);
  assert.equal(send("brain", BRAIN), true);
  assert.equal(send("weather", WEATHER), true);
  assert.equal(send("daily", day("2026-12-17", 4)), true);
  assert.equal(send("pass", pass(1)), true);
  assert.equal(send("blocked", { kinds: kinds(1) }), true);
  assert.equal(send("beach", { kind: "bark", text: "Estelita ladró" }), true);
  const shown = state.shown();
  assert.deepEqual(shown.vote, VOTE);
  assert.deepEqual(shown.block, BLOCK);
  assert.deepEqual(shown.spend, SPEND);
  assert.deepEqual(shown.brain, BRAIN);
  assert.deepEqual(shown.weather, WEATHER);
  assert.deepEqual(shown.today, day("2026-12-17", 4));
  assert.deepEqual(shown.passes, [{ at: AT, pass: pass(1) }]);
  assert.deepEqual(shown.blocked24h, kinds(1));
  assert.deepEqual(shown.beach, [{ at: AT, kind: "bark", text: "Estelita ladró" }]);
  assert.equal(shown.updatedAt, AT);
  assert.equal(state.lastSeq(), 9);

  const before = JSON.stringify(state.shown());
  assert.equal(state.apply({ v: 1, type: "nonsense", at: AT, seq: 10, data: {} }), false);
  assert.equal(state.lastSeq(), 10, "its sequence still counts");
  assert.equal(JSON.stringify(state.shown()), before);
});

test("the last sequence never goes back", () => {
  const { state } = clocked();
  state.apply({ v: 1, type: "brain", at: AT, seq: 7, data: BRAIN });
  state.apply({ v: 1, type: "brain", at: AT, seq: 3, data: BRAIN });
  assert.equal(state.lastSeq(), 7);
});

test("the last 10 passes, newest first; a pass at the same time replaces the one there", () => {
  const { state, send, tick } = clocked();
  for (let i = 1; i <= PASSES_SHOWN + 3; i++) {
    send("pass", pass(i));
    tick(300_000);
  }
  const shown = state.shown().passes;
  assert.equal(shown.length, PASSES_SHOWN);
  assert.deepEqual(shown.map((p: { pass: { pass: number } }) => p.pass.pass), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
  const last = shown[0].at;
  send("pass", pass(99), last);
  const again = state.shown().passes;
  assert.equal(again.length, PASSES_SHOWN);
  assert.deepEqual(again[0], { at: last, pass: pass(99) });
  // One that arrives late goes in its place by time.
  send("pass", pass(50), last - 150_000);
  assert.deepEqual(state.shown().passes.slice(0, 3).map((p: { pass: { pass: number } }) => p.pass.pass), [99, 50, 12]);
});

test("the attacks of the last 24 hours, on the site's own window", () => {
  const { state, send, tick } = clocked();
  send("blocked", { kinds: kinds(1, 1) });
  tick(12 * HOUR);
  send("blocked", { kinds: kinds(2, 0, 1, 1) });
  assert.deepEqual(state.shown().blocked24h, kinds(3, 1, 1, 1));
  tick(12 * HOUR); // the first is now 24 h old: out
  assert.deepEqual(state.shown().blocked24h, kinds(2, 0, 1, 1));
  tick(12 * HOUR);
  assert.deepEqual(state.shown().blocked24h, kinds());
});

test("the radio's snapshot is the base of the count: what came before it is in it, what came after is added", () => {
  const { state, send, tick } = clocked();
  send("blocked", { kinds: kinds(5) }); // already counted in the snapshot that follows
  tick(HOUR);
  send("state", { passes: [], blocked24h: kinds(7, 1) });
  assert.deepEqual(state.shown().blocked24h, kinds(7, 1));
  tick(HOUR);
  send("blocked", { kinds: kinds(1, 0, 0, 2) });
  assert.deepEqual(state.shown().blocked24h, kinds(8, 1, 0, 2));
  // The base, 24 h old, no longer counts: only what came after it, while it is inside the window.
  tick(23 * HOUR);
  assert.deepEqual(state.shown().blocked24h, kinds(1, 0, 0, 2));
  tick(2 * HOUR);
  assert.deepEqual(state.shown().blocked24h, kinds());
});

test("a snapshot fills what it carries and keeps the rest", () => {
  const { state, send, tick } = clocked();
  send("vote", VOTE);
  send("block", BLOCK);
  send("spend", SPEND);
  send("brain", BRAIN);
  send("weather", WEATHER);
  tick(1000);
  // An empty snapshot: nothing is lost.
  send("state", { passes: [], blocked24h: kinds() });
  let shown = state.shown();
  assert.deepEqual([shown.vote, shown.block, shown.spend, shown.brain, shown.weather], [VOTE, BLOCK, SPEND, BRAIN, WEATHER]);
  assert.equal(shown.today, null);
  // A full one: each part replaced, its passes merged by time, its day kept.
  const vote = { fields: [] };
  const block = { ...BLOCK, number: 3 };
  const spend = { ...SPEND, todayUsd: 0.5 };
  const brain = { status: "off", reason: "manual" };
  const weather = { ...WEATHER, temperature: 18 };
  send("pass", pass(1), AT);
  send("state", { vote, block, spend, brain, weather, daily: day("2026-12-17", 9), passes: [{ at: AT, pass: pass(2) }, { at: AT + 500, pass: pass(3) }], blocked24h: kinds(0, 0, 1) });
  shown = state.shown();
  assert.deepEqual([shown.vote, shown.block, shown.spend, shown.brain, shown.weather], [vote, block, spend, brain, weather]);
  assert.deepEqual(shown.passes, [{ at: AT + 500, pass: pass(3) }, { at: AT, pass: pass(2) }]);
  assert.deepEqual(shown.today, day("2026-12-17", 9));
  assert.deepEqual(shown.blocked24h, kinds(0, 0, 1));
});

test("today and the last 7 days, newest first; a day sent again replaces itself", () => {
  const { state, send } = clocked();
  const dates = Array.from({ length: DAYS_SHOWN + 2 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  // Out of order: the dates decide, not the order they come in.
  for (const d of [...dates].reverse()) send("daily", day(d));
  let shown = state.shown();
  assert.equal(shown.days.length, DAYS_SHOWN);
  assert.deepEqual(shown.days.map((d: { date: string }) => d.date), dates.slice(-DAYS_SHOWN).reverse());
  assert.equal(shown.today.date, "2026-12-10");
  send("daily", day("2026-12-10", 42));
  shown = state.shown();
  assert.equal(shown.days.length, DAYS_SHOWN);
  assert.equal(shown.today.passes, 42);
  // An old day that comes late falls out at once.
  send("daily", day("2026-11-30"));
  assert.ok(!state.shown().days.some((d: { date: string }) => d.date === "2026-11-30"));
});

test("the beach log keeps its last lines in order, oldest first, up to its cap", () => {
  const { state, send, tick } = clocked();
  for (let i = 0; i < BEACH_KEPT + 5; i++) {
    send("beach", { kind: i % 2 ? "bark" : "person", text: `line ${i}`, extra: "dropped" });
    tick(1000);
  }
  const beach = state.shown().beach;
  assert.equal(beach.length, BEACH_KEPT);
  assert.deepEqual(beach[0], { at: AT + 5000, kind: "bark", text: "line 5" });
  assert.equal(beach.at(-1).text, `line ${BEACH_KEPT + 4}`);
  assert.ok(beach.every((l: { at: number }, i: number) => i === 0 || l.at > beach[i - 1].at));
  // What the page gets is a copy: changing it does not change the state.
  beach.pop();
  assert.equal(state.shown().beach.length, BEACH_KEPT);
});

test("save and load: a restart shows the last state", () => {
  const file = tmp();
  const first = clocked(file);
  first.send("vote", VOTE);
  first.send("block", BLOCK);
  first.send("pass", pass(4));
  first.send("blocked", { kinds: kinds(2) });
  first.send("daily", day("2026-12-17"));
  first.send("beach", { kind: "bark", text: "Estelita ladró" });
  first.state.save();
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(`${file}.tmp`));

  const second = clocked(file);
  second.state.load();
  assert.equal(second.state.lastSeq(), 6);
  assert.deepEqual(second.state.shown(), first.state.shown());
});

test("no file: save and load do nothing", () => {
  const { state, send } = clocked();
  send("vote", VOTE);
  state.save();
  state.load();
  assert.deepEqual(state.shown().vote, VOTE);
});

test("a save that cannot write loses only the restart's memory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-state-"));
  const blocker = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocker, "");
  const { state, send } = clocked(path.join(blocker, "state.json"));
  send("vote", VOTE);
  assert.doesNotThrow(() => state.save());
  assert.deepEqual(state.shown().vote, VOTE);
});

test("load: a missing or broken file is an empty start, and one with no saved state is ignored", () => {
  const file = tmp();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const blank = clocked().state.shown();
  for (const content of [null, "{not json", "null", JSON.stringify({ vote: VOTE }), JSON.stringify({ lastSeq: "7", vote: VOTE })]) {
    if (content === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, content);
    const { state, send } = clocked(file);
    send("brain", BRAIN); // whatever was there before the load
    state.load();
    const shown = state.shown();
    // A file that cannot be read is an empty start; one that reads but is not a saved state is ignored.
    if (content === null || content === "{not json") assert.deepEqual(shown, blank, `${content}: blank`);
    else assert.deepEqual(shown.brain, BRAIN, `${content}: kept as it was`);
    assert.equal(shown.vote, null, `${content}: nothing read`);
  }
});

test("load: a saved beach over the cap is trimmed to its newest lines, and one that is not a list is empty", () => {
  const file = tmp();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = Array.from({ length: BEACH_KEPT + 10 }, (_, i) => ({ at: AT + i, kind: "bark", text: `line ${i}` }));
  fs.writeFileSync(file, JSON.stringify({ lastSeq: 12, beach: lines, vote: VOTE }));
  let s = clocked(file).state;
  s.load();
  assert.equal(s.lastSeq(), 12);
  assert.deepEqual(s.shown().vote, VOTE);
  assert.equal(s.shown().beach.length, BEACH_KEPT);
  assert.equal(s.shown().beach[0].text, "line 10");

  fs.writeFileSync(file, JSON.stringify({ lastSeq: 3, beach: "nope" }));
  s = clocked(file).state;
  s.load();
  assert.deepEqual(s.shown().beach, []);
  assert.deepEqual(s.shown().passes, [], "the missing parts start blank");
});
