// C4 (#594): with FM_DATABASE_AUTH=entra the pool's password is a token from the credential, asked again when it is
// near its expiry; TLS is required off loopback; no log line or error carries the URL, the password or the token.
import test from "node:test";
import assert from "node:assert/strict";
import { ENTRA_SCOPE, REFRESH_MS, databaseTarget, describeTarget, openDatabase, poolConfig, redact, type TokenCredential } from "../controller/store/connect.ts";
import { checkDatabase } from "../controller/data-dir.ts";

const ENTRA = { FM_DATABASE_AUTH: "entra", FM_DATABASE_HOST: "dilux-cl-prod-postgresql.postgres.database.azure.com", FM_DATABASE_NAME: "dilofm", FM_DATABASE_USER: "dilofm-vm" };

function fakeCredential(now: () => number, lifeMs: number) {
  const scopes: unknown[] = [];
  let n = 0;
  const credential: TokenCredential = {
    async getToken(scope) {
      scopes.push(scope);
      n++;
      return { token: `entra-token-${n}-${"x".repeat(20)}`, expiresOnTimestamp: now() + lifeMs };
    },
  };
  return { credential, scopes, calls: () => n };
}

test("entra: the pool's password is the credential's token for the database scope, refreshed near its expiry", async () => {
  let clock = 1_000_000;
  const fake = fakeCredential(() => clock, 60 * 60_000);
  const config = poolConfig(await databaseTarget(ENTRA, { credential: fake.credential, now: () => clock }));
  assert.equal(config.host, ENTRA.FM_DATABASE_HOST);
  assert.equal(config.user, "dilofm-vm");
  assert.equal(config.database, "dilofm");
  assert.equal(typeof config.password, "function");
  const password = config.password as () => Promise<string>;
  assert.equal(await password(), `entra-token-1-${"x".repeat(20)}`);
  assert.deepEqual(fake.scopes, [ENTRA_SCOPE]);
  // Still well within its life: the cached token, no new ask.
  clock += 30 * 60_000;
  assert.equal(await password(), `entra-token-1-${"x".repeat(20)}`);
  assert.equal(fake.calls(), 1);
  // Within REFRESH_MS of its expiry: a new token before the next connection.
  clock += 30 * 60_000 - REFRESH_MS + 1;
  assert.equal(await password(), `entra-token-2-${"x".repeat(20)}`);
  assert.equal(fake.calls(), 2);
});

test("entra: the pool asks the password function on every new connection", async () => {
  const fake = fakeCredential(Date.now, 60 * 60_000);
  let seen: any;
  const db = await openDatabase(ENTRA, {
    credential: fake.credential,
    log: () => {},
    pool: (config) => {
      seen = config;
      return { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} }), end: async () => {} };
    },
  });
  assert.equal(await seen.password(), `entra-token-1-${"x".repeat(20)}`);
  assert.equal(db.target, ENTRA.FM_DATABASE_HOST);
  await db.close();
});

test("entra needs the host, the database and the user; a credential with no token is refused", async () => {
  await assert.rejects(databaseTarget({ FM_DATABASE_AUTH: "entra", FM_DATABASE_HOST: "h" }), /FM_DATABASE_NAME and FM_DATABASE_USER/);
  const target = await databaseTarget(ENTRA, { credential: { getToken: async () => null } });
  await assert.rejects((target.password as () => Promise<string>)(), /no token/);
});

test("TLS with certificate checks is required off loopback, and off only for the machine itself", async () => {
  const remote = poolConfig(await databaseTarget({ FM_DATABASE_URL: "postgres://u:pw@db.example.com:6432/dilofm?sslmode=disable" }));
  assert.deepEqual(remote.ssl, { rejectUnauthorized: true, servername: "db.example.com" }, "sslmode in the URL cannot turn it off");
  assert.equal(remote.port, 6432);
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    assert.equal(poolConfig(await databaseTarget({ FM_DATABASE_URL: `postgres://u@${host}/dilofm_dev` })).ssl, false, host);
  }
  assert.equal(remote.max, 10);
  assert.equal(remote.connectionTimeoutMillis, 10_000);
  assert.equal(remote.statement_timeout, 15_000);
});

test("a missing or bad URL is refused by name, never echoing it", async () => {
  await assert.rejects(databaseTarget({}), /FM_DATABASE_URL is not set/);
  await assert.rejects(databaseTarget({ FM_DATABASE_URL: "mysql://u:secretpw@h/db" }), (err: Error) => /postgres:\/\//.test(err.message) && !err.message.includes("secretpw"));
});

test("describeTarget and redact keep the host only: no user, password, query or token", () => {
  assert.equal(describeTarget("postgres://dilo:hunter2pass@db.example.com:5432/dilofm?sslmode=require"), "db.example.com");
  assert.equal(describeTarget("dilo@db.example.com:5432/x"), "db.example.com");
  const line = redact("could not connect postgres://dilo:hunter2pass@db.example.com/dilofm with entra-token-xyz", ["entra-token-xyz"]);
  assert.ok(!line.includes("hunter2pass") && !line.includes("dilo:") && !line.includes("entra-token-xyz"));
  assert.ok(line.includes("db.example.com"));
});

test("no log line carries the URL or the token, even when connecting fails", async () => {
  const token = `entra-token-1-${"x".repeat(20)}`;
  const lines: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    const fake = fakeCredential(Date.now, 60 * 60_000);
    // A port nothing listens on, on loopback (no TLS), with a token as the password.
    const env = { ...ENTRA, FM_DATABASE_HOST: "127.0.0.1", FM_DATABASE_PORT: "1" };
    const r = await checkDatabase(env, { credential: fake.credential, log: (l) => lines.push(l) });
    assert.equal(r.ok, false);
    if (!r.ok) lines.push(r.reason, r.line);
    const url = "postgres://dilo:hunter2pass@127.0.0.1:1/dilofm";
    const r2 = await checkDatabase({ FM_DATABASE_URL: url }, { log: (l) => lines.push(l) });
    if (!r2.ok) lines.push(r2.reason, r2.line);
  } finally {
    Object.assign(console, original);
  }
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.ok(!line.includes(token), line);
    assert.ok(!line.includes("hunter2pass") && !line.includes("dilo:"), line);
  }
});
