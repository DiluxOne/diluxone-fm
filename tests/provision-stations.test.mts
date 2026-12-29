// #599 C1: infra/provision.sh --station <id> adds a station to the machine: its env file in STATIONS_DIR with the
// next free display, PulseAudio sink and folder, ports in steps of 10 and its run folder, its own secrets file at
// mode 600 (never another station's stream key), and its tmpfiles line. Run under the infra stubs' temporary root with
// --no-systemctl.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeStubs, seedToken } from "./helpers/infra-stubs.mjs";

const STATIONS = "etc/diluxone/stations";

function box(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
  seedToken(s);
  return s;
}

function provision(s: ReturnType<typeof makeStubs>, args: string[]) {
  const r = s.run("provision.sh", [...args, "--no-systemctl"]);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// An env file's KEY=value lines.
function envFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const SLOTS = ["DISPLAY", "FM_PULSE_SINK", "FM_PULSE_DIR", "FM_SCENE_PORT", "FM_WS_PORT", "FM_CONTROL_PORT", "FM_ONAIR_FRAME"];

test("C1: provision.sh --station a and --station b on one machine write env files whose display, sink, ports and run folder differ", (t) => {
  const s = box(t);
  provision(s, ["--station", "a"]);
  provision(s, ["--station", "b"]);
  const a = envFile(path.join(s.root, STATIONS, "a.env"));
  const b = envFile(path.join(s.root, STATIONS, "b.env"));
  assert.equal(a.FM_STATION_ID, "a");
  assert.equal(b.FM_STATION_ID, "b");
  for (const key of SLOTS) {
    assert.ok(a[key], `a.env has ${key}`);
    assert.ok(b[key], `b.env has ${key}`);
    assert.notEqual(a[key], b[key], key);
  }
  // Every port of one is free in the other, and none is mar-de-ajo's (8080, 8081, 8083).
  const ports = (e: Record<string, string>) => [e.FM_SCENE_PORT, e.FM_WS_PORT, e.FM_CONTROL_PORT].map(Number);
  const all = [...ports(a), ...ports(b), 8080, 8081, 8083];
  assert.equal(new Set(all).size, all.length, all.join(" "));
  // The lowest displays from :100, ports in steps of 10 above mar-de-ajo's.
  assert.equal(a.DISPLAY, ":100");
  assert.equal(b.DISPLAY, ":101");
  assert.deepEqual(ports(a), [8090, 8091, 8093]);
  assert.deepEqual(ports(b), [8100, 8101, 8103]);
  assert.equal(a.FM_PULSE_SINK, "fm-a");
  assert.equal(a.FM_PULSE_DIR, "/run/diluxone-pulse-a");
  // The run folder: FM_RUN_DIR/<station>, the frame inside it.
  const run = (e: Record<string, string>) => path.posix.join(e.FM_RUN_DIR, e.FM_STATION_ID);
  assert.equal(a.FM_RUN_DIR, "/run/diluxone");
  assert.notEqual(run(a), run(b));
  assert.equal(a.FM_ONAIR_FRAME, "/run/diluxone/a/onair/frame.jpg");
  // One tmpfiles line per station's run folder and PulseAudio folder.
  const tmpfiles = fs.readFileSync(path.join(s.root, "etc/tmpfiles.d/diluxone.conf"), "utf8");
  for (const id of ["a", "b"]) {
    assert.match(tmpfiles, new RegExp(`^d /run/diluxone/${id} 0750 diluxone diluxone -$`, "m"));
    assert.match(tmpfiles, new RegExp(`^d /run/diluxone-pulse-${id} 0700 diluxone diluxone -$`, "m"));
  }
  // The env files hold no secret and are root's, 644; each station's secrets file is 600 and holds no key.
  for (const id of ["a", "b"]) {
    const env = path.join(s.root, STATIONS, `${id}.env`);
    assert.equal(fs.statSync(env).mode & 0o777, 0o644);
    assert.equal(s.state().owners[env], "root:root");
    assert.doesNotMatch(fs.readFileSync(env, "utf8"), /^(YT_|ANTHROPIC|FM_REPO_TOKEN)/m);
    const secrets = path.join(s.root, STATIONS, `${id}.secrets.env`);
    assert.equal(fs.statSync(secrets).mode & 0o777, 0o600);
    assert.equal(s.state().owners[secrets], "root:root");
    for (const [key, value] of Object.entries(envFile(secrets))) assert.equal(value, "", `${id}: ${key} is empty`);
    // Its own data folder, under the volume's stations/.
    assert.ok(fs.statSync(path.join(s.root, "var/lib/diluxone/stations", id)).isDirectory());
  }
  // No systemctl call with --no-systemctl.
  assert.ok(!s.calls().some((c) => c.startsWith("systemctl ")), s.calls().filter((c) => c.startsWith("systemctl")).join("\n"));
});

test("C1: a station's env file is never rewritten, so it keeps its slots; a bad station id is refused", (t) => {
  const s = box(t);
  provision(s, ["--station", "a"]);
  const file = path.join(s.root, STATIONS, "a.env");
  const before = fs.readFileSync(file, "utf8");
  provision(s, ["--station", "b"]);
  const again = provision(s, ["--station", "a"]);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.match(again, /\nchanged: 0\n$/);
  for (const bad of ["../x", "A", "-a", "a/b", "x".repeat(33)]) {
    const r = s.run("provision.sh", ["--station", bad, "--no-systemctl"]);
    assert.notEqual(r.status, 0, bad);
    assert.match(r.stderr, /not a station id/, bad);
  }
});
