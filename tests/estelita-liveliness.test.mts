// How lively Estelita is on her own (#556): one setting in Administración (calm, normal, lively), validated,
// audited through the settings route, sent to every scene live, and the scene's scheduler gives her fewer moments of
// her own an hour at "calm" than at "lively".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { WebSocket } from "ws";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { startController } from "../controller/controller.ts";
import { startControlServer } from "../controller/control-server.ts";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { withRev } from "./helpers/settings-rev.mts";
import { UsageLog } from "../controller/usage.ts";

const require = createRequire(import.meta.url);
const whims = require("../scene/whims.js");
const messages = require("../scene/messages.js");

test("C4: the setting is one of three levels, normal by default, and an unknown one is refused", () => {
  assert.equal(DEFAULTS.estelita.liveliness, "normal");
  for (const level of ["calm", "normal", "lively"]) assert.equal(validateSettings(mergeSettings(DEFAULTS, { estelita: { liveliness: level as any } })).ok, true, level);
  for (const bad of ["wild", "", 3, null]) {
    const r = validateSettings(mergeSettings(DEFAULTS, { estelita: { liveliness: bad as any } }));
    assert.equal(r.ok, false, String(bad));
    assert.ok(!r.ok && r.errors.some((e) => e.startsWith("estelita.liveliness")));
  }
  const store = new SettingsStore();
  assert.throws(() => store.update({ estelita: { liveliness: "wild" as any } }));
  assert.equal(store.get().estelita.liveliness, "normal", "a refused value is never applied");
  // A settings file from before the setting merges to the default; a saved level is kept across restarts.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-liveliness-"));
  const file = path.join(dir, "settings.json");
  const saved = new SettingsStore({ file });
  saved.update({ estelita: { liveliness: "calm" } });
  assert.equal(new SettingsStore({ file }).get().estelita.liveliness, "calm");
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  delete old.estelita;
  fs.writeFileSync(file, JSON.stringify(old));
  assert.equal(new SettingsStore({ file }).get().estelita.liveliness, "normal");
});

test("C4: the scene takes the controller's `liveliness` only as one of the levels", () => {
  assert.deepEqual(messages.validate({ type: "liveliness", level: "lively" }), { type: "liveliness", level: "lively" });
  assert.equal(messages.validate({ type: "liveliness", level: "wild" }), null);
  assert.equal(messages.validate({ type: "liveliness" }), null);
});

test("C4: a change through the settings route is audited with who made it and sent to every scene live", async () => {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const settings = new SettingsStore();
  const controller = await startController({ chat, sink: chat, brain, settings, wsPort: 0, weather: false, log: () => {}, mode: "development", storage });
  const guard = createAdminGuard({ mode: "development", storage });
  const server = startControlServer({ mode: "development", port: 0, scenePort: 1, wsPort: controller.wsPort(), controller, usage: new UsageLog({}), storage, guard });
  await new Promise((r) => server.server.once("listening", r));
  const base = `http://127.0.0.1:${(server.server.address() as any).port}`;
  const post = async (body: unknown) => {
    const res = await fetch(`${base}/api/settings`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(withRev("POST", "/api/settings", body, settings)) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  try {
    const got: any[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data))));
    await new Promise((r) => ws.once("open", r));
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.find((m) => m.type === "liveliness"), { type: "liveliness", level: "normal" }, "on connect");
    got.length = 0;
    const changed = await post({ estelita: { liveliness: "lively" } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.settings.estelita.liveliness, "lively");
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.filter((m) => m.type === "liveliness"), [{ type: "liveliness", level: "lively" }]);
    const audit = (await storage.auditPage({ action: "settings.update" })).items;
    assert.ok(audit.some((a) => a.actor === "dev-local" && JSON.stringify(a.details).includes("lively")), "audited with who made it");
    // Refused: an unknown level changes nothing and goes to no scene.
    got.length = 0;
    const refused = await post({ estelita: { liveliness: "wild" } });
    assert.equal(refused.status, 400);
    assert.equal(settings.get().estelita.liveliness, "lively");
    // Another setting does not send it again.
    await post({ blocks: { passMinutes: 4 } });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(got.filter((m) => m.type === "liveliness").length, 0);
  } finally {
    ws.close();
    server.close();
    controller.close();
  }
});

// An hour of her free and calm, at each level, polling the scheduler at 1 s steps.
function momentsAnHour(level: string, seed: number) {
  const sched = whims.createScheduler({ random: whims.seeded(seed), liveliness: level });
  let n = 0;
  let busyUntil = 0;
  for (let t = 0; t < 3600000; t += 1000) {
    sched.tick(1000, t, t < busyUntil ? "lively" : "calm");
    if (t < busyUntil) continue;
    const id = sched.poll(t, { free: true, hour: 9, period: "day" });
    if (id) {
      n++;
      busyUntil = t + whims.lengthOf(id);
    }
  }
  return n;
}

test("C4: calm gives fewer moments an hour than normal, and normal fewer than lively", () => {
  const mean = (level: string) => {
    let sum = 0;
    for (let seed = 1; seed <= 40; seed++) sum += momentsAnHour(level, seed);
    return sum / 40;
  };
  const calm = mean("calm");
  const normal = mean("normal");
  const lively = mean("lively");
  assert.ok(calm < normal && normal < lively, `calm ${calm}, normal ${normal}, lively ${lively}`);
  assert.ok(calm >= 1.5 && calm <= 4.5, `calm ${calm}`);
  assert.ok(lively >= 7 && lively <= 13, `lively ${lively}`);
});

test("C4: a new level applies live: the next moment comes at the new pace", () => {
  const sched = whims.createScheduler({ random: whims.seeded(1), liveliness: "calm" });
  sched.poll(0, { free: false });
  const calmNext = sched.nextAt;
  assert.equal(sched.setLiveliness("wild"), false);
  assert.equal(sched.liveliness, "calm");
  assert.equal(sched.setLiveliness("lively"), true);
  sched.poll(0, { free: false });
  assert.ok(sched.nextAt <= 3600000 / 10 * 1.5, `lively: next in ${sched.nextAt} ms`);
  assert.ok(calmNext >= 3600000 / 3 * 0.5, `calm: next in ${calmNext} ms`);
});
