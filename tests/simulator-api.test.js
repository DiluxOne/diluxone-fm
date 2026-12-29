const test = require("node:test");
const assert = require("node:assert/strict");
const { openSimulator, settle } = require("./helpers/simulator-page");

function page(routes = {}) {
  const p = openSimulator({ scripts: ["ui.js", "api.js"], routes });
  return { ...p, api: p.window.FMAPI };
}
const last = (p) => p.calls.at(-1);

test("every read asks the right URL, leaving out empty filters, and returns the JSON", async () => {
  const p = page({ "GET /api/rounds": { items: [1] }, "GET /api/config": { mode: "development" } });
  const rounds = await p.api.rounds({ from: "2026-10-01", to: "2026-10-07", outcome: "ok", q: "cumbia" });
  assert.deepEqual(rounds.items, [1]);
  assert.equal(last(p).url, "/api/rounds?from=2026-10-01&to=2026-10-07&outcome=ok&q=cumbia&page=1&pageSize=25");
  assert.equal(last(p).method, "GET");
  await p.api.rounds({ q: "", outcome: null, page: 3, pageSize: 10 });
  assert.equal(last(p).url, "/api/rounds?page=3&pageSize=10");
  assert.equal((await p.api.config()).mode, "development");
  assert.equal(last(p).url, "/api/config");
});

test("reads: one endpoint per call, ids are escaped", async () => {
  const ok = Object.fromEntries(["security", "stats", "costs", "account", "uncovered", "backlog", "review"].map((name) => [`GET /api/${name}`, {}]));
  const p = page({ ...ok, "GET /api/rounds/a%2Fb": { id: "a/b" } });
  assert.equal((await p.api.round("a/b")).id, "a/b");
  const urls = {};
  const range = { from: "2026-10-01", to: "2026-10-02" };
  const reads = {
    security: () => p.api.security({ ...range, type: "link", severity: "high", q: "x" }),
    stats: () => p.api.stats(range),
    costs: () => p.api.costs(range),
    account: () => p.api.account(),
    uncovered: () => p.api.uncovered(range),
    backlog: () => p.api.backlog(),
    reviews: () => p.api.reviews(),
  };
  for (const [name, read] of Object.entries(reads)) {
    await read();
    urls[name] = last(p).url;
  }
  assert.deepEqual(urls, {
    security: "/api/security?from=2026-10-01&to=2026-10-02&type=link&severity=high&q=x&page=1&pageSize=25",
    stats: "/api/stats?from=2026-10-01&to=2026-10-02",
    costs: "/api/costs?from=2026-10-01&to=2026-10-02",
    account: "/api/account",
    uncovered: "/api/uncovered?from=2026-10-01&to=2026-10-02",
    backlog: "/api/backlog",
    reviews: "/api/review",
  });
});

test("a failed read rejects with the server's message, or the status when it gave none", async () => {
  const p = page({ "GET /api/stats": { status: 500, body: { error: "se rompió" } }, "GET /api/costs": { status: 503, body: null } });
  await assert.rejects(p.api.stats({ from: "a", to: "b" }), { message: "se rompió" });
  await assert.rejects(p.api.costs({ from: "a", to: "b" }), { message: "503" });
});

test("CSV links and download: only URLs for the browser, the download takes the server's file name", () => {
  const p = page();
  const range = { from: "2026-10-01", to: "2026-10-02" };
  assert.equal(p.api.securityCsv({ ...range, type: "link" }), "/api/security.csv?from=2026-10-01&to=2026-10-02&type=link");
  assert.equal(p.api.statsCsv(range), "/api/stats.csv?from=2026-10-01&to=2026-10-02");
  assert.equal(p.api.costsCsv(range), "/api/costs.csv?from=2026-10-01&to=2026-10-02");
  assert.equal(p.api.uncoveredCsv(range), "/api/uncovered.csv?from=2026-10-01&to=2026-10-02");
  assert.equal(p.api.reviewsJsonl(), "/api/review.jsonl");
  assert.equal(p.calls.length, 0);

  const clicks = [];
  p.window.HTMLAnchorElement.prototype.click = function () { clicks.push([this.getAttribute("href"), this.download]); };
  p.api.download("/api/costs.csv?from=a");
  assert.deepEqual(clicks, [["/api/costs.csv?from=a", ""]]);
});

test("writes: each action posts its JSON body to the right endpoint", async () => {
  const p = page({
    "POST /api/settings": { settings: {} }, "POST /api/dev": { ok: true }, "POST /api/costs/budgets": { ok: true }, "POST /api/account": { ok: true },
    "POST /api/uncovered/promote": { ok: true }, "POST /api/backlog/status": { ok: true }, "POST /api/review": { ok: true }, "POST /api/review/delete": { ok: true },
  });
  const sent = [];
  const record = async (promise) => { await promise; sent.push([last(p).method, last(p).url, last(p).body]); };
  await record(p.api.settings({ round: { seconds: 30 } }));
  await record(p.api.dev({ type: "wave" }));
  await record(p.api.setBudgets({ daily_usd: 5 }));
  await record(p.api.setAccount("api"));
  await record(p.api.promote("music", "cumbia"));
  await record(p.api.setBacklogStatus(7, "done"));
  await record(p.api.addReview({ text: "mal" }));
  await record(p.api.deleteReview(9));
  assert.deepEqual(sent, [
    ["POST", "/api/settings", { round: { seconds: 30 } }],
    ["POST", "/api/dev", { type: "wave" }],
    ["POST", "/api/costs/budgets", { daily_usd: 5 }],
    ["POST", "/api/account", { billing: "api", confirm: true }],
    ["POST", "/api/uncovered/promote", { kind: "music", name: "cumbia" }],
    ["POST", "/api/backlog/status", { id: 7, status: "done" }],
    ["POST", "/api/review", { text: "mal" }],
    ["POST", "/api/review/delete", { id: 9 }],
  ]);
});

test("a rejected write toasts the reason and hands the error back instead of throwing", async () => {
  const p = page({ "POST /api/settings": { status: 400, body: { error: "valor inválido", field: "x" } }, "POST /api/dev": { status: 500, body: null } });
  const res = await p.api.settings({ x: 1 });
  assert.equal(res.error, "valor inválido");
  assert.equal(res.field, "x");
  await settle();
  const toast = p.document.querySelector("#toasts .toast");
  assert.equal(toast.textContent, "No se pudo: valor inválido");
  assert.ok(toast.classList.contains("bad"));
  assert.equal((await p.api.dev()).error, "500");
  assert.equal(last(p).body === undefined || Object.keys(last(p).body).length === 0, true, "no body posts an empty object");
});

test("#597: a settings save sends back the rev last read, from the config, its own answer or a live push; a refused one keeps it", async () => {
  let saved = 4;
  const p = page({
    "GET /api/config": { rev: 3 },
    "POST /api/settings": (_url, init) => (JSON.parse(init.body).rev === saved - 1 ? { rev: saved++ } : { status: 409, body: { error: "Otro administrador guardó cambios. Recargá la página.", rev: 99 } }),
  });
  await p.api.config();
  await p.api.settings({ rounds: { repliesPerDay: 1 } });
  assert.equal(last(p).rev, 3);
  assert.equal(p.api.rev(), 4, "the answer's rev is kept");
  p.api.noteRev({ rev: 7 });
  saved = 8;
  await p.api.settings({ rounds: { repliesPerDay: 2 } });
  assert.equal(last(p).rev, 7);
  saved = 50; // another admin saved in between
  const refused = await p.api.settings({ rounds: { repliesPerDay: 3 } });
  assert.match(refused.error, /Otro administrador/);
  assert.equal(p.api.rev(), 8, "a 409 never moves the rev: the admin reloads");
});
