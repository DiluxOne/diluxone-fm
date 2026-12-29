// Inicio shows the deploy (#584): infra/deploy.sh writes FM_RUN_DIR/deploy-status.json (commits, a commit's subject,
// times, a fixed result word and the pin); the controller reads it against schema/deploy-status.schema.json, gives
// null for a missing or invalid file, sends it to the page in its state and records a `high` event once per deploy or
// rollback, with the commits and the time only. The E2E e2e/deploy.spec.ts drives the card in a real browser.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readDeployStatus, deployEvents } from "../controller/deploy-status.ts";
import { deployStatusFile } from "../controller/paths.ts";
import { EVENT_TYPES } from "../controller/security.ts";
import { openTestStorage } from "./helpers/pg.mts";

const ROOT = path.join(import.meta.dirname, "..");
const DEPLOYED = { result: "deployed", commit: "bbbbbbb", previous: "aaaaaaa", title: "feat: the radio deploys itself (#584)", deployedAt: "2026-12-21T10:00:00Z", checkedAt: "2026-12-21T10:05:00Z", hold: null, refused: null };

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-deploy-status-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("C5: the status file is FM_RUN_DIR/deploy-status.json, never on the data volume", () => {
  assert.equal(deployStatusFile({ FM_RUN_DIR: "/tmp/run" }), "/tmp/run/deploy-status.json");
  assert.equal(deployStatusFile({}), "/run/diluxone/deploy-status.json");
  // deploy.sh writes the same file.
  assert.match(fs.readFileSync(path.join(ROOT, "infra/deploy.sh"), "utf8"), /STATUS="\$RUN\/deploy-status\.json"/);
});

test("C5: a valid status is read as it is: a deploy, a rollback, nothing new and a pin", (t) => {
  const dir = tmp(t);
  const file = path.join(dir, "deploy-status.json");
  const cases = [
    DEPLOYED,
    { ...DEPLOYED, result: "rolled_back", commit: "aaaaaaa", previous: "bbbbbbb", refused: "bbbbbbb" },
    { ...DEPLOYED, result: "unchanged", deployedAt: null, previous: null },
    { ...DEPLOYED, result: "held", hold: "feat/523-vote-panel" },
  ];
  for (const status of cases) {
    fs.writeFileSync(file, JSON.stringify(status));
    assert.deepEqual(readDeployStatus(file), status);
  }
});

test("C5: a missing, unreadable or invalid status is null, so Inicio shows nothing for the deploy", (t) => {
  const dir = tmp(t);
  const file = path.join(dir, "deploy-status.json");
  assert.equal(readDeployStatus(file), null, "missing");
  const bad = [
    "not json",
    JSON.stringify({ ...DEPLOYED, result: "pushed" }),
    JSON.stringify({ ...DEPLOYED, commit: "<img src=x>" }),
    JSON.stringify({ ...DEPLOYED, hold: "--upload-pack=x" }),
    JSON.stringify({ ...DEPLOYED, title: "x".repeat(121) }),
    JSON.stringify({ ...DEPLOYED, extra: "chat text" }),
    JSON.stringify({ ...DEPLOYED, deployedAt: "yesterday" }),
    JSON.stringify({ ...DEPLOYED, refused: "main" }),
    JSON.stringify((({ checkedAt, ...rest }) => rest)(DEPLOYED)),
    JSON.stringify("x".repeat(10_000)),
  ];
  for (const text of bad) {
    fs.writeFileSync(file, text);
    assert.equal(readDeployStatus(file), null, text.slice(0, 60));
  }
  // A link is not followed, and a folder is not a file.
  fs.rmSync(file);
  fs.writeFileSync(path.join(dir, "elsewhere.json"), JSON.stringify(DEPLOYED));
  fs.symlinkSync(path.join(dir, "elsewhere.json"), file);
  assert.equal(readDeployStatus(file), null, "a link");
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.equal(readDeployStatus(file), null, "a folder");
});

// The tests' clock: the fixtures' deploys are a day old, whatever day the suite runs.
const NOW = Date.parse("2026-12-22T10:00:00Z");

test("C5: a deploy and a rollback each record one high event with the commits and the time only, once, across restarts", async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, "deploy-status.json");
  assert.equal(EVENT_TYPES.deploy_done.severity, "high");
  assert.equal(EVENT_TYPES.deploy_rolled_back.severity, "high");
  const storage = await openTestStorage();
  const events = async () => (await storage.security.page({}, Date.now())).items.filter((e: any) => e.type.startsWith("deploy_"));
  const check = deployEvents({ file, security: storage.security, now: () => NOW });

  assert.equal(await check(), null, "no file, no event");
  fs.writeFileSync(file, JSON.stringify(DEPLOYED));
  assert.equal(await check(), "deploy_done");
  assert.equal(await check(), null, "the same deploy once");
  // The controller restarted (a deploy restarts it): the stored event still counts.
  assert.equal(await deployEvents({ file, security: storage.security, now: () => NOW })(), null);
  assert.deepEqual((await events()).map((e: any) => [e.type, e.severity, e.details]), [["deploy_done", "high", { commit: "bbbbbbb", previous: "aaaaaaa", deployedAt: "2026-12-21T10:00:00Z" }]]);
  // Nothing new and a pin record nothing.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "unchanged" }));
  assert.equal(await check(), null);
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "held", hold: "feat/x" }));
  assert.equal(await check(), null);
  // A rollback is its own event.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "rolled_back", commit: "aaaaaaa", previous: "ccccccc", deployedAt: "2026-12-21T11:00:00Z", refused: "ccccccc" }));
  assert.equal(await check(), "deploy_rolled_back");
  assert.equal(await check(), null);
  const rolled = (await events()).find((e: any) => e.type === "deploy_rolled_back");
  assert.deepEqual(rolled.details, { commit: "aaaaaaa", previous: "ccccccc", deployedAt: "2026-12-21T11:00:00Z" });
  assert.equal(rolled.actor, null);
  assert.equal(rolled.excerpt, null);
  // A second deploy at another time is another event.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, commit: "ddddddd", deployedAt: "2026-12-21T11:30:00Z" }));
  assert.equal(await check(), "deploy_done");
  assert.equal((await events()).length, 3);
});

test("C5: a deploy or a rollback the controller only sees after the next run rewrote the result is still recorded, once, by its deployedAt", async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, "deploy-status.json");
  const storage = await openTestStorage();
  const check = deployEvents({ file, security: storage.security, now: () => NOW });
  const types = async () => (await storage.security.page({}, Date.now())).items.filter((e: any) => e.type.startsWith("deploy_")).map((e: any) => [e.type, e.details]);
  // A rollback, read only after the next run found main still at the refused commit: unchanged, the refused one kept.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "unchanged", commit: "aaaaaaa", previous: "ccccccc", deployedAt: "2026-12-21T11:00:00Z", refused: "ccccccc" }));
  assert.equal(await check(), "deploy_rolled_back");
  assert.equal(await check(), null);
  // The same, read while pinned.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "held", hold: "feat/x", commit: "aaaaaaa", previous: "ccccccc", deployedAt: "2026-12-21T11:00:00Z", refused: "ccccccc" }));
  assert.equal(await check(), null, "the same rollback once");
  // A deploy, read only after the next run found nothing new.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "unchanged", commit: "ddddddd", previous: "aaaaaaa", deployedAt: "2026-12-21T11:30:00Z" }));
  assert.equal(await check(), "deploy_done");
  assert.deepEqual(await types(), [
    ["deploy_done", { commit: "ddddddd", previous: "aaaaaaa", deployedAt: "2026-12-21T11:30:00Z" }],
    ["deploy_rolled_back", { commit: "aaaaaaa", previous: "ccccccc", deployedAt: "2026-12-21T11:00:00Z" }],
  ]);
  // A commit provisioned by hand has no deployedAt: nothing.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "unchanged", deployedAt: null }));
  assert.equal(await check(), null);
});

test("C5: a deploy older than the security log's 30 days is not recorded again once its event was purged", async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, "deploy-status.json");
  const storage = await openTestStorage();
  const now = Date.parse("2026-12-21T10:00:00Z");
  const check = deployEvents({ file, security: storage.security, now: () => now });
  // No deploy for 31 days: the event was purged, the status file still names the old deployedAt.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, result: "unchanged", deployedAt: "2026-11-20T09:59:00Z" }));
  assert.equal(await check(), null);
  assert.equal((await storage.security.page({}, now)).items.filter((e: any) => e.type.startsWith("deploy_")).length, 0);
  // One 29 days old is still recorded.
  fs.writeFileSync(file, JSON.stringify({ ...DEPLOYED, deployedAt: "2026-11-22T10:00:00Z" }));
  assert.equal(await check(), "deploy_done");
});

test("C5: two checks that overlap record one deploy once, and a failing write does not stop the next check", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-deploy-status-"));
  try {
    const file = path.join(dir, "deploy-status.json");
    fs.writeFileSync(file, JSON.stringify(DEPLOYED));
    const stored: any[] = [];
    let fail = true;
    const security = {
      latest: async (type: string) => {
        await new Promise((r) => setTimeout(r, 5));
        return stored.filter((e) => e.type === type).at(-1) ?? null;
      },
      record: async (e: any) => {
        await new Promise((r) => setTimeout(r, 5));
        if (fail) {
          fail = false;
          throw new Error("database down");
        }
        stored.push(e);
        return e;
      },
    };
    const check = deployEvents({ file, security: security as any, now: () => NOW });
    await assert.rejects(check(), /database down/);
    assert.deepEqual(await Promise.all([check(), check(), check()]), ["deploy_done", null, null]);
    assert.equal(stored.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("C5: the controller sends the status to Inicio in its state, and Inicio paints a Despliegue card with textContent", () => {
  const control = fs.readFileSync(path.join(ROOT, "controller/control.ts"), "utf8");
  assert.match(control, /deploy: readDeployStatus\(deployFile\)/);
  assert.match(control, /deployEvents\(/);
  const app = fs.readFileSync(path.join(ROOT, "simulator/app.js"), "utf8");
  assert.match(app, /"localDoor", "deploy"\]/);
  // The card's words live in simulator/home-cards.js (#531); admin.js only draws them, with textContent.
  const cards = fs.readFileSync(path.join(ROOT, "simulator/home-cards.js"), "utf8");
  const card = cards.slice(cards.indexOf("const DEPLOY_RESULTS"));
  for (const word of ["Desplegado", "Sin cambios", "Revertido", "Retenido", "Fijado en"]) assert.ok(card.includes(word), word);
  assert.doesNotMatch(cards, /innerHTML/);
  const admin = fs.readFileSync(path.join(ROOT, "simulator/admin.js"), "utf8");
  assert.match(admin, /if \(s\.deploy\) cards\.push\(homeCard\("deploy", s\.deploy\)\)/);
});
