// #599 C3: station a's on-air watchdog climbs to the audio step and writes its trigger file. The file is in a's own run
// folder (FM_RUN_DIR/a/audio-restart, controller/paths.ts), the one fm-audio-restart@a.path watches, and the root
// oneshot it starts restarts only a's units; station b's folder stays empty and none of b's units is named.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BROWSER_RESTART_EVERY_MS, RESTART_STEPS, createMusicHealth, writeRestartTrigger, type RestartStep } from "../controller/music-health.ts";
import { restartFiles, stationRunDir } from "../controller/paths.ts";

const ROOT = path.join(import.meta.dirname, "..");
const kiosk = { id: "k1", embed: "standalone" } as const;
const playing = { type: "music_state", scene: kiosk, running: true, transport: "started", db: -22.5, playing: true };

// A template's key=value lines, its %i replaced by the instance.
function instance(file: string, id: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const line of fs.readFileSync(path.join(ROOT, "infra/systemd", file), "utf8").replaceAll("%i", id).split("\n")) {
    const m = /^([A-Za-z]+)=(.*)$/.exec(line);
    if (m) (out[m[1]] ||= []).push(m[2]);
  }
  return out;
}

// Station a's watchdog: the page plays, the air stays silent, the ladder climbs; each step writes a's trigger file.
function climbToAudio(env: Record<string, string>) {
  let now = 1_000_000;
  const files = restartFiles(env);
  const steps: RestartStep[] = [];
  const health = createMusicHealth({
    now: () => now,
    record: () => {},
    requestRestart: (step) => {
      steps.push(step);
      writeRestartTrigger(files[step], now);
    },
    connected: () => true,
  });
  health.report(playing as never);
  for (let t = 0; !steps.includes("audio") && t < 3 * BROWSER_RESTART_EVERY_MS; t += 5000) {
    now += 5000;
    health.report(playing as never);
    if (t % 30_000 === 0) health.onAir(-91);
    health.check();
  }
  return steps;
}

test("C3: station a's watchdog at the audio step writes a's own trigger, and the unit it starts restarts only a's units", (t) => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), "fm-station-restart-"));
  t.after(() => fs.rmSync(run, { recursive: true, force: true }));
  const a = { FM_RUN_DIR: run, FM_STATION_ID: "a" };
  const b = { FM_RUN_DIR: run, FM_STATION_ID: "b" };
  for (const env of [a, b]) fs.mkdirSync(stationRunDir(env), { recursive: true });

  // Each station's trigger files sit in its own run folder, never shared.
  for (const step of RESTART_STEPS) {
    assert.equal(restartFiles(a)[step], path.join(run, "a", `${step}-restart`));
    assert.notEqual(restartFiles(a)[step], restartFiles(b)[step]);
  }

  const steps = climbToAudio(a);
  assert.deepEqual(steps, ["browser", "audio"], "the ladder reached the audio step");
  assert.deepEqual(fs.readdirSync(path.join(run, "a")).sort(), ["audio-restart", "browser-restart"]);
  assert.deepEqual(fs.readdirSync(path.join(run, "b")), [], "nothing in b's folder");

  // On the machine (FM_RUN_DIR=/run/diluxone), a's audio trigger is the file fm-audio-restart@a.path watches, and no
  // other station's path unit watches it.
  const machine = (id: string) => restartFiles({ FM_STATION_ID: id }).audio;
  const watchA = instance("fm-audio-restart@.path", "a");
  assert.deepEqual(watchA.PathModified, [machine("a")]);
  assert.notDeepEqual(instance("fm-audio-restart@.path", "b").PathModified, [machine("a")]);
  assert.deepEqual(watchA.Unit, ["fm-audio-restart@a.service"]);

  // The oneshot it starts restarts a's PulseAudio, browser and stream, one fixed command naming only @a units.
  const service = instance("fm-audio-restart@.service", "a");
  assert.equal(service.ExecStart.length, 1);
  const m = /^\/usr\/bin\/systemctl restart (.+)$/.exec(service.ExecStart[0]);
  assert.ok(m, service.ExecStart[0]);
  const units = m[1].split(/\s+/);
  assert.deepEqual(units, ["fm-audio@a.service", "fm-browser@a.service", "fm-stream@a.service"]);
  for (const unit of units) assert.match(unit, /^fm-[a-z]+@a\.service$/, "only station a's units");
  assert.equal(service.EnvironmentFile, undefined, "it reads no file");
  assert.equal(service.User, undefined, "root: diluxone still has no sudo");

  // Every step's pair is per station in the same way.
  for (const step of RESTART_STEPS) {
    assert.deepEqual(instance(`fm-${step}-restart@.path`, "a").PathModified, [restartFiles({ FM_STATION_ID: "a" })[step]], step);
    const exec = instance(`fm-${step}-restart@.service`, "a").ExecStart[0];
    for (const unit of exec.replace("/usr/bin/systemctl restart ", "").split(/\s+/)) assert.match(unit, /^fm-[a-z]+@a\.service$/, `${step}: ${unit}`);
  }
});

test("C3: a station id that could name another station's files is refused", () => {
  for (const bad of ["../b", "a/b", ".", "A", ""]) {
    if (bad === "") assert.equal(stationRunDir({ FM_STATION_ID: bad }), "/run/diluxone/mar-de-ajo", "empty is the default station");
    else assert.throws(() => restartFiles({ FM_STATION_ID: bad }), /not a station id/, bad);
  }
});
