// The admin on its own (#598, controller/admin-app.ts) over HTTP with no station connected: the same routes behind the
// same guard, the settings read again before they are answered or saved, and nothing invented about the radio.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { SettingsStore } from "../controller/settings.ts";
import { emptyDay, argentinaDate } from "../controller/usage.ts";
import { startTestAdmin } from "./helpers/admin-app.mts";
import { openTestStorage } from "./helpers/pg.mts";

const ROOT = path.join(import.meta.dirname, "..");

async function withAdmin(run: (admin: Awaited<ReturnType<typeof startTestAdmin>>, storage: Awaited<ReturnType<typeof openTestStorage>>) => Promise<void>) {
  const storage = await openTestStorage();
  const admin = await startTestAdmin({ storage });
  try {
    await run(admin, storage);
  } finally {
    await admin.close();
  }
}

test("with no station the state says nobody knows: no block, no music, no keys, Claude's status from the settings", async () => {
  await withAdmin(async (admin) => {
    const { status, json } = await admin.request("GET", "/api/config");
    assert.equal(status, 200);
    assert.deepEqual(json.station, { id: "mar-de-ajo", connected: false });
    assert.equal(json.mode, "production");
    assert.equal(json.block, null);
    assert.equal(json.visits, null);
    assert.equal(json.sceneState, null);
    assert.equal(json.streamKeys, null);
    assert.equal(json.youtube, null);
    assert.deepEqual(json.health, { sceneConnected: false, chat: { source: "unknown", connected: false }, music: null, musicSource: null, publicFeed: null, librarySync: null });
    assert.deepEqual(json.brain, { on: true, reason: "always" });
    assert.equal("lastBackup" in json.storage, false, "the backup is the station's to tell");
    assert.deepEqual((await admin.request("GET", "/api/monitor/frame-status")).json, { state: "no-signal", ageMs: null, at: null });
    assert.equal((await admin.request("GET", "/api/monitor/frame")).status, 404);
  });
});

test("what the station saved shows at once, and a save made over it is refused", async () => {
  await withAdmin(async (admin, storage) => {
    const before = (await admin.request("GET", "/api/config")).json.rev;
    const station = await SettingsStore.open({ db: storage.db, station: storage.station });
    await station.save({ rounds: { repliesPerDay: 77 } });
    const stale = await admin.request("POST", "/api/settings", { rev: before, blocks: { blockMinutes: 45 } });
    assert.equal(stale.status, 409);
    const now = (await admin.request("GET", "/api/config")).json;
    assert.equal(now.settings.rounds.repliesPerDay, 77);
    assert.equal(now.settings.blocks.blockMinutes, 30);
    const saved = await admin.request("POST", "/api/settings", { rev: now.rev, blocks: { blockMinutes: 45 } });
    assert.equal(saved.status, 200);
    await station.refresh();
    assert.equal(station.get().blocks.blockMinutes, 45);
    assert.equal(station.get().rounds.repliesPerDay, 77);
  });
});

test("the budgets are saved before they are answered, over what the station saved, and audited", async () => {
  await withAdmin(async (admin, storage) => {
    const station = await SettingsStore.open({ db: storage.db, station: storage.station });
    await station.save({ rounds: { repliesPerDay: 77 } });
    const res = await admin.request("POST", "/api/costs/budgets", { daily_usd: 3 });
    assert.equal(res.status, 200);
    assert.equal(res.json.daily_usd, 3);
    await station.refresh();
    assert.equal(station.get().budget.dailyUsd, 3);
    assert.equal(station.get().rounds.repliesPerDay, 77);
    assert.equal((await admin.request("POST", "/api/costs/budgets", { daily_usd: -1 })).status, 400);
    const audit = (await admin.request("GET", "/api/audit?action=costs.budgets")).json.items;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, "dilo@example.com");
  });
});

test("the account shows the engine with its credentials unknown, and the day's summary is what the station wrote", async () => {
  await withAdmin(async (admin, storage) => {
    const account = (await admin.request("GET", "/api/account")).json;
    assert.equal(account.billing, "api");
    assert.equal(account.credentials.api.present, null);
    const date = argentinaDate(Date.now());
    await storage.dailyStore().save({ ...emptyDay(date), rounds: 9 });
    assert.equal((await admin.request("GET", "/api/usage")).json.today.rounds, 9);
  });
});

test("what needs the station answers 503 and is not audited; a restart step out of the list is 400", async () => {
  await withAdmin(async (admin) => {
    for (const [url, body] of [["/api/round-now", {}], ["/api/station/music-rebuild", {}], ["/api/station/restart", { step: "audio" }]] as const) {
      const res = await admin.request("POST", url, body);
      assert.equal(res.status, 503, url);
      assert.match(res.json.error, /no está conectada/);
    }
    assert.equal((await admin.request("POST", "/api/station/restart", { step: "reboot" })).status, 400);
    const actions = (await admin.request("GET", "/api/audit?pageSize=100")).json.items.map((a: { action: string }) => a.action);
    assert.deepEqual(actions.filter((a: string) => /^(round|station)\./.test(a)), []);
  });
});

test("the guard is on every route: no token, another origin or an emergency door get nothing", async () => {
  await withAdmin(async (admin) => {
    for (const url of ["/", "/api/config", "/api/events", "/api/library", "/api/station/link"]) {
      assert.equal((await admin.request("GET", url, undefined, { "x-ms-token-aad-id-token": "" })).status, 401, url);
    }
    assert.equal((await admin.request("POST", "/api/station/restart", { step: "audio" }, { origin: "https://evil.example" })).status, 403);
  });
});

// The entry point, as App Service would start it with a bad environment: one line, and nothing listens.
const ENTRA = {
  FM_ADMIN_IDENTITY: "entra", FM_ENTRA_TENANT_ID: "11111111-2222-3333-4444-555555555555", FM_ENTRA_CLIENT_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  FM_ENTRA_ALLOWED: "dilo@example.com", FM_PUBLIC_ORIGIN: "https://dilofm-admin.azurewebsites.net",
};
const start = (env: Record<string, string>) => {
  const { FM_MODE: _m, FM_DATABASE_URL: _d, ...clean } = process.env;
  const r = spawnSync(process.execPath, [path.join(ROOT, "controller/admin-server.ts")], { env: { ...clean, ...env }, encoding: "utf8", timeout: 20_000 });
  return { status: r.status, said: `${r.stdout}${r.stderr}` };
};
for (const [what, env, reason] of [
  ["development", { ...ENTRA, FM_MODE: "development" }, /FM_MODE=development/],
  ["no identity source", {}, /FM_ADMIN_IDENTITY=entra/],
  ["Tailscale, which is safe only on loopback", { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "dilo@example.com" }, /FM_ADMIN_IDENTITY=entra/],
  ["Entra with nobody allowed", { ...ENTRA, FM_ENTRA_ALLOWED: "" }, /FM_ENTRA_ALLOWED/],
  ["a port that is not one", { ...ENTRA, PORT: "http" }, /PORT/],
  ["no database", ENTRA, /"database":"refused"/],
] as const) {
  test(`npm run admin refuses to start with ${what}`, () => {
    const { status, said } = start(env as Record<string, string>);
    assert.equal(status, 1, said);
    assert.match(said, reason);
    assert.doesNotMatch(said, /dilo@example\.com/);
  });
}
