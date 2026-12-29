// controller/run-health.ts (#505): the container's health file, written atomically with states only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runHealth, startRunHealth, writeRunHealth } from "../controller/run-health.ts";
import { healthProblem } from "../infra/container/healthcheck.ts";
import { onairFrameFile, processTable } from "../infra/container/processes.ts";

const source = (clients: number, state: string) => ({ sceneClients: () => clients, musicHealth: () => ({ state, since: 1, lastRecovery: null }) });

test("the health holds when it was written, whether a scene is connected and the music's state, nothing else", () => {
  assert.deepEqual(runHealth(source(2, "playing"), 1000), { at: 1000, sceneConnected: true, music: { state: "playing" } });
  assert.deepEqual(runHealth(source(0, "unknown"), 5), { at: 5, sceneConnected: false, music: { state: "unknown" } });
});

test("it is written atomically and leaves no temporary file", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-health-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "health.json");
  assert.equal(writeRunHealth(file, runHealth(source(1, "silent"), 42)), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { at: 42, sceneConnected: true, music: { state: "silent" } });
  assert.deepEqual(fs.readdirSync(dir), ["health.json"]);
});

test("a folder it cannot write logs the reason, never throws", () => {
  const lines: string[] = [];
  assert.equal(writeRunHealth("/nonexistent-fm/health.json", runHealth(source(0, "unknown"), 1), (l) => lines.push(l)), false);
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ runHealth: "not written", reason: "ENOENT" }]);
});

test("it is written at start and on every tick until stopped", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-health-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "health.json");
  let now = 100;
  const writer = startRunHealth({ file, source: source(1, "playing"), everyMs: 20, now: () => now });
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).at, 100);
  now = 200;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).at, 200);
  writer.stop();
  now = 300;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).at, 200);
});

test("the image's health check reads the station's health.json and the on-air frame, each fresh under 30 s", (t) => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), "fm-run-"));
  t.after(() => fs.rmSync(run, { recursive: true, force: true }));
  const env = { FM_RUN_DIR: run, FM_STATION_ID: "pinamar" };
  const now = Date.now();
  assert.equal(healthProblem(env, now), "health.json missing or unreadable");
  fs.mkdirSync(path.join(run, "pinamar"));
  fs.writeFileSync(path.join(run, "pinamar", "health.json"), JSON.stringify(runHealth(source(1, "playing"), now - 40_000)));
  assert.equal(healthProblem(env, now), "health.json older than 30 s");
  fs.writeFileSync(path.join(run, "pinamar", "health.json"), JSON.stringify(runHealth(source(1, "playing"), now)));
  assert.equal(healthProblem(env, now), "no on-air frame");
  fs.mkdirSync(path.join(run, "onair"));
  fs.writeFileSync(path.join(run, "onair", "frame.jpg"), "");
  assert.equal(healthProblem(env, now), null);
  assert.equal(healthProblem(env, now + 60_000), "health.json older than 30 s");
  // Another station's file is not this one's health.
  assert.equal(healthProblem({ FM_RUN_DIR: run }, now), "health.json missing or unreadable");
});

test("the health check reads the very frame the container's stream writes, from one shared path", () => {
  const env = { FM_RUN_DIR: "/tmp/fm-run-x", FM_STATION_ID: "pinamar" };
  const table = processTable(env);
  assert.equal(onairFrameFile(env.FM_RUN_DIR), table.stream.env.FM_ONAIR_FRAME);
  assert.equal(onairFrameFile(env.FM_RUN_DIR), table.round.env.FM_ONAIR_FRAME);
  assert.doesNotMatch(fs.readFileSync(path.join(import.meta.dirname, "..", "infra", "container", "healthcheck.ts"), "utf8"), /"frame\.jpg"/);
});
