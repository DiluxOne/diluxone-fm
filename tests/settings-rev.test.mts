// C2 (#597): every settings answer carries `rev`, every save sends it back; two admins who read the same rev both save,
// the first is kept at the next rev and the second answers 409 with nothing changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SettingsRepo } from "../controller/store/settings-repo.ts";
import { adminServer, ADMIN_NOW } from "./helpers/admin-server.mts";

test("C2: two admins who read rev 3 both save: the first is rev 4, the second answers 409 and changes nothing", async () => {
  const a = await adminServer();
  try {
    // Two saves bring the row to rev 3.
    let rev = (await a.request("GET", "/api/config")).json.rev;
    assert.equal(rev, 1);
    for (const n of [101, 102]) {
      const r = await a.post({ rounds: { repliesPerDay: n }, rev });
      assert.equal(r.status, 200, r.body);
      rev = r.json.rev;
    }
    assert.equal(rev, 3);

    // Both admins read rev 3.
    const readByA = (await a.request("GET", "/api/config", undefined, "ana@example.com")).json.rev;
    const readByB = (await a.request("GET", "/api/config", undefined, "beto@example.com")).json.rev;
    assert.equal(readByA, 3);
    assert.equal(readByB, 3);

    const first = await a.post({ rounds: { repliesPerDay: 200 }, rev: readByA }, "ana@example.com");
    assert.equal(first.status, 200, first.body);
    assert.equal(first.json.rev, 4);
    assert.equal(first.json.settings.rounds.repliesPerDay, 200);

    const second = await a.post({ rounds: { repliesPerDay: 250 }, library: { minApproved: 2 }, rev: readByB }, "beto@example.com");
    assert.equal(second.status, 409);
    assert.match(second.json.error, /Otro administrador guardó cambios/);
    assert.equal(second.json.rev, 4);

    // Nothing of the second save is anywhere: memory, the database, the audit.
    assert.equal(a.settings.get().rounds.repliesPerDay, 200);
    assert.equal(a.settings.get().library.minApproved, 6);
    const row = await new SettingsRepo(a.storage.db, a.storage.station).read();
    assert.equal(row!.version, 4);
    assert.equal((row!.data as any).rounds.repliesPerDay, 200);
    assert.equal(row!.updatedBy, "ana@example.com");
    const audits = (await a.storage.auditPage({ action: "settings.update" }, ADMIN_NOW)).items;
    assert.equal(audits.length, 3);
    assert.ok(!audits.some((x: any) => x.actor === "beto@example.com"), "the refused save is not audited");
  } finally {
    await a.close();
  }
});

test("C2: a save with no rev answers 409 and changes nothing", async () => {
  const a = await adminServer();
  try {
    const r = await a.post({ rounds: { repliesPerDay: 9 } });
    assert.equal(r.status, 409);
    assert.equal(r.json.rev, 1);
    assert.equal(a.settings.get().rounds.repliesPerDay, 300);
    const bad = await a.post({ rounds: { repliesPerDay: 9 }, rev: "1" });
    assert.equal(bad.status, 409);
    // A bad value with the right rev is still a 400, and the rev stays.
    const invalid = await a.post({ rounds: { repliesPerDay: -1 }, rev: 1 });
    assert.equal(invalid.status, 400);
    assert.equal(a.settings.rev(), 1);
  } finally {
    await a.close();
  }
});
