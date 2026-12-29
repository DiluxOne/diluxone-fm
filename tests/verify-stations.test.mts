// #599 C4: infra/verify.sh checks every station in STATIONS_DIR with the systemctl SYSTEMCTL names. With two stations
// and one's stream stopped, it reports that station alone: "FAIL <station>: fm-stream not active", "ok <station>" for
// the other, and exits non-zero. Both overrides come from the test, never the machine's.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SCRIPT = path.join(import.meta.dirname, "..", "infra", "verify.sh");
const UNITS = ["fm-xvfb", "fm-audio", "fm-scene", "fm-browser", "fm-stream", "fm-round"];

function machine(t: test.TestContext, stations: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-verify-stations-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stationsDir = path.join(dir, "stations");
  fs.mkdirSync(stationsDir);
  for (const [id, text] of Object.entries(stations)) {
    fs.writeFileSync(path.join(stationsDir, `${id}.env`), text);
    fs.writeFileSync(path.join(stationsDir, `${id}.secrets.env`), "YT_STREAM_KEY=\n", { mode: 0o600 });
  }
  // A systemctl that logs its calls and answers is-active from a list of the units that are down.
  const down = path.join(dir, "down");
  const calls = path.join(dir, "calls");
  fs.writeFileSync(down, "");
  const systemctl = path.join(dir, "systemctl");
  fs.writeFileSync(
    systemctl,
    [
      "#!/usr/bin/env bash",
      `echo "$*" >> ${JSON.stringify(calls)}`,
      'if [[ "$1" == is-active ]]; then unit="${!#}"; ! grep -qxF "$unit" ' + JSON.stringify(down) + "; exit $?; fi",
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const run = (checks: string[]) => {
    const r = spawnSync("bash", [SCRIPT, ...checks], { env: { PATH: process.env.PATH!, STATIONS_DIR: stationsDir, SYSTEMCTL: systemctl }, encoding: "utf8" });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls: fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : [] };
  };
  return { stationsDir, down, run };
}

const station = (id: string, display: number, base: number) =>
  [`FM_STATION_ID=${id}`, `DISPLAY=:${display}`, `FM_PULSE_SINK=fm-${id}`, `FM_SCENE_PORT=${base}`, `FM_WS_PORT=${base + 1}`, `FM_CONTROL_PORT=${base + 3}`, ""].join("\n");

test("C4: verify.sh with two stations reports the one whose stream is stopped, alone", (t) => {
  const m = machine(t, { a: station("a", 100, 8090), b: station("b", 101, 8100) });
  const all = m.run(["stations"]);
  assert.equal(all.status, 0, all.stdout + all.stderr);
  assert.match(all.stdout, /^ok a$/m);
  assert.match(all.stdout, /^ok b$/m);
  // It asked the stubbed systemctl about each station's own units.
  for (const id of ["a", "b"]) for (const unit of UNITS) assert.ok(all.calls.some((c) => c.startsWith("is-active") && c.endsWith(` ${unit}@${id}`)), `${unit}@${id}`);

  fs.writeFileSync(m.down, "fm-stream@b\n");
  const r = m.run(["stations"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /^FAIL b: fm-stream not active$/m);
  assert.match(r.stdout, /^ok a$/m);
  assert.doesNotMatch(r.stdout, /^FAIL a/m);
  assert.doesNotMatch(r.stdout, /^ok b$/m);
  assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("FAIL")).length, 1, r.stdout);
});

test("C4: verify.sh fails a station whose env file holds a secret, naming the key only, and is in the default run", (t) => {
  const m = machine(t, { a: station("a", 100, 8090) + "YT_STREAM_KEY=never-printed-1234\n" });
  const r = m.run(["stations"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /^FAIL a: .*YT_STREAM_KEY/m);
  assert.ok(!r.stdout.includes("never-printed-1234") && !r.stderr.includes("never-printed-1234"));
  assert.match(fs.readFileSync(SCRIPT, "utf8"), /checks=\(stations restart display pointer ports secrets music deploy\)/);
});
