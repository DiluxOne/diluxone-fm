// The public page's 4 live numbers (#477): site/public/site.js run in jsdom on site/public/index.html, with the fake
// WebSocket of the site tests, a clock the test sets and the 1 s timer it fires. A snapshot paints the 4 numbers,
// each feed message changes its own, and each tile tells its freshness ("hace N s") from the `at` of the message that
// last changed it, growing with the timer. e2e/site-landing.spec.ts drives the same through the dev site's feed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "site", "public");
const AT = Date.UTC(2026, 11, 6, 15, 30);

function open() {
  const dom = new JSDOM(fs.readFileSync(path.join(DIR, "index.html"), "utf8"), { url: "https://radio.example/", runScripts: "outside-only" });
  const sockets = [];
  dom.window.WebSocket = class {
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    emit(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }
  };
  const clock = { now: AT };
  dom.window.Date.now = () => clock.now;
  const intervals = [];
  dom.window.setInterval = (fn, ms) => (intervals.push({ fn, ms }), intervals.length);
  dom.window.setTimeout = () => 0;
  for (const script of ["group-log.js", "site.js"]) {
    const filename = path.join(DIR, script);
    vm.runInContext(fs.readFileSync(filename, "utf8"), dom.getInternalVMContext(), { filename });
  }
  const document = dom.window.document;
  const value = (id) => document.querySelector(`#${id} .stat-value`).textContent;
  const age = (id) => document.querySelector(`#${id} .stat-age`).textContent;
  const tick = (ms) => {
    clock.now += ms;
    for (const t of intervals) t.fn();
  };
  return { dom, document, ws: () => sockets[0], value, age, tick, clock, intervals };
}

const VOTE = { fields: [{ field: "music.genre", onAir: { value: "bossa", label: "bossa" }, values: [{ value: "cumbia/villera", label: "cumbia villera", count: 5 }, { value: "jazz", label: "jazz", count: 1 }] }, { field: "music.vibe", onAir: { value: "chill", label: "tranqui" }, values: [] }] };
const BLOCK = { number: 4, genre: "cumbia", style: "villera", vibe: "night", bpm: 96, composedBy: "claude", track: 31 };
const SPEND = { todayUsd: 0.5, monthUsd: 7.25, dailyCapUsd: 2, monthlyCapUsd: 30 };
const msg = (type, data, at) => ({ v: 1, type, at, data });
const STATS = ["stat-now", "stat-vote", "stat-spend", "stat-blocked"];

test("C4: before anything arrives each number is a dash with no freshness", () => {
  const p = open();
  for (const id of STATS) {
    assert.equal(p.value(id), "—", id);
    assert.equal(p.age(id), "", id);
  }
});

test("C4: a snapshot paints the 4 numbers, each fresh from the snapshot's updatedAt", () => {
  const p = open();
  p.clock.now = AT + 12_000;
  p.ws().emit({ v: 1, type: "snapshot", data: { vote: VOTE, block: BLOCK, spend: SPEND, blocked24h: { link: 2, injection: 1, impersonation: 0, abuse: 4 }, passes: [], days: [], beach: [], updatedAt: AT } });
  assert.equal(p.value("stat-now"), "cumbia villera · de noche");
  assert.equal(p.value("stat-vote"), "cumbia villera · 5 votos");
  assert.equal(p.value("stat-spend"), "US$ 0,50 de US$ 2,00");
  assert.equal(p.value("stat-blocked"), "7");
  for (const id of STATS) assert.equal(p.age(id), "hace 12 s", id);
  const bar = p.document.querySelector("#stat-spend progress");
  assert.ok(bar && !bar.hidden, "the spend's thin bar");
  assert.equal(Number(bar.value), 0.5);
  assert.equal(Number(bar.max), 2);
});

test("C4: an empty snapshot paints a 0 for the attacks and no freshness under a dash", () => {
  const p = open();
  p.clock.now = AT + 5_000;
  p.ws().emit({ v: 1, type: "snapshot", data: { vote: null, block: null, spend: null, blocked24h: { link: 0, injection: 0, impersonation: 0, abuse: 0 }, updatedAt: AT } });
  assert.equal(p.value("stat-blocked"), "0");
  assert.equal(p.age("stat-blocked"), "hace 5 s");
  for (const id of ["stat-now", "stat-vote", "stat-spend"]) {
    assert.equal(p.value(id), "—", id);
    assert.equal(p.age(id), "", id);
  }
});

test("C4: a block, vote, spend or blocked message changes its own number and only its freshness", () => {
  const p = open();
  p.ws().emit({ v: 1, type: "snapshot", data: { vote: VOTE, block: BLOCK, spend: SPEND, blocked24h: { link: 2, injection: 0, impersonation: 0, abuse: 0 }, updatedAt: AT } });

  p.clock.now = AT + 100_000;
  p.ws().emit(msg("block", { ...BLOCK, genre: "jazz", style: null, vibe: "chill" }, AT + 95_000));
  assert.equal(p.value("stat-now"), "jazz · tranqui");
  assert.equal(p.age("stat-now"), "hace 5 s");
  assert.equal(p.age("stat-vote"), "hace 1 min", "the others keep their own time");

  p.ws().emit(msg("vote", { fields: [{ field: "music.genre", onAir: { value: "jazz", label: "jazz" }, values: [{ value: "reggae", label: "reggae", count: 1 }, { value: "rock", label: "rock", count: 3 }] }] }, AT + 98_000));
  assert.equal(p.value("stat-vote"), "rock · 3 votos");
  assert.equal(p.age("stat-vote"), "hace 2 s");

  p.ws().emit(msg("vote", { fields: [{ field: "music.genre", onAir: { value: "jazz", label: "jazz" }, values: [{ value: "pop", label: "pop", count: 1 }] }] }, AT + 99_000));
  assert.equal(p.value("stat-vote"), "pop · 1 voto");

  p.ws().emit(msg("vote", { fields: [{ field: "music.genre", onAir: { value: "jazz", label: "jazz" }, values: [] }] }, AT + 99_000));
  assert.equal(p.value("stat-vote"), "Sin votos todavía");

  p.ws().emit(msg("spend", { ...SPEND, todayUsd: 1.25 }, AT + 100_000));
  assert.equal(p.value("stat-spend"), "US$ 1,25 de US$ 2,00");
  assert.equal(p.age("stat-spend"), "hace 0 s");

  p.ws().emit(msg("blocked", { kinds: { link: 1, injection: 2, impersonation: 0, abuse: 0 } }, AT + 100_000));
  assert.equal(p.value("stat-blocked"), "5");

  // A state from the radio replaces the 24 h count and fills what it carries.
  p.ws().emit(msg("state", { vote: null, passes: [], block: null, blocked24h: { link: 9, injection: 0, impersonation: 0, abuse: 0 }, spend: { ...SPEND, todayUsd: 0, dailyCapUsd: 0 }, brain: null, weather: null, daily: null }, AT + 100_000));
  assert.equal(p.value("stat-blocked"), "9");
  assert.equal(p.value("stat-spend"), "US$ 0 (sin tope)");
  assert.ok(p.document.querySelector("#stat-spend progress").hidden, "no bar without a cap");
  assert.equal(p.value("stat-now"), "jazz · tranqui", "a state with no block keeps the last one");
});

test("C4: with no block yet, Suena ahora reads the vote's on-air genre and vibe", () => {
  const p = open();
  p.ws().emit(msg("vote", VOTE, AT));
  assert.equal(p.value("stat-now"), "bossa · tranqui");
});

test("C4: the freshness grows with the 1 s timer, in seconds, then minutes, then hours", () => {
  const p = open();
  assert.ok(p.intervals.some((t) => t.ms === 1000), "a 1 s timer");
  p.ws().emit(msg("spend", SPEND, AT));
  assert.equal(p.age("stat-spend"), "hace 0 s");
  p.tick(7_000);
  assert.equal(p.age("stat-spend"), "hace 7 s");
  p.tick(60_000);
  assert.equal(p.age("stat-spend"), "hace 1 min");
  p.tick(2 * 3_600_000);
  assert.equal(p.age("stat-spend"), "hace 2 h");
  // A message stamped a little ahead of the page's clock reads as now, never negative.
  p.ws().emit(msg("spend", SPEND, p.clock.now + 3_000));
  assert.equal(p.age("stat-spend"), "hace 0 s");
});

test("C4: only the number is a live region, so a screen reader is never told the seconds", () => {
  const p = open();
  for (const id of STATS) {
    const tile = p.document.getElementById(id);
    assert.equal(tile.querySelector(".stat-value").getAttribute("aria-live"), "polite", id);
    assert.equal(tile.querySelectorAll("[aria-live]").length, 1, id);
    assert.equal(tile.getAttribute("aria-live"), null, id);
  }
});
