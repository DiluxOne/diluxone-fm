// The container's supervisor (#505, C3): with its process table replaced by stand-ins (FM_SUPERVISOR_TABLE, a test
// hook refused in production), a trigger file written under FM_RUN_DIR restarts exactly that step's processes once,
// the scene and the controller never, and at most 2 times per step every 15 minutes. Its commands and steps are
// the systemd units', so the two cannot drift.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const SUPERVISOR = path.join(ROOT, "infra/container/supervisor.ts");
const FAKE = path.join(ROOT, "tests/helpers/fake-processes.mjs");
const NAMES = ["xvfb", "audio", "scene", "round", "browser", "stream"];

type Run = { dir: string; log: string; child: ChildProcess; output: () => string };

function setup(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-supervisor-"));
  const log = path.join(dir, "starts.log");
  const table = path.join(dir, "table.json");
  fs.writeFileSync(table, JSON.stringify(Object.fromEntries(NAMES.map((name) => [name, { command: process.execPath, args: [FAKE, name, log] }]))));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, log, table };
}

function env(extra: Record<string, string>) {
  const out: Record<string, string> = { PATH: process.env.PATH || "" };
  if (process.env.NODE_V8_COVERAGE) out.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  return { ...out, ...extra };
}

function starts(log: string): string[] {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).name);
}

async function until(what: () => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (what()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("timed out");
}

function launch(t: test.TestContext): Run {
  const { dir, log, table } = setup(t);
  let output = "";
  const child = spawn(process.execPath, [SUPERVISOR], { env: env({ FM_MODE: "development", FM_RUN_DIR: dir, FM_DATA_DIR: dir, FM_SUPERVISOR_TABLE: table }), stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (d) => (output += d));
  child.stderr!.on("data", (d) => (output += d));
  t.after(async () => {
    if (child.exitCode === null) {
      const done = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      await done;
    }
  });
  return { dir, log, child, output: () => output };
}

let clock = Math.floor(Date.now() / 1000) + 10;
// Writes the trigger as the controller does, in the station's run folder (FM_RUN_DIR/<station>/, #599), each time with
// a later mtime (PathModified's change).
function trigger(dir: string, step: string) {
  const file = path.join(dir, "mar-de-ajo", `${step}-restart`);
  fs.writeFileSync(file, `${new Date().toISOString()}\n`);
  clock += 10;
  fs.utimesSync(file, clock, clock);
}

async function restartedBy(run: Run, step: string): Promise<string[]> {
  const before = starts(run.log).length;
  trigger(run.dir, step);
  await until(() => starts(run.log).length > before);
  await new Promise((r) => setTimeout(r, 2500)); // the whole step, and nothing more
  return starts(run.log).slice(before);
}

test("each trigger restarts exactly its step's processes once, never the scene or the controller", { timeout: 90_000 }, async (t) => {
  const run = launch(t);
  await until(() => starts(run.log).length === 6);
  assert.deepEqual([...starts(run.log)].sort(), [...NAMES].sort(), "started once each");
  const order = run.output().split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((e) => e.supervisor === "start").map((e) => e.process);
  assert.deepEqual(order, NAMES, "in the units' order");
  assert.deepEqual((await restartedBy(run, "browser")).sort(), ["browser", "stream"]);
  assert.deepEqual((await restartedBy(run, "audio")).sort(), ["audio", "browser", "stream"]);
  assert.deepEqual((await restartedBy(run, "stack")).sort(), ["audio", "browser", "stream", "xvfb"]);
  assert.deepEqual((await restartedBy(run, "browser")).sort(), ["browser", "stream"], "a second browser restart within 15 minutes runs");
  const before = starts(run.log).length;
  trigger(run.dir, "browser");
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(starts(run.log).length, before, "a third browser restart within 15 minutes restarts nothing");
  const all = starts(run.log);
  assert.equal(all.filter((n) => n === "scene").length, 1, "the scene never restarted");
  assert.equal(all.filter((n) => n === "round").length, 1, "the controller never restarted");
  assert.match(run.output(), /"supervisor":"restart_refused".*"step":"browser"/, "the refused restart is logged with its step");
  assert.match(run.output(), /"supervisor":"restart".*"step":"stack"/, "each restart is logged with its step");
});

test("the test table is refused in production: nothing starts", (t) => {
  const { dir, log, table } = setup(t);
  const r = spawnSync(process.execPath, [SUPERVISOR], { env: env({ FM_MODE: "production", FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "a@example.com", FM_RUN_DIR: dir, FM_DATA_DIR: dir, FM_SUPERVISOR_TABLE: table }), encoding: "utf8", timeout: 15_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FM_SUPERVISOR_TABLE/);
  assert.deepEqual(starts(log), []);
});

// The unit's ExecStart, split as systemd splits it (double quotes keep a word whole).
function execStart(unit: string): string[] {
  const line = fs.readFileSync(path.join(ROOT, "infra/systemd", unit), "utf8").split("\n").find((l) => l.startsWith("ExecStart="))!;
  return [...line.slice("ExecStart=".length).matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

test("the table's commands and steps are the systemd units'", async () => {
  assert.ok(fs.existsSync(path.join(ROOT, "infra/container/processes.ts")), "the container's process table exists");
  const { processTable, STEP_PROCESSES, START_ORDER, APP_DIR } = await import("../infra/container/processes.ts");
  const table = processTable({ DISPLAY: ":99", FM_RUN_DIR: "/run/diluxone" });
  // The station's units (#599) as mar-de-ajo's: its display, sink, scene URL, and the app where the image keeps it.
  const unit = (name: string) =>
    execStart(name).map((a) =>
      a
        .replace("/opt/diluxone/fm/", `${APP_DIR}/`)
        .replace("${DISPLAY}", ":99")
        .replace("${FM_PULSE_SINK}", "fm")
        .replace("${FM_SCENE_URL}", "http://127.0.0.1:8080")
        .replace("--user-data-dir=/run/diluxone-browser-%i", "--user-data-dir=/run/diluxone/browser"),
    );
  assert.deepEqual(START_ORDER, NAMES);
  assert.deepEqual([table.xvfb.command, ...table.xvfb.args], unit("fm-xvfb@.service"), "Xvfb through screen-size.sh, as the unit");
  const audio = unit("fm-audio@.service");
  assert.deepEqual(audio.slice(0, 2), ["/usr/bin/env", "PULSE_RUNTIME_PATH=${FM_PULSE_DIR}"]);
  assert.equal(table.audio.command, audio[2]);
  assert.deepEqual(table.audio.args, audio.slice(3).map((a) => (a === "--log-target=journal" ? "--log-target=stderr" : a)), "PulseAudio's line, logging to stderr");
  assert.equal(table.audio.env.PULSE_RUNTIME_PATH, "/run/diluxone/pulse");
  assert.deepEqual([table.browser.command, ...table.browser.args], unit("fm-browser@.service"), "Chromium through screen-size.sh, as the unit");
  assert.deepEqual([table.scene.args, table.round.args], [execStart("fm-scene@.service").slice(1), execStart("fm-round@.service").slice(1)]);
  assert.ok(table.stream.command.endsWith("infra/stream.sh"));
  assert.equal(execStart("fm-stream@.service")[0], "/opt/diluxone/fm/infra/stream.sh");
  for (const step of ["browser", "audio", "stack"] as const) {
    const units = execStart(`fm-${step}-restart@.service`).slice(2).map((u) => u.replace(/^fm-|@%i\.service$/g, ""));
    assert.deepEqual([...STEP_PROCESSES[step]], units, `${step} restarts what fm-${step}-restart@.service restarts`);
  }
  assert.equal(table.round.env.FM_ONAIR_FRAME, "/run/diluxone/onair/frame.jpg");
  assert.equal(table.round.env.FM_SPAWN_SCENE, "0");
  // What reads the station's stream.json (screen-size.sh, stream.sh) finds it: the run folder and the station.
  for (const name of ["xvfb", "browser", "stream"] as const) {
    assert.equal(table[name].env.FM_RUN_DIR, "/run/diluxone", `${name} gets FM_RUN_DIR`);
    assert.equal(table[name].env.FM_STATION_ID, "mar-de-ajo", `${name} gets the station`);
  }
  assert.equal(table.stream.env.FM_PULSE_SINK, "fm", "the stream records the station's sink");
  assert.equal(processTable({ FM_STATION_ID: "playa-norte" }).stream.env.FM_STATION_ID, "playa-norte");
  assert.throws(() => processTable({ FM_STATION_ID: "../x" }), /FM_STATION_ID/);
  for (const name of ["xvfb", "audio", "scene", "browser"] as const) {
    assert.ok(!Object.keys(processTable({ ANTHROPIC_API_KEY: "x", YT_STREAM_KEY: "y", YT_TEST_STREAM_KEY: "w", YT_CLIENT_SECRET: "z", FM_DATABASE_URL: "postgres://u:p@127.0.0.1/d" })[name].env).some((k) => /KEY|SECRET|TOKEN|DATABASE/.test(k)), `${name} gets no secret`);
  }
  const stream = processTable({ YT_STREAM_KEY: "y", YT_TEST_STREAM_KEY: "w", FM_DATABASE_URL: "postgres://u:p@127.0.0.1/d" }).stream.env;
  assert.deepEqual([stream.YT_STREAM_KEY, stream.YT_TEST_STREAM_KEY, stream.FM_DATABASE_URL], ["y", "w", undefined], "the stream gets the stream keys, and not the database");
  // The controller gets the host's whole environment, the stream keys included: it binds a recreated broadcast to
  // YT_STREAM_KEY's stream and checks a key is loaded before a Transmisión change (infra/README.md "Container").
  const round = processTable({ ANTHROPIC_API_KEY: "x", YT_STREAM_KEY: "y", YT_TEST_STREAM_KEY: "w", FM_DATABASE_URL: "postgres://u:p@127.0.0.1/d", FM_MODE: "production" }).round.env;
  assert.deepEqual([round.ANTHROPIC_API_KEY, round.YT_STREAM_KEY, round.YT_TEST_STREAM_KEY, round.FM_DATABASE_URL, round.FM_MODE], ["x", "y", "w", "postgres://u:p@127.0.0.1/d", "production"], "the controller gets the host's whole environment");
  assert.equal(round.FM_SPAWN_SCENE, "0", "the controller never spawns its own scene");
});

// C5: in production the supervisor checks the admin identity before it starts anything. PATH points at an empty
// folder, so a supervisor that went on could start none of the real programs; the test reads its log for any start.
function refused(t: test.TestContext, identity: Record<string, string>) {
  const { dir } = setup(t);
  const empty = path.join(dir, "bin");
  fs.mkdirSync(empty);
  const r = spawnSync(process.execPath, [SUPERVISOR], { env: { ...env({ FM_MODE: "production", FM_RUN_DIR: dir, FM_DATA_DIR: dir, ...identity }), PATH: empty }, encoding: "utf8", timeout: 10_000 });
  assert.equal(r.status, 1, "it exits 1");
  assert.doesNotMatch(r.stdout, /"supervisor":"start"/, "it starts no process");
  return r.stderr;
}

test("production with no admin identity refuses to start, with the reason in the log", (t) => {
  const reason = refused(t, {});
  assert.match(reason, /FM_CF_ACCESS_TEAM_DOMAIN/);
  assert.match(reason, /refuses to start/);
  assert.match(refused(t, { FM_CF_ACCESS_TEAM_DOMAIN: "team.example.com" }), /FM_CF_ACCESS_AUD/, "Cloudflare needs both variables");
});

test("production with Tailscale and no login allowed, or both sources at once, refuses to start", (t) => {
  assert.match(refused(t, { FM_ADMIN_IDENTITY: "tailscale" }), /FM_TS_ALLOWED_LOGINS/);
  assert.match(refused(t, { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "a@example.com", FM_CF_ACCESS_TEAM_DOMAIN: "team.example.com", FM_CF_ACCESS_AUD: "aud" }), /one identity source/);
  assert.match(refused(t, { FM_CF_ACCESS_TEAM_DOMAIN: "team.example.com", FM_CF_ACCESS_AUD: "aud", FM_TS_ALLOWED_LOGINS: "a@example.com" }), /one identity source/);
  const reason = refused(t, { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "secret-login@example.com", FM_CF_ACCESS_AUD: "secret-aud-value" });
  assert.doesNotMatch(reason, /secret-login|secret-aud-value/, "the reason names variables, never their values");
});

// #594 on main: the records live in PostgreSQL, and a controller with no database exits at once. The container says so
// once and starts nothing, instead of restarting the controller every 5 s; the reason names variables, never a URL.
test("production with an admin identity and no database refuses to start, with the reason in the log", (t) => {
  const identity = { FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "a@example.com" };
  const reason = refused(t, identity);
  assert.match(reason, /FM_DATABASE_URL/);
  assert.match(reason, /refuses to start/);
  assert.match(refused(t, { ...identity, FM_DATABASE_URL: "mysql://u:secret-pass@127.0.0.1/x" }), /FM_DATABASE_URL: not a postgres/, "a URL the controller would refuse stops it too");
  assert.doesNotMatch(refused(t, { ...identity, FM_DATABASE_URL: "mysql://u:secret-pass@127.0.0.1/x" }), /secret-pass/, "never the URL's password");
});

// #598: a station whose admin runs on its own serves no control center, so nobody's identity is checked there.
test("production with the admin elsewhere needs no identity source, but a good address with its audience", (t) => {
  const elsewhere = { FM_ADMIN_URL: "wss://admin.example.com", FM_ADMIN_AUDIENCE: "api://dilo-admin" };
  assert.match(refused(t, elsewhere), /FM_DATABASE_URL/, "it goes on to the next check");
  assert.match(refused(t, { ...elsewhere, FM_ADMIN_URL: "ws://admin.example.com" }), /FM_ADMIN_URL must be a bare wss:\/\/ origin.*refuses to start/);
  assert.match(refused(t, { FM_ADMIN_URL: elsewhere.FM_ADMIN_URL }), /FM_ADMIN_AUDIENCE/);
});

test("requireAdminIdentity accepts one complete source", async () => {
  const guard = (await import("../controller/admin-guard.ts")) as Record<string, unknown>;
  const requireAdminIdentity = guard.requireAdminIdentity as (env: Record<string, string>) => unknown;
  assert.equal(typeof requireAdminIdentity, "function");
  assert.deepEqual(requireAdminIdentity({ FM_CF_ACCESS_TEAM_DOMAIN: "team.example.com", FM_CF_ACCESS_AUD: "aud" }), { kind: "cloudflare" });
  assert.deepEqual(requireAdminIdentity({ FM_ADMIN_IDENTITY: "tailscale", FM_TS_ALLOWED_LOGINS: "A@example.com, b@example.com" }), { kind: "tailscale", allowedLogins: ["a@example.com", "b@example.com"] });
  assert.throws(() => requireAdminIdentity({ FM_ADMIN_IDENTITY: "okta" }), /cloudflare or tailscale/);
});

test("a command that cannot start is tried again 5 s later, and the rest still start", { timeout: 30_000 }, async (t) => {
  const { dir, log, table } = setup(t);
  const fakes = JSON.parse(fs.readFileSync(table, "utf8"));
  fakes.stream = { command: path.join(dir, "missing-command"), args: [] };
  fs.writeFileSync(table, JSON.stringify(fakes));
  let output = "";
  const child = spawn(process.execPath, [SUPERVISOR], { env: env({ FM_MODE: "development", FM_RUN_DIR: dir, FM_DATA_DIR: dir, FM_SUPERVISOR_TABLE: table }), stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (d) => (output += d));
  t.after(async () => {
    const done = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    await done;
  });
  await until(() => (output.match(/"supervisor":"spawn_failed".*"process":"stream"/g) || []).length >= 2, 12_000);
  assert.deepEqual([...starts(log)].sort(), NAMES.filter((n) => n !== "stream").sort(), "the other five started once each");
});
