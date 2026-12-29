// Runtime files belong to the running machine (#504): the watchdog's trigger files go to FM_RUN_DIR, never to the data
// volume, and the root path units watch /run/diluxone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RESTART_STEPS, writeRestartTrigger } from "../controller/music-health.ts";
import { restartFiles, streamRestarter } from "../controller/paths.ts";

const ROOT = path.join(import.meta.dirname, "..");

function folders(t: { after: (fn: () => void) => void }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "fm-run-dir-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const data = path.join(base, "data");
  const run = path.join(base, "run");
  fs.mkdirSync(data);
  fs.mkdirSync(run);
  return { data, run, env: { FM_DATA_DIR: data, FM_RUN_DIR: run } };
}

test("each restart step's trigger file is written under FM_RUN_DIR and nothing lands on the data volume", (t) => {
  const { data, run, env } = folders(t);
  const files = restartFiles(env);
  assert.deepEqual(Object.keys(files).sort(), [...RESTART_STEPS].sort());
  for (const step of RESTART_STEPS) {
    // The station's own folder (#599): mar-de-ajo by default.
    assert.equal(files[step], path.join(run, "mar-de-ajo", `${step}-restart`));
    fs.mkdirSync(path.dirname(files[step]), { recursive: true });
    writeRestartTrigger(files[step], Date.now());
  }
  assert.deepEqual(fs.readdirSync(path.join(run, "mar-de-ajo")).sort(), RESTART_STEPS.map((s) => `${s}-restart`).sort());
  assert.deepEqual(fs.readdirSync(data), []);
});

test("YouTube's restartStream writes the browser-restart trigger under FM_RUN_DIR", (t) => {
  const { data, run, env } = folders(t);
  const lines: string[] = [];
  fs.mkdirSync(path.join(run, "mar-de-ajo"));
  streamRestarter(env, (line) => lines.push(line))();
  assert.deepEqual(fs.readdirSync(path.join(run, "mar-de-ajo")), ["browser-restart"]);
  assert.deepEqual(fs.readdirSync(data), []);
  assert.deepEqual(lines, []);
});

test("the trigger files default to the station's folder in /run/diluxone", () => {
  const files = restartFiles({ FM_DATA_DIR: "/mnt/volume" });
  for (const step of RESTART_STEPS) assert.equal(files[step], `/run/diluxone/mar-de-ajo/${step}-restart`);
});

test("control.ts builds its restart files and restartStream from FM_RUN_DIR, never from its data folder", () => {
  const source = fs.readFileSync(path.join(ROOT, "controller/control.ts"), "utf8");
  assert.doesNotMatch(source, /path\.join\(dataDir,[^)]*-restart/);
  assert.match(source, /restartFiles: restartFiles\(env\)/);
  assert.match(source, /restartStream: streamRestarter\(env/);
});

test("fm-*-restart@.path watch their own station's folder under FM_RUN_DIR's default (#599)", () => {
  for (const step of RESTART_STEPS) {
    const unit = fs.readFileSync(path.join(ROOT, "infra/systemd", `fm-${step}-restart@.path`), "utf8");
    const watched = unit.split("\n").filter((l) => l.startsWith("PathModified="));
    assert.deepEqual(watched, [`PathModified=/run/diluxone/%i/${step}-restart`], step);
    assert.doesNotMatch(unit, /\/var\/lib\/diluxone/, step);
  }
});

test("/run/diluxone is a tmpfiles.d folder only diluxone writes, and each station's fm-round and fm-stream use it", () => {
  const conf = fs.readFileSync(path.join(ROOT, "infra/tmpfiles/diluxone.conf"), "utf8");
  assert.deepEqual(conf.split("\n").filter((l) => l && !l.startsWith("#")), ["d /run/diluxone 0750 diluxone diluxone -"]);
  // FM_RUN_DIR and FM_ONAIR_FRAME come from the station's env file (#599), which both units read.
  for (const name of ["fm-round", "fm-stream"]) {
    assert.match(fs.readFileSync(path.join(ROOT, "infra/systemd", `${name}@.service`), "utf8"), /^EnvironmentFile=\/etc\/diluxone\/stations\/%i\.env$/m, name);
  }
  const provision = fs.readFileSync(path.join(ROOT, "infra/provision.sh"), "utf8");
  assert.match(provision, /"FM_RUN_DIR=\$RUN"/);
  assert.match(provision, /frame="\$RUN\/onair\/frame\.jpg"/, "mar-de-ajo's frame where it was");
  assert.match(provision, /frame="\$RUN\/\$id\/onair\/frame\.jpg"/, "another station's in its own folder");
  // The repo's entry, then one run folder per station (#599).
  assert.match(provision, /install_text "\$\(cat "\$R\$APP\/infra\/tmpfiles\/diluxone\.conf";.*"\$TMPFILES" 644 root:root/);
});
