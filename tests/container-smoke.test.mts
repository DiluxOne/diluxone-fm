// The container's smoke test (#505, C2 and C4). Always: the Dockerfile, compose.yaml and the fixture data volume
// exist. With FM_CONTAINER_SMOKE=1 (the CI `container` job, after `docker build -t diluxone-fm:test .`): the image
// starts on a volume seeded from tests/fixtures/container-data, in production with Tailscale as the admin identity,
// no YouTube key (the stream encodes to a null sink) and no API key (the autopilot plays), and within 60 s the
// controller's health is fresh with the scene connected and its music playing, the on-air frame is fresh and the
// image's HEALTHCHECK passes; stopped and started again on the same volume, its settings, records and library are
// the same as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const FIXTURE = path.join(ROOT, "tests/fixtures/container-data");
const IMAGE = process.env.FM_CONTAINER_IMAGE || "diluxone-fm:test";
const SMOKE = process.env.FM_CONTAINER_SMOKE === "1";
const LOGIN = "smoke@example.com";
const START_MS = 60_000;
const id = `fm-smoke-${process.pid}`;

function docker(args: string[], o: { check?: boolean } = {}) {
  const r = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (o.check !== false) assert.equal(r.status, 0, `docker ${args[0]} ${args[1] ?? ""}: ${r.stderr}`);
  return r;
}

const inContainer = (...cmd: string[]) => docker(["exec", id, ...cmd], { check: false });

function runContainer() {
  docker(["run", "-d", "--name", id, "--shm-size", "1g", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--security-opt", `seccomp=${path.join(ROOT, "infra/container/seccomp-chromium.json")}`, "-e", "FM_ADMIN_IDENTITY=tailscale", "-e", `FM_TS_ALLOWED_LOGINS=${LOGIN}`, "-v", `${id}:/data`, IMAGE]);
}

// What the running container says about itself: health.json, the frame's age, the frame route and the HEALTHCHECK.
function look() {
  const health = inContainer("cat", "/run/diluxone/health.json");
  const ages = inContainer("sh", "-c", 'now=$(date +%s); echo $(( now - $(stat -c %Y /run/diluxone/onair/frame.jpg) ))');
  const route = inContainer("curl", "-s", "-H", `Tailscale-User-Login: ${LOGIN}`, "http://127.0.0.1:8083/api/monitor/frame-status");
  const check = inContainer("node", "infra/container/healthcheck.ts");
  let parsed: { at: number; sceneConnected: boolean; music: { state: string } } | null = null;
  let status: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(health.stdout);
  } catch {}
  try {
    status = JSON.parse(route.stdout);
  } catch {}
  return { health: parsed, frameAge: ages.status === 0 ? Number(ages.stdout.trim()) : null, frameStatus: status, healthcheck: check.status === 0 };
}

async function waitHealthy(t: test.TestContext) {
  const until = Date.now() + START_MS;
  let last = look();
  while (Date.now() < until) {
    last = look();
    const now = Number(inContainer("date", "+%s%3N").stdout.trim());
    const fresh = last.health && now - last.health.at < 30_000;
    if (fresh && last.health!.sceneConnected && last.health!.music.state === "playing" && last.frameAge !== null && last.frameAge < 30 && ["live", "stale"].includes(String(last.frameStatus?.state)) && last.healthcheck) return last;
    await new Promise((r) => setTimeout(r, 2000));
  }
  t.diagnostic(docker(["logs", "--tail", "80", id], { check: false }).stdout);
  assert.fail(`the container was not healthy within 60 s: ${JSON.stringify(last)}`);
}

function cleanup() {
  docker(["rm", "-f", id], { check: false });
  docker(["volume", "rm", "-f", id], { check: false });
}

test("the image, its compose file and the fixture data volume exist", () => {
  for (const file of ["Dockerfile", "compose.yaml", "tests/fixtures/container-data/settings.json", "tests/fixtures/container-data/library/library.json"]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} exists`);
  }
  const compose = fs.readFileSync(path.join(ROOT, "compose.yaml"), "utf8");
  assert.match(compose, /fm-data:\/data/, "compose mounts the named volume fm-data at /data");
  assert.doesNotMatch(compose, /^\s*ports:/m, "compose publishes no port: everything listens on 127.0.0.1");
  assert.match(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"), /ENTRYPOINT \[.*"node", "infra\/container\/supervisor\.ts"\]/, "the supervisor is the image's entry point");
});

test("the container starts on a seeded volume and is healthy within 60 s: health, music playing, on-air frame", { skip: !SMOKE && "FM_CONTAINER_SMOKE=1 runs it against the built image", timeout: 240_000 }, async (t) => {
  cleanup();
  t.after(cleanup);
  docker(["volume", "create", id]);
  docker(["run", "--rm", "-v", `${id}:/data`, "-v", `${FIXTURE}:/seed:ro`, "--entrypoint", "sh", IMAGE, "-c", "cp -R /seed/. /data/"]);
  runContainer();
  const seen = await waitHealthy(t);
  assert.equal(seen.health!.music.state, "playing", "the scene reports music_state playing");
  assert.ok(seen.frameAge! < 30, "the on-air frame is fresh");
  assert.ok(["live", "stale"].includes(String(seen.frameStatus!.state)), "the control center, through the admin guard, sees the frame on air");
  assert.ok(seen.healthcheck, "the image's HEALTHCHECK passes");
  const logs = docker(["logs", id], { check: false });
  assert.doesNotMatch(logs.stdout + logs.stderr, /refuses to start|FM_ADMIN_IDENTITY must/, "the identity was accepted");
});

// Every table's rows in diluxone.db, read inside the container with the image's own better-sqlite3: for each table its
// highest rowid and a digest of the rowids up to `upTo` (all of them when not given): a row's key, since some rows
// are counters the radio updates in place (the day's summary).
function records(upTo?: Record<string, number>): Record<string, { max: number; digest: string }> {
  const script = `
    const Database = require("better-sqlite3");
    const { createHash } = require("node:crypto");
    const upTo = JSON.parse(process.argv[1]);
    const db = new Database("/data/diluxone.db", { readonly: true, fileMustExist: true });
    const out = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
      try {
        const max = db.prepare(\`SELECT COALESCE(MAX(rowid), 0) AS m FROM "\${name}"\`).get().m;
        const rows = db.prepare(\`SELECT rowid AS id FROM "\${name}" WHERE rowid <= ? ORDER BY rowid\`).all(upTo[name] ?? max);
        out[name] = { max, digest: createHash("sha256").update(JSON.stringify(rows)).digest("hex") };
      } catch {}
    }
    console.log(JSON.stringify(out));`;
  const r = inContainer("node", "-e", script, JSON.stringify(upTo ?? {}));
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// A file on the volume, read while the container is stopped.
function volumeFile(file: string): string {
  return docker(["run", "--rm", "-v", `${id}:/data:ro`, "--entrypoint", "cat", IMAGE, `/data/${file}`]).stdout;
}

test("stopped and started again on the same volume, its settings, records and library are the same", { skip: !SMOKE && "FM_CONTAINER_SMOKE=1 runs it against the built image", timeout: 400_000 }, async (t) => {
  cleanup();
  t.after(cleanup);
  docker(["volume", "create", id]);
  docker(["run", "--rm", "-v", `${id}:/data`, "-v", `${FIXTURE}:/seed:ro`, "--entrypoint", "sh", IMAGE, "-c", "cp -R /seed/. /data/"]);
  runContainer();
  await waitHealthy(t);
  const first = records();
  assert.ok(Object.values(first).some((table) => table.max > 0), "the first run wrote records");
  docker(["stop", "-t", "30", id]);
  const settings = volumeFile("settings.json");
  const library = volumeFile("library/library.json");
  assert.equal(JSON.parse(settings).rounds.repliesPerDay, 120, "the fixture's settings were kept on the volume");

  docker(["start", id]);
  await waitHealthy(t);
  const again = records(Object.fromEntries(Object.entries(first).map(([name, table]) => [name, table.max])));
  for (const [name, table] of Object.entries(first)) {
    assert.ok(again[name], `table ${name} is still there`);
    assert.equal(again[name].digest, table.digest, `every row ${name} had before the restart is still there`);
  }
  docker(["stop", "-t", "30", id]);
  assert.equal(volumeFile("settings.json"), settings, "settings.json is byte-equal");
  assert.equal(volumeFile("library/library.json"), library, "library/library.json is byte-equal");
});
