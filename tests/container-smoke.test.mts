// The container's smoke test (#505, C2 and C4). Always: the Dockerfile, compose.yaml and the fixture data volume
// exist. Only with FM_CONTAINER_SMOKE=1 are the Docker tests registered at all (the CI `container` job, after `docker build -t diluxone-fm:test .`): the image
// starts on a volume seeded from tests/fixtures/container-data and two library files named by their sha256, next to a PostgreSQL for its records (#594) that
// listens on the loopback of the network namespace both join, held by a container that only sleeps (as compose.yaml
// runs them), in production with
// Tailscale as the admin identity, no YouTube key (the stream encodes to a null sink) and no API key (the autopilot
// plays), and within 60 s the controller's health is fresh with the scene connected and its music playing, the on-air
// frame is fresh and the image's HEALTHCHECK passes; stopped and started again on the same volume and database, its
// settings, records and library are the same as before; and the database restarted alone is on the radio's loopback
// again, the radio healthy after it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const ROOT = path.join(import.meta.dirname, "..");
const FIXTURE = path.join(ROOT, "tests/fixtures/container-data");
const IMAGE = process.env.FM_CONTAINER_IMAGE || "diluxone-fm:test";
const SMOKE = process.env.FM_CONTAINER_SMOKE === "1";
const LOGIN = "smoke@example.com";
const START_MS = 60_000;
const id = `fm-smoke-${process.pid}`;
const db = `${id}-db`;
const net = `${id}-net`;
// The PostgreSQL compose.yaml runs, pinned to the same digest.
const POSTGRES = "postgres:17-bookworm@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8";
const DB_URL = "postgres://dilofm:smoke-only@127.0.0.1:5432/dilofm";

function docker(args: string[], o: { check?: boolean } = {}) {
  const r = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (o.check !== false) assert.equal(r.status, 0, `docker ${args[0]} ${args[1] ?? ""}: ${r.stderr}`);
  return r;
}

const inContainer = (...cmd: string[]) => docker(["exec", id, ...cmd], { check: false });

// The namespace's holder first, as compose's `net`: it only sleeps, so the database and the radio, each joining it
// (--network container:<net>), find each other on loopback whichever of them restarts.
function runNetwork() {
  docker(["run", "-d", "--name", net, "--init", "--user", "65534:65534", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--entrypoint", "sleep", POSTGRES, "infinity"]);
}

const databaseReady = () => docker(["exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "dilofm", "-d", "dilofm"], { check: false }).status === 0;

// The database, listening only on the holder's loopback.
async function runDatabase() {
  docker(["run", "-d", "--name", db, "--network", `container:${net}`, "-e", "POSTGRES_USER=dilofm", "-e", "POSTGRES_PASSWORD=smoke-only", "-e", "POSTGRES_DB=dilofm", "-v", `${db}:/var/lib/postgresql/data`, POSTGRES, "postgres", "-c", "listen_addresses=127.0.0.1"]);
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (databaseReady()) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.fail("the database was not ready within 60 s");
}

function runContainer() {
  docker(["run", "-d", "--name", id, "--network", `container:${net}`, "--shm-size", "1g", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--security-opt", `seccomp=${path.join(ROOT, "infra/container/seccomp-chromium.json")}`, "-e", "FM_ADMIN_IDENTITY=tailscale", "-e", `FM_TS_ALLOWED_LOGINS=${LOGIN}`, "-e", `FM_DATABASE_URL=${DB_URL}`, "-v", `${id}:/data`, IMAGE]);
}

// What the running container says about itself: health.json, the frame's age, the frame route and the HEALTHCHECK.
function look() {
  const health = inContainer("cat", "/run/diluxone/mar-de-ajo/health.json");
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
  docker(["rm", "-f", id, db, net], { check: false });
  docker(["volume", "rm", "-f", id, db], { check: false });
}

// The library files the volume is seeded with: small files each named by its sha256, as `FM_DATA_DIR/library/`
// holds them (#596), so the restart test compares a library that is there, never two empty listings.
function libraryFixture(): { name: string; bytes: Buffer }[] {
  return [1, 2].map((n) => {
    const bytes = Buffer.from(`container smoke library track ${n}\n`.repeat(64));
    return { name: `${crypto.createHash("sha256").update(bytes).digest("hex")}.mp3`, bytes };
  });
}

// A fresh volume seeded from the fixture and the library files, and a fresh database.
async function seed() {
  cleanup();
  docker(["volume", "create", id]);
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), "fm-smoke-library-"));
  fs.chmodSync(lib, 0o755);
  for (const { name, bytes } of libraryFixture()) fs.writeFileSync(path.join(lib, name), bytes, { mode: 0o644 });
  try {
    docker(["run", "--rm", "-v", `${id}:/data`, "-v", `${FIXTURE}:/seed:ro`, "-v", `${lib}:/library-seed:ro`, "--entrypoint", "sh", IMAGE, "-c", "cp -R /seed/. /data/ && mkdir -p /data/library && cp /library-seed/* /data/library/"]);
  } finally {
    fs.rmSync(lib, { recursive: true, force: true });
  }
  runNetwork();
  await runDatabase();
}

test("the image, its compose file and the fixture data volume exist", () => {
  for (const file of ["Dockerfile", "compose.yaml", "tests/fixtures/container-data/settings.json"]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} exists`);
  }
  const compose = fs.readFileSync(path.join(ROOT, "compose.yaml"), "utf8");
  assert.match(compose, /fm-data:\/data/, "compose mounts the named volume fm-data at /data");
  assert.doesNotMatch(compose, /^\s*ports:/m, "compose publishes no port: everything listens on 127.0.0.1");
  assert.ok(compose.includes(POSTGRES), "compose runs the PostgreSQL the smoke test runs");
  assert.match(compose, /listen_addresses=127\.0\.0\.1/, "the database listens on loopback only");
  // Every service joins the namespace of `net`, which only sleeps: joining the database's or the radio's would leave
  // the others on a dead namespace when that one restarts alone.
  const joins = [...compose.matchAll(/network_mode: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(joins, ["service:net", "service:net", "service:net"], "the database, the radio and the tunnel join net's namespace");
  const holder = compose.match(/\n  net:\n([\s\S]*?)\n\n/)?.[1] ?? "";
  assert.ok(holder.includes(POSTGRES), "net runs the database's pinned image");
  assert.match(holder, /entrypoint: \["sleep", "infinity"\]/, "net only sleeps");
  assert.doesNotMatch(holder, /network_mode|env_file|volumes/, "net owns its namespace and holds no secret or data");
  assert.equal(compose.match(/net:\n\s+condition: service_started\n\s+restart: true/g)?.length, 3, "compose restarts each with net");
  assert.match(compose, /fm-db:\/var\/lib\/postgresql\/data/, "the records persist on their own named volume");
  assert.match(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"), /ENTRYPOINT \[.*"node", "infra\/container\/supervisor\.ts"\]/, "the supervisor is the image's entry point");
});

test("the library the volume is seeded with is two files, each named by its own sha256", () => {
  const files = libraryFixture();
  assert.equal(files.length, 2);
  assert.equal(new Set(files.map((f) => f.name)).size, 2, "two different files");
  for (const { name, bytes } of files) {
    assert.match(name, /^[0-9a-f]{64}\.mp3$/);
    assert.equal(name, `${crypto.createHash("sha256").update(bytes).digest("hex")}.mp3`, "named by its content, as the sync checks it");
  }
});

if (SMOKE) test("the container starts on a seeded volume and is healthy within 60 s: health, music playing, on-air frame", { timeout: 240_000 }, async (t) => {
  t.after(cleanup);
  await seed();
  runContainer();
  const seen = await waitHealthy(t);
  assert.equal(seen.health!.music.state, "playing", "the scene reports music_state playing");
  assert.ok(seen.frameAge! < 30, "the on-air frame is fresh");
  assert.ok(["live", "stale"].includes(String(seen.frameStatus!.state)), "the control center, through the admin guard, sees the frame on air");
  assert.ok(seen.healthcheck, "the image's HEALTHCHECK passes");
  const logs = docker(["logs", id], { check: false });
  assert.doesNotMatch(logs.stdout + logs.stderr, /refuses to start|FM_ADMIN_IDENTITY must/, "the identity was accepted");
});

// The key of every row of every table in the database, read with psql in the database's container: a row's key,
// since some rows are counters the radio updates in place (the day's summary).
function records(): Record<string, string[]> {
  const psql = (sql: string) => {
    const r = docker(["exec", db, "psql", "-U", "dilofm", "-d", "dilofm", "-At", "-F", "\t", "-c", sql], { check: false });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split("\n").filter(Boolean);
  };
  const keys = psql(`SELECT c.table_name, string_agg(format('%I', k.column_name), ',' ORDER BY k.ordinal_position)
    FROM information_schema.table_constraints c JOIN information_schema.key_column_usage k
      ON k.constraint_schema = c.constraint_schema AND k.constraint_name = c.constraint_name AND k.table_name = c.table_name
    WHERE c.constraint_type = 'PRIMARY KEY' AND c.table_schema = 'public' GROUP BY c.table_name`);
  const out: Record<string, string[]> = {};
  for (const line of keys) {
    const [table, columns] = line.split("\t");
    out[table] = psql(`SELECT md5(ROW(${columns})::text) FROM "${table}"`).sort();
  }
  return out;
}

// The station's settings row (data and version), as the database holds it.
function settingsRow(): { data: { rounds: { repliesPerDay: number } }; version: number } {
  const r = docker(["exec", db, "psql", "-U", "dilofm", "-d", "dilofm", "-At", "-c", "SELECT json_build_object('data', data, 'version', version) FROM station_settings WHERE station_id = 'mar-de-ajo'"]);
  return JSON.parse(r.stdout.trim());
}

// The library's files on the volume, each with its sha256, read while the radio is stopped.
function libraryFiles(): string {
  return docker(["run", "--rm", "-v", `${id}:/data:ro`, "--entrypoint", "sh", IMAGE, "-c", "cd /data && { find library -type f 2>/dev/null | sort | xargs -r sha256sum; }"]).stdout;
}

if (SMOKE) test("stopped and started again on the same volume and database, its settings, records and library are the same", { timeout: 400_000 }, async (t) => {
  t.after(cleanup);
  await seed();
  runContainer();
  await waitHealthy(t);
  const first = records();
  assert.ok(Object.values(first).some((rows) => rows.length > 0), "the first run wrote records");
  docker(["stop", "-t", "30", id]);
  const settings = settingsRow();
  assert.equal(settings.data.rounds.repliesPerDay, 120, "the fixture's settings.json was imported into the database");
  const library = libraryFiles();
  for (const { name } of libraryFixture()) {
    assert.match(library, new RegExp(`^${name.slice(0, -4)}  library/${name.replace(".", "\\.")}$`, "m"), `the seeded library file ${name} is on the volume before the restart`);
  }

  docker(["start", id]);
  await waitHealthy(t);
  const again = records();
  for (const [table, rows] of Object.entries(first)) {
    assert.ok(again[table], `table ${table} is still there`);
    const kept = new Set(again[table]);
    assert.deepEqual(rows.filter((row) => !kept.has(row)), [], `every row ${table} had before the restart is still there`);
  }
  docker(["stop", "-t", "30", id]);
  assert.deepEqual(settingsRow(), settings, "the station's settings are the same");
  assert.equal(libraryFiles(), library, "the library's files are the same");
});

// Whether the radio's container reaches the database on its loopback: a TCP connection to 127.0.0.1:5432 from it.
function radioReachesDatabase(): boolean {
  const probe = "const s=require('net').connect(5432,'127.0.0.1');s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)";
  return inContainer("node", "-e", probe).status === 0;
}

if (SMOKE) test("the database restarted alone is on the radio's loopback again, and the radio stays healthy", { timeout: 300_000 }, async (t) => {
  t.after(cleanup);
  await seed();
  runContainer();
  await waitHealthy(t);
  assert.ok(radioReachesDatabase(), "the radio reaches the database before");
  docker(["restart", "-t", "30", db]);
  const until = Date.now() + 60_000;
  while (Date.now() < until && !(databaseReady() && radioReachesDatabase())) await new Promise((r) => setTimeout(r, 1000));
  assert.ok(radioReachesDatabase(), "the radio reaches the restarted database on 127.0.0.1:5432");
  await waitHealthy(t);
});
