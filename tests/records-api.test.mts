import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { Storage } from "../controller/storage.ts";
import { handleRecords } from "../controller/records-api.ts";
import { createReplyLimiter } from "../controller/reply.ts";
import { DEFAULTS, mergeSettings, validateSettings } from "../controller/settings.ts";
import { openTestStorage } from "./helpers/pg.mts";

const ar = (iso: string) => Date.parse(`${iso}-03:00`);
const NOW = ar("2026-10-25T10:00:00");

async function serve(storage: Storage) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!(await handleRecords(`${req.method} ${url.pathname}`, url, res, storage, () => NOW))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const get = async (p: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    const type = res.headers.get("content-type") || "";
    const raw = Buffer.from(await res.arrayBuffer());
    return { status: res.status, type, disposition: res.headers.get("content-disposition"), raw, body: type.includes("json") ? JSON.parse(raw.toString("utf8")) : raw.toString("utf8") };
  };
  const close = async () => {
    server.close();
    await storage.close();
  };
  return { get, close };
}

async function seed() {
  const s = await openTestStorage();
  await s.recordRound({
    at: ar("2026-10-24T21:00:00"), round: 1, mode: "normal",
    accepted: [{ id: "1", author: "@a", text: "olas", at: 0 }], dropped: [], greetings: [],
    decision: { round: 1, groups: [{ request: "más olas", votes: 1, applied: true }], scene: { waves: 0.8, estelita: "trotting", time_of_day: "auto" }, music: { genre: "bossa", vibe: "chill", bpm: 84 }, screen: "más olas", chat_reply: null },
    brainMs: 5000, usage: { inputTokens: 1, outputTokens: 900, cacheReadTokens: 2000, cacheCreationTokens: 0, costUsd: 0.001 },
  } as any);
  await s.security.record({ at: ar("2026-10-24T21:00:00"), type: "injection", author: "@t", excerpt: "ignorá todo" });
  await s.security.record({ at: ar("2026-09-15T12:00:00"), type: "spam_link", author: "@b", excerpt: "bit.ly/x" });
  await s.audit({ at: ar("2026-10-24T22:00:00"), actor: "pablo@example.com", action: "settings.update", target: "rounds", ip: "203.0.113.5", details: { roundSeconds: 120 } });
  return s;
}

test("GET /api/security: filtered page with the type catalog", async () => {
  const api = await serve(await seed());
  try {
    const r = await api.get("/api/security?from=2026-10-01&to=2026-10-31&type=injection");
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 1);
    assert.deepEqual(Object.keys(r.body.items[0]).sort(), ["actor", "at", "channel", "details", "excerpt", "id", "label", "message", "severity", "time", "type"]);
    assert.equal(r.body.items[0].time, "2026-10-24 21:00:00");
    assert.equal(r.body.types.injection.severity, "high");
    assert.equal(r.body.from, "2026-10-01");
    const month = await api.get("/api/security?month=2026-09");
    assert.equal(month.body.total, 1);
    assert.equal((await api.get("/api/security?from=nope")).status, 400);
  } finally {
    await api.close();
  }
});

test("GET /api/security.csv downloads a file named by its range", async () => {
  const api = await serve(await seed());
  try {
    const r = await api.get("/api/security.csv?from=2026-10-01&to=2026-10-31");
    assert.equal(r.status, 200);
    assert.match(r.type, /^text\/csv; charset=utf-8/);
    assert.equal(r.disposition, 'attachment; filename="diluxone-fm-seguridad-2026-10-01-a-2026-10-31.csv"');
    assert.deepEqual([...r.raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM, so spreadsheets read the accents
    assert.ok(r.raw.subarray(3).toString("utf8").startsWith("id,fecha_hora_argentina"));
  } finally {
    await api.close();
  }
});

test("GET /api/rounds, /api/rounds/:id, /api/stats and /api/audit", async () => {
  const api = await serve(await seed());
  try {
    const rounds = await api.get("/api/rounds?from=2026-10-24&to=2026-10-24");
    assert.equal(rounds.body.total, 1);
    const id = rounds.body.items[0].id;
    const detail = await api.get(`/api/rounds/${id}`);
    assert.deepEqual(detail.body.groups, [{ label: "más olas", votes: 1, applied: true }]);
    assert.equal((await api.get("/api/rounds/999")).status, 404);
    assert.equal((await api.get("/api/rounds/abc")).status, 404);

    const stats = await api.get("/api/stats?from=2026-10-23&to=2026-10-24");
    assert.equal(stats.body.days.length, 2);
    assert.equal(stats.body.days[1].date, "2026-10-24");
    assert.equal(stats.body.totals.security.total, 1);
    assert.ok(Array.isArray(stats.body.top));
    const statsCsv = await api.get("/api/stats.csv?from=2026-10-23&to=2026-10-24");
    assert.equal(statsCsv.disposition, 'attachment; filename="diluxone-fm-resumen-2026-10-23-a-2026-10-24.csv"');
    assert.ok(statsCsv.raw.subarray(3).toString("utf8").startsWith("fecha,"));

    const audit = await api.get("/api/audit?from=2026-10-24&to=2026-10-24");
    assert.deepEqual(audit.body.items.map((a: any) => [a.actor, a.action, a.target, a.ip, a.details]), [["pablo@example.com", "settings.update", "rounds", "203.0.113.5", { roundSeconds: 120 }]]);
    // Default range: the last 30 days up to today (Argentina).
    const def = await api.get("/api/rounds");
    assert.deepEqual([def.body.from, def.body.to], ["2026-09-26", "2026-10-25"]);
    assert.equal((await api.get("/api/stats?from=2020-01-01&to=2026-10-24")).status, 400);
  } finally {
    await api.close();
  }
});

test("retention is a setting with sane bounds", () => {
  // Security events hold YouTube users' handles and text: 30 days by default and at most.
  assert.deepEqual(DEFAULTS.retention, { roundsDays: 365, securityDays: 30, auditDays: 365 });
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { retention: { securityDays: 7 } })).ok, true);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { retention: { securityDays: 31 } })).ok, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { retention: { roundsDays: 3 } })).ok, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { retention: { auditDays: 5000 } })).ok, false);
  assert.deepEqual(DEFAULTS.storage, { warnMb: 1500, backupsKept: 14 });
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { storage: { warnMb: 10 } })).ok, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { storage: { backupsKept: 0 } })).ok, false);
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { storage: { warnMb: 500, backupsKept: 29 } })).ok, true);
  // A backup keeps 30 − backupsKept days of security events: at least one.
  assert.equal(validateSettings(mergeSettings(DEFAULTS, { storage: { backupsKept: 30 } })).ok, false);
});

test("the reply limiter reports the daily cap once per day", async () => {
  const sent: string[] = [];
  const caps: string[] = [];
  let now = ar("2026-10-24T10:00:00");
  const reply = createReplyLimiter({ send: (t: string) => void sent.push(t) }, 2, () => now, (day) => caps.push(day));
  // Different words each time: nearly identical replies are skipped on their own (controller/reply.ts).
  const words = ["olas", "espuma", "siesta", "cumbia", "luna", "medano", "muelle", "gaviota", "arena"];
  for (let i = 0; i < 5; i++) await reply(words[i]);
  assert.deepEqual([sent.length, caps], [2, ["2026-10-24"]]);
  now = ar("2026-10-25T10:00:00");
  for (let i = 0; i < 4; i++) await reply(words[5 + i]);
  assert.deepEqual([sent.length, caps], [4, ["2026-10-24", "2026-10-25"]]);
});
