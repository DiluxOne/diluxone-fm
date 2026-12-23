// C4 (#594): with FM_DATABASE_AUTH=entra the pool's password is a Microsoft Entra token from the machine's managed
// identity (a fake credential here), cached and asked again when it nears its expiry; TLS is required off loopback,
// and no log line, error or description carries the URL's password or the token.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { ENTRA_SCOPE, describeTarget, poolConfig } from "../controller/store/connect.ts";
import { checkDatabase } from "../controller/data-dir.ts";

const MIN = 60_000;

function fakeCredential(now: { t: number }, lifetimeMs = 60 * MIN) {
  const asked: string[][] = [];
  let n = 0;
  return {
    asked,
    getToken: async (scopes: string | string[]) => {
      asked.push([scopes].flat());
      n++;
      return { token: `secret-token-${n}`, expiresOnTimestamp: now.t + lifetimeMs };
    },
  };
}

const ENTRA = { FM_DATABASE_AUTH: "entra", FM_DATABASE_HOST: "dilux-cl-prod-postgresql.postgres.database.azure.com", FM_DATABASE_NAME: "dilofm", FM_DATABASE_USER: "dilofm-vm" };

test("entra: the password is a token for the Azure PostgreSQL scope, cached until it is within 5 minutes of its expiry", async () => {
  const now = { t: Date.parse("2026-12-22T12:00:00Z") };
  const credential = fakeCredential(now);
  const config = poolConfig(ENTRA, { credential, now: () => now.t });
  assert.equal(config.host, ENTRA.FM_DATABASE_HOST);
  assert.equal(config.database, "dilofm");
  assert.equal(config.user, "dilofm-vm");
  assert.deepEqual(config.ssl, { rejectUnauthorized: true }, "TLS with the certificate checked off loopback");
  assert.equal(typeof config.password, "function");
  const password = config.password as () => Promise<string>;
  assert.equal(await password(), "secret-token-1");
  assert.deepEqual(credential.asked, [[ENTRA_SCOPE]]);
  assert.equal(ENTRA_SCOPE, "https://ossrdbms-aad.database.windows.net/.default");
  now.t += 50 * MIN; // 10 minutes left: the cached token is still good
  assert.equal(await password(), "secret-token-1");
  assert.equal(credential.asked.length, 1);
  now.t += 6 * MIN; // 4 minutes left: refreshed before the next connection
  assert.equal(await password(), "secret-token-2");
  assert.equal(credential.asked.length, 2);
});

test("entra: a missing host, database or user is refused before any connection, naming the variable", () => {
  for (const name of ["FM_DATABASE_HOST", "FM_DATABASE_NAME", "FM_DATABASE_USER"]) {
    assert.throws(() => poolConfig({ ...ENTRA, [name]: "" }, { credential: fakeCredential({ t: 0 }) }), new RegExp(name));
  }
  assert.throws(() => poolConfig({ ...ENTRA, FM_DATABASE_AUTH: "kerberos" }), /FM_DATABASE_AUTH/);
});

test("a URL: its parts, TLS required off loopback and off only on loopback", () => {
  const remote = poolConfig({ FM_DATABASE_URL: "postgres://app:p%40ss@db.example.net:6432/dilofm" });
  assert.equal(remote.host, "db.example.net");
  assert.equal(remote.port, 6432);
  assert.equal(remote.password, "p@ss");
  assert.deepEqual(remote.ssl, { rejectUnauthorized: true });
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) assert.equal(poolConfig({ FM_DATABASE_URL: `postgres://app:x@${host}/dilofm_dev` }).ssl, false);
  assert.equal(poolConfig({ FM_DATABASE_URL: "postgres://app:x@127.0.0.1/d" }).max, 10, "a bounded pool");
  assert.equal(poolConfig({ FM_DATABASE_URL: "postgres://app:x@127.0.0.1/d" }).statement_timeout, 15_000);
});

test("no log line, error or description carries the URL's password or the token", async () => {
  const lines: string[] = [];
  const capture = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  const log = mock.method(console, "log", capture);
  const error = mock.method(console, "error", capture);
  const warn = mock.method(console, "warn", capture);
  try {
    const url = { FM_DATABASE_URL: "postgres://app:hunter2-password@127.0.0.1:1/dilofm?sslmode=require" };
    assert.equal(describeTarget(url), "127.0.0.1:1/dilofm");
    const refused = await checkDatabase(url);
    assert.equal(refused.ok, false);
    const now = { t: 0 };
    const password = poolConfig(ENTRA, { credential: fakeCredential(now), now: () => now.t }).password as () => Promise<string>;
    await password();
    const entra = await checkDatabase({ ...ENTRA, FM_DATABASE_HOST: "127.0.0.1:1" }, { credential: fakeCredential(now) } as any);
    const text = [...lines, JSON.stringify(refused), JSON.stringify(entra), describeTarget(ENTRA)].join("\n");
    assert.doesNotMatch(text, /hunter2|secret-token|app:/);
    assert.match(describeTarget(ENTRA), /^dilux-cl-prod-postgresql\.postgres\.database\.azure\.com:5432\/dilofm$/);
  } finally {
    log.mock.restore();
    error.mock.restore();
    warn.mock.restore();
  }
});

test("C4: a database is configured by FM_DATABASE_URL or by FM_DATABASE_AUTH=entra, nothing else", async () => {
  const { databaseConfigured } = await import("../controller/store/connect.ts");
  assert.equal(databaseConfigured({}), false);
  assert.equal(databaseConfigured({ FM_DATABASE_AUTH: "password" }), false);
  assert.equal(databaseConfigured({ FM_DATABASE_URL: "postgres://fm@127.0.0.1/fm" }), true);
  assert.equal(databaseConfigured({ FM_DATABASE_AUTH: "entra", FM_DATABASE_HOST: "db.example", FM_DATABASE_NAME: "fm", FM_DATABASE_USER: "fm" }), true);
});
