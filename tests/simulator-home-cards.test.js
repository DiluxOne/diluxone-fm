// Inicio's cards (#531, admin/home-cards.js): every card links to its page, and a card in trouble (warn or
// danger) says what to do in one sentence; a card that is fine says nothing more.
const test = require("node:test");
const assert = require("node:assert/strict");
const { homeCard, KINDS } = require("../admin/home-cards.js");

const fmt = { n: (v) => String(v || 0), usd: (v) => `US$ ${v}`, clockTime: () => "12:00", dateTime: () => "20/10 12:00", countdown: () => "0:30", megabytes: () => "1 MB" };
const NOW = Date.UTC(2026, 9, 20, 15, 0);
const music = (over = {}) => ({ state: "playing", onAir: { db: -20, at: NOW }, lastRecovery: null, lastRestart: null, ...over });
const quota = (over = {}) => ({ state: "live", quota: { used: 100, perDay: 10_000, resetAt: NOW, exhaustedUntil: null }, ...over });
const reading = (over = {}) => ({ state: "live", reading: { transport: "list", reason: null, everyMs: null, pace: "quiet", ...over }, quota: { used: 100, perDay: 10_000, resetAt: NOW } });
const deploy = (over = {}) => ({ result: "deployed", commit: "abc1234", title: "feat: algo", deployedAt: "2026-10-20T12:00:00Z", checkedAt: "2026-10-20T12:05:00Z", refused: null, hold: null, ...over });
const feed = (over = {}) => ({ sent: 3, failed: 0, retryMs: 0, errors: 0, dropped: { invalid: 0, overflow: 0, stale: 0, refused: 0 }, ...over });

// Every card, in every state it can show: [kind, state, expected tone].
const CASES = [
  ["door", { until: NOW + 3600_000 }, "danger"],
  ["stream", { connected: true }, "ok"],
  ["stream", { connected: false }, "danger"],
  ["music", null, "warn"],
  ["music", music({ state: "unknown" }), "warn"],
  ["music", music(), "ok"],
  ["music", music({ state: "silent", since: NOW }), "danger"],
  ["music", music({ onAir: { db: -90, at: NOW } }), "danger"],
  ["chat", { connected: true, source: "youtube", silentWarnHours: 2 }, "ok"],
  ["chat", { connected: false, source: "youtube", silentWarnHours: 2 }, "warn"],
  ["quota", quota(), "ok"],
  ["quota", quota({ quota: { used: 9000, perDay: 10_000, resetAt: NOW } }), "warn"],
  ["quota", quota({ state: "quota-exhausted" }), "danger"],
  ["quota", quota({ state: "quota-exhausted", lastError: "readingShareSpent" }), "warn"],
  ["reading", reading({ transport: "stream", pace: "active" }), "ok"],
  ["reading", reading({ reason: "quota", everyMs: 30_000 }), "warn"],
  ["reading", reading({ reason: "stream-failing", everyMs: 10_000 }), "warn"],
  ["reading", reading({ reason: "configured" }), "ok"],
  ["reading", reading({ reason: "cheaper", pace: "empty" }), "ok"],
  ["musicSource", { playing: "composed", title: "Cumbia tranqui", reason: "no_approved" }, "warn"],
  ["musicSource", { playing: "composed", title: "Cumbia tranqui", reason: "files_missing" }, "warn"],
  ["librarySync", { storage: "unreachable", verified: 12, missing: 3 }, "warn"],
  ["deploy", deploy(), "ok"],
  ["deploy", deploy({ result: "unchanged", deployedAt: null }), "ok"],
  ["deploy", deploy({ result: "rolled_back", refused: "def5678" }), "danger"],
  ["deploy", deploy({ result: "held", hold: "abc1234" }), "warn"],
  ["deploy", deploy({ result: "held" }), "warn"],
  ["silentChat", { at: NOW, silentMinutes: 130, viewers: 4, replaced: true }, "warn"],
  ["silentChat", { at: NOW, silentMinutes: 130, viewers: 1, replaced: false }, "warn"],
  ["broadcast", { outcome: "created", at: NOW, previousId: "a", newId: "b", restarted: false }, "warn"],
  ["broadcast", { outcome: "refused", at: NOW, previousId: "a" }, "danger"],
  ["broadcast", { outcome: "failed", at: NOW, previousId: "a", newId: null }, "danger"],
  ["claude", { on: true, line: "Claude prendido", scheduled: false }, "ok"],
  ["claude", { on: false, line: "Claude apagado", scheduled: true }, "warn"],
  ["autopilot", { active: false }, "ok"],
  ["autopilot", { active: true }, "warn"],
  ["security", { total: 0 }, "ok"],
  ["security", { total: 3 }, "danger"],
  ["security", null, ""],
  ["usage", { brainCalls: 2, inputTokens: 1, cacheCreationTokens: 1, cacheReadTokens: 1, outputTokens: 1, costUsd: 0.1 }, "info"],
  ["musicToday", { model: "haiku", composer: { tracks: 2, costUsd: 0.2 } }, "info"],
  ["musicToday", { model: "sonnet", composer: null }, "info"],
  ["visits", { now: { name: "Luis", kind: "x" }, waiting: [] }, "info"],
  ["visits", { now: null, waiting: [1] }, ""],
  ["station", { id: "mar-de-ajo", connected: true }, "ok"],
  ["station", { id: "mar-de-ajo", connected: false }, "warn"],
  ["chat", { connected: false, source: "unknown", silentWarnHours: 2 }, ""],
  ["storage", { bytes: 1, warnMb: 100, over: false }, "ok"],
  ["nextPass", { running: false, nextAt: NOW, blockLine: "Bloque 2", round: 4 }, ""],
  ["feed", null, ""],
  ["feed", feed(), "ok"],
  ["feed", feed({ retryMs: 5000 }), "warn"],
  ["feed", feed({ dropped: { invalid: 1, overflow: 0, stale: 0, refused: 0 } }), "warn"],
  ["storage", { bytes: 1, warnMb: 100, over: false, lastBackup: null }, "ok"],
  ["storage", { bytes: 1, warnMb: 100, over: true, lastBackup: { at: NOW } }, "warn"],
];

for (const [kind, state, tone] of CASES) {
  test(`${kind} ${JSON.stringify(state)?.slice(0, 60)}: tone ${tone || "none"}, a link, and what to do only when in trouble`, () => {
    const card = homeCard(kind, state, fmt);
    assert.equal(card.tone, tone);
    assert.match(card.href, /^#\/[a-z-]+$/, "every card links to its page");
    assert.ok(card.title && card.value, "a title and a value");
    const trouble = tone === "warn" || tone === "danger";
    if (trouble) {
      assert.equal(typeof card.todo, "string");
      assert.ok(card.todo.length > 10 && card.todo.length <= 160, card.todo);
      assert.equal(card.todo.split(/[.!?](\s|$)/).filter((s) => s && s.trim()).length, 1, `one sentence: ${card.todo}`);
    } else assert.equal(card.todo, null);
  });
}

test("every kind has a case, and each card links to the page the Spec names", () => {
  assert.deepEqual([...new Set(CASES.map(([k]) => k))].sort(), [...KINDS].sort());
  const href = (kind, state) => homeCard(kind, state, fmt).href;
  assert.equal(href("stream", { connected: true }), "#/monitor");
  assert.equal(href("music", music()), "#/monitor");
  assert.equal(href("music", music({ state: "silent", since: NOW })), "#/monitor");
  assert.equal(href("chat", { connected: true, source: "youtube" }), "#/chat");
  assert.equal(href("silentChat", { at: NOW, silentMinutes: 1, viewers: 1, replaced: false }), "#/chat");
  assert.equal(href("quota", quota()), "#/monitor");
  assert.equal(href("feed", feed()), "#/datos");
  assert.equal(href("door", { until: NOW }), "#/seguridad");
  assert.equal(href("broadcast", { outcome: "created", at: NOW, previousId: "a", newId: "b" }), "#/seguridad");
});

test("main's cards keep their words: the quota's shares, how the chat is read, the source, the sync and the deploy", () => {
  const shares = { reading: { used: 1250, limit: 6000 }, messages: { used: 40, limit: 3000 }, margin: 1000 };
  assert.match(homeCard("quota", quota({ quota: { used: 100, perDay: 10_000, resetAt: NOW, shares } }), fmt).detail, /Lectura 1250 \/ 6000 · respuestas 40 \/ 3000 · margen 1000 sin tocar\./);
  assert.equal(homeCard("quota", quota({ state: "quota-exhausted", lastError: "readingShareSpent" }), fmt).value, "Lectura sin cuota");
  const byQuota = homeCard("reading", reading({ reason: "quota", everyMs: 30_000 }), fmt);
  assert.equal(byQuota.detail, "Por lista cada 30 s por la cuota: el stream vuelve cuando entre (se renueva a las 12:00). El chat está tranquilo.");
  assert.equal(homeCard("reading", reading({ transport: "stream", pace: "active" }), fmt).detail, "Por stream, casi en tiempo real. El chat está votando.");
  // The variable is for whoever runs the server: only in "Detalles técnicos".
  const configured = homeCard("reading", reading({ reason: "configured" }), fmt);
  assert.equal(configured.tech, "FM_YOUTUBE_TRANSPORT=list");
  assert.doesNotMatch(configured.detail, /FM_/);
  assert.equal(homeCard("musicSource", { reason: "files_missing" }, fmt).detail, "Se compone en tiempo real: Faltan los archivos de los temas.");
  assert.match(homeCard("librarySync", { storage: "unreachable", verified: 12, missing: 3 }, fmt).detail, /\(12\); faltan 3 por traer/);
  const back = homeCard("deploy", deploy({ result: "rolled_back", refused: "def5678" }), fmt);
  assert.equal(back.href, "#/seguridad");
  assert.match(back.detail, /def5678 no pasó la prueba al aire: se volvió a abc1234/);
  assert.match(homeCard("deploy", deploy({ deployedAt: null }), fmt).detail, /Puesto a mano/);
  assert.match(homeCard("deploy", deploy({ result: "held", hold: "abc1234" }), fmt).detail, /Fijado en abc1234/);
});

test("the YouTube card tells the silence limit it warns at", () => {
  assert.match(homeCard("chat", { connected: true, source: "youtube", silentWarnHours: 1.5 }, fmt).detail, /1,5 h sin mensajes/);
});

test("an unknown kind, an inherited name included, is refused (#531)", () => {
  for (const kind of ["nope", "toString", "constructor", "__proto__"]) assert.throws(() => homeCard(kind, {}, fmt), RangeError);
});
