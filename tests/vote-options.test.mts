// The closed vote (#486, controller/vote-options.ts): three numbered options a block, chosen among the genres the
// library can play, rotating; and how a chat message reads against them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chooseOptions, optionNumber, readOption, type VoteOption } from "../controller/vote-options.ts";
import { eligibleGenres, Library } from "../controller/library.ts";
import { libraryTrack, writeLibrary } from "./helpers/library-fixtures.mjs";
import { WebSocket } from "ws";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { SettingsStore } from "../controller/settings.ts";
import { freePorts } from "./helpers/free-ports.mjs";

const values = (o: VoteOption[] | null) => o?.map((x) => x.value) ?? null;

test("C1: with 4 eligible genres a block offers 3 of them, numbered 1 to 3 with their labels", () => {
  const options = chooseOptions(["cumbia", "rock", "pop", "reggae"], "bossa", []);
  assert.ok(options);
  assert.equal(options.length, 3);
  assert.deepEqual(options.map((o) => o.n), [1, 2, 3]);
  for (const o of options) assert.ok(["cumbia", "rock", "pop", "reggae"].includes(o.value));
  assert.equal(new Set(values(options)).size, 3);
  // Labels are the catalog's names (scene/genres.js), never an artist.
  assert.deepEqual(chooseOptions(["cumbia", "rock", "pop"], "bossa", [])!.map((o) => o.label), ["Cumbia", "Rock", "Pop"]);
});

test("C1: over consecutive blocks every eligible genre is offered (the least recently offered first, then catalog order)", () => {
  const eligible = ["cumbia", "rock", "pop", "reggae"];
  const history: string[][] = [];
  const seen = new Set<string>();
  let onAir = "bossa";
  for (let block = 0; block < 2; block++) {
    const options = chooseOptions(eligible, onAir, history)!;
    for (const v of values(options)!) seen.add(v);
    history.push(values(options)!);
    onAir = options[0].value; // the chat picked option 1
  }
  assert.deepEqual([...seen].sort(), [...eligible].sort());
  // And it keeps turning: over many blocks no eligible genre goes unoffered for long.
  const last = new Map<string, number>();
  for (let block = 2; block < 12; block++) {
    const options = chooseOptions(eligible, onAir, history)!;
    for (const v of values(options)!) last.set(v, block);
    history.push(values(options)!);
    onAir = options[2].value;
  }
  for (const g of eligible) assert.ok(last.get(g)! >= 9, `${g} offered recently`);
});

test("C1: with fewer than 3 eligible genres the vote is today's open vote (null)", () => {
  assert.equal(chooseOptions(["cumbia", "rock"], "bossa", []), null);
  assert.equal(chooseOptions([], "bossa", []), null);
  // A genre the catalog does not know is never an option.
  assert.equal(chooseOptions(["cumbia", "rock", "tango"], "bossa", []), null);
});

test("C1: the genre on air is left out with 4 or more eligible genres, and one choice of three with exactly 3", () => {
  for (let i = 0; i < 4; i++) {
    const options = chooseOptions(["cumbia", "rock", "pop", "reggae"], "rock", [["cumbia", "pop", "reggae"]].slice(0, i % 2));
    assert.ok(!values(options)!.includes("rock"));
  }
  assert.deepEqual(values(chooseOptions(["cumbia", "rock", "pop"], "rock", [])), ["cumbia", "rock", "pop"]);
  // A style on air ("cumbia/villera") is its genre on air.
  assert.ok(!values(chooseOptions(["cumbia", "rock", "pop", "reggae"], "cumbia/villera", []))!.includes("cumbia"));
});

test("C1: a genre is eligible when one of its buckets (the genre alone or a style) has minApproved playable tracks for the vibe", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-vote-options-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (prefix: string, n: number, status = "approved") => Array.from({ length: n }, (_, i) => libraryTrack(`${prefix}-${String(i + 1).padStart(2, "0")}`, { status }));
  writeLibrary(dir, [
    ...make("rock-tranqui", 6),
    ...make("pop-tranqui", 5), // one short
    ...make("cumbia-villera-tranqui", 6), // only a style of cumbia
    ...make("jazz-arriba", 6), // another vibe
    ...make("reggae-tranqui", 6, "pending"), // not approved
  ]);
  const library = new Library({ dir });
  assert.deepEqual(eligibleGenres(library, "chill", 6), ["cumbia", "rock"]);
  assert.deepEqual(eligibleGenres(library, "chill", 5), ["cumbia", "rock", "pop"]);
  assert.deepEqual(eligibleGenres(library, "upbeat", 6), ["jazz"]);
  // A file gone from disk never counts.
  fs.rmSync(path.join(dir, "rock-tranqui/rock-tranqui-01.mp3"));
  assert.deepEqual(eligibleGenres(library, "chill", 6), ["cumbia"]);
  assert.deepEqual(eligibleGenres(undefined, "chill", 6), []);
});

const CUMBIA_ROCK_POP: VoteOption[] = [
  { n: 1, value: "cumbia", label: "Cumbia" },
  { n: 2, value: "rock", label: "Rock" },
  { n: 3, value: "pop", label: "Pop" },
];

test("C2: each message read against \"1 Cumbia · 2 Rock · 3 Pop\"", () => {
  assert.equal(readOption("2", CUMBIA_ROCK_POP), "rock");
  assert.equal(readOption("#3", CUMBIA_ROCK_POP), "pop");
  assert.equal(readOption(" # 1 ", CUMBIA_ROCK_POP), "cumbia");
  assert.equal(readOption("rock", CUMBIA_ROCK_POP), "rock");
  assert.equal(readOption("pongan rock!!", CUMBIA_ROCK_POP), "rock");
  // A style counts for its genre's option, as its own value under music.genre.
  assert.equal(readOption("cumbia villera", CUMBIA_ROCK_POP), "cumbia/villera");
  // A genre outside the options counts for nothing.
  assert.equal(readOption("reggae", CUMBIA_ROCK_POP), null);
  // Not a bare number: nothing, or what the classifier reads, which must be an option.
  for (const text of ["4", "#4", "0", "12", "1; reggae", "١", "hola", ""]) assert.equal(readOption(text, CUMBIA_ROCK_POP), null, text);
  assert.equal(optionNumber("1; reggae"), null);
  assert.equal(optionNumber("# 2"), 2);
});

// ---- the controller opens each block's vote (#486) -------------------------------------------------------------

const MIN = 60_000;
function fakeClock(start: number) {
  let now = start;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: ++id }), id),
    clearTimeout: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setTimeout(r, 30));
    },
  };
}

// A library with six approved tracks of each genre in every vibe.
function libraryOf(t: { after: (fn: () => void) => void }, genres: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-vote-controller-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(dir, genres.flatMap((g) => ["tranqui", "arriba", "de-noche"].flatMap((v) => Array.from({ length: 6 }, (_, i) => libraryTrack(`${g}-${v}-0${i + 1}`)))));
  return new Library({ dir });
}

async function radioWith(t: { after: (fn: () => void) => void }, genres: string[], settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 30, passMinutes: 5, closeMinutes: 5 } } })) {
  const [port] = await freePorts(1);
  const chat = new SimulatedChat();
  const clock = fakeClock(Date.now());
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: port, weather: false, log: () => {}, clock, settings, library: libraryOf(t, genres) });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const messages: any[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  await new Promise((r) => ws.on("open", r));
  t.after(() => {
    ws.terminate();
    controller.close();
  });
  await new Promise((r) => setTimeout(r, 50));
  const lastVote = () => messages.filter((m) => m.type === "vote").at(-1);
  return { controller, chat, clock, settings, messages, lastVote };
}

test("C1: the controller opens the vote with 3 options at start and new ones at each close, rotating over the eligible genres", async (t) => {
  const { lastVote, clock, chat } = await radioWith(t, ["cumbia", "reggae", "rock", "pop"]);
  const first = lastVote().options;
  assert.equal(first.length, 3);
  assert.deepEqual(first.map((o: any) => o.n), [1, 2, 3]);
  const offered = new Set(first.map((o: any) => o.value));
  chat.post("@a", "1");
  await clock.advance(25 * MIN + 2_000); // the vote closes: the next one opens (the vote message goes out within 1 s)
  const second = lastVote().options;
  assert.equal(second.length, 3);
  for (const o of second) offered.add(o.value);
  assert.deepEqual([...offered].sort(), ["cumbia", "pop", "reggae", "rock"]);
  assert.ok(second.every((o: any) => o.votes === 0), "the new vote starts at 0");
});

test("C1: with 2 eligible genres the controller opens today's open vote", async (t) => {
  const { lastVote } = await radioWith(t, ["cumbia", "rock"]);
  assert.equal(lastVote().options, null);
});
