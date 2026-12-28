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
    assert.equal(files[step], path.join(run, `${step}-restart`));
    writeRestartTrigger(files[step], Date.now());
  }
  assert.deepEqual(fs.readdirSync(run).sort(), RESTART_STEPS.map((s) => `${s}-restart`).sort());
  assert.deepEqual(fs.readdirSync(data), []);
});

test("YouTube's restartStream writes the browser-restart trigger under FM_RUN_DIR", (t) => {
  const { data, run, env } = folders(t);
  const lines: string[] = [];
  streamRestarter(env, (line) => lines.push(line))();
  assert.deepEqual(fs.readdirSync(run), ["browser-restart"]);
  assert.deepEqual(fs.readdirSync(data), []);
  assert.deepEqual(lines, []);
});

test("the trigger files default to /run/diluxone", () => {
  const files = restartFiles({ FM_DATA_DIR: "/mnt/volume" });
  for (const step of RESTART_STEPS) assert.equal(files[step], `/run/diluxone/${step}-restart`);
});

test("control.ts builds its restart files and restartStream from FM_RUN_DIR, never from its data folder", () => {
  const source = fs.readFileSync(path.join(ROOT, "controller/control.ts"), "utf8");
  assert.doesNotMatch(source, /path\.join\(dataDir,[^)]*-restart/);
  assert.match(source, /restartFiles: restartFiles\(env\)/);
  assert.match(source, /restartStream: streamRestarter\(env/);
});

test("fm-*-restart.path watch FM_RUN_DIR's default", () => {
  for (const step of RESTART_STEPS) {
    const unit = fs.readFileSync(path.join(ROOT, "infra/systemd", `fm-${step}-restart.path`), "utf8");
    const watched = unit.split("\n").filter((l) => l.startsWith("PathModified="));
    assert.deepEqual(watched, [`PathModified=/run/diluxone/${step}-restart`], step);
    assert.doesNotMatch(unit, /\/var\/lib\/diluxone/, step);
  }
});

test("/run/diluxone is a tmpfiles.d folder only diluxone writes, and fm-round and fm-stream use it", () => {
  const conf = fs.readFileSync(path.join(ROOT, "infra/tmpfiles/diluxone.conf"), "utf8");
  assert.deepEqual(conf.split("\n").filter((l) => l && !l.startsWith("#")), ["d /run/diluxone 0750 diluxone diluxone -"]);
  const round = fs.readFileSync(path.join(ROOT, "infra/systemd/fm-round.service"), "utf8");
  assert.match(round, /^Environment=FM_RUN_DIR=\/run\/diluxone$/m);
  assert.match(round, /^Environment=FM_ONAIR_FRAME=\/run\/diluxone\/onair\/frame\.jpg$/m);
  const stream = fs.readFileSync(path.join(ROOT, "infra/systemd/fm-stream.service"), "utf8");
  assert.match(stream, /^RuntimeDirectory=diluxone\/onair$/m);
  const provision = fs.readFileSync(path.join(ROOT, "infra/provision.sh"), "utf8");
  // The repo's entry, then one run folder per station (#599).
  assert.match(provision, /install_text "\$\(cat "\$R\$APP\/infra\/tmpfiles\/diluxone\.conf";.*"\$TMPFILES" 644 root:root/);
});
