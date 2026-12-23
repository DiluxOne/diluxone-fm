import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { handleRecords } from "../controller/records-api.ts";
import { openTestStorage } from "./helpers/pg.mts";

const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const wachi = (at: number, votes: number, example: string) => ({ at, uncovered: [{ kind: "artist", name: "Los Wachiturros!!", mapped_to: "cumbia", votes, example }] });

test("requests we don't cover add up per name, with two example texts and no handles", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  await s.recordUncovered(wachi(ar("2026-10-20T12:00:00"), 3, "algo de los wachiturros @mar_azul"));
  await s.recordUncovered(wachi(ar("2026-10-21T12:00:00"), 2, "pongan wachiturros"));
  await s.recordUncovered({ at: ar("2026-10-21T13:00:00"), uncovered: [{ kind: "artist", name: "los wachiturros", mapped_to: "cumbia", votes: 1, example: "WACHITURROS" }] });
  await s.recordUncovered({ at: ar("2026-10-21T14:00:00"), uncovered: [{ kind: "genre", name: "trap", mapped_to: "electronic", votes: 1, example: "trap" }] });
  const { items } = await s.uncovered({ from: "2026-10-01", to: "2026-10-25" });
  assert.equal(items.length, 2);
  assert.equal(items[0].name.toLowerCase().includes("wachiturros"), true);
  assert.equal(items[0].count, 6);
  assert.equal(items[0].mappedTo, "cumbia");
  assert.deepEqual(items[0].examples, ["algo de los wachiturros", "pongan wachiturros"]);
  assert.ok(!JSON.stringify(items).includes("@"));
  // the date filter
  assert.equal((await s.uncovered({ from: "2026-10-21", to: "2026-10-21" })).items[0].count, 3);
  // CSV for the spreadsheet
  assert.match((await s.uncoveredCsv({ from: "2026-10-01", to: "2026-10-25" })).split("\n")[0], /^tipo,nombre,pedidos,se_toco/);
});

test("counts and examples go after 30 days; the backlog stays with only a name, a kind and a total", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  await s.recordUncovered(wachi(ar("2026-09-01T12:00:00"), 4, "algo de los wachiturros"));
  await s.recordUncovered(wachi(ar("2026-10-20T12:00:00"), 1, "wachiturros"));
  const item = await s.promoteUncovered("artist", "Los Wachiturros!!", ar("2026-10-20T13:00:00"));
  assert.deepEqual({ kind: item.kind, total: item.total, status: item.status }, { kind: "artist", total: 5, status: "pendiente" });
  assert.equal(Object.keys(item).some((k) => /example|author/.test(k)), false);

  const removed = await s.prune({ roundsDays: 365, securityDays: 30, auditDays: 365 }, ar("2026-10-25T03:00:00"));
  assert.equal(removed.uncovered, 1);
  assert.equal((await s.uncovered({ from: "2026-09-01", to: "2026-10-25" })).items[0].count, 1);
  assert.equal((await s.backlog())[0].total, 5);

  // promoting again never lowers the total, and keeps the status
  assert.equal(await s.setBacklogStatus(item.id, "investigando"), true);
  const again = await s.promoteUncovered("artist", "los wachiturros");
  assert.deepEqual({ total: again.total, status: again.status }, { total: 5, status: "investigando" });
  await assert.rejects(s.setBacklogStatus(item.id, "borrado"), /status/);
  await assert.rejects(s.promoteUncovered("persona", "x"), /kind/);
});

test("the records API serves the ranking, its CSV and the backlog", async (t) => {
  const s = await openTestStorage();
  t.after(() => s.close());
  await s.recordUncovered(wachi(ar("2026-10-24T12:00:00"), 2, "algo de los wachiturros"));
  await s.promoteUncovered("artist", "los wachiturros", ar("2026-10-24T13:00:00"));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!(await handleRecords(`${req.method} ${url.pathname}`, url, res, s, () => ar("2026-10-25T10:00:00")))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const ranking = await (await fetch(`${base}/api/uncovered?from=2026-10-01&to=2026-10-25`)).json();
    assert.equal(ranking.items[0].count, 2);
    const csv = await fetch(`${base}/api/uncovered.csv?from=2026-10-01&to=2026-10-25`);
    assert.match(csv.headers.get("content-disposition") || "", /pedidos-sin-cubrir-2026-10-01-a-2026-10-25\.csv/);
    const backlog = await (await fetch(`${base}/api/backlog`)).json();
    assert.equal(backlog.items[0].status, "pendiente");
  } finally {
    server.close();
  }
});
