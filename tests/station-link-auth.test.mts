// Who may connect as a station (#598): the admin checks the managed identity's token before it accepts the link (its
// signature, issuer, audience and validity, then the pair of object id and station in FM_STATION_IDENTITIES). A refusal
// opens no socket and records a `high` event with the reason only, one a minute at most per address and reason.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { adminAudiences, stationIdentities } from "../controller/station-auth.ts";
import { AUDIENCE, CLIENT, sign, startTestAdmin, STATION_OID, stationToken, TENANT, userToken, V1_ISSUER, V2_ISSUER, type TestAdminOptions } from "./helpers/admin-app.mts";
import { connectStation } from "./helpers/fake-station.mts";
import { openTestStorage } from "./helpers/pg.mts";

const OTHER_OID = "6b6b6b6b-1111-2222-3333-444444444444";

async function anAdmin(t: { after(fn: () => unknown): void }, o: Partial<TestAdminOptions> = {}) {
  const storage = await openTestStorage();
  const admin = await startTestAdmin({ storage, ...o });
  t.after(() => admin.close());
  const events = async () => (await storage.security.page({ type: "station_link_refused", pageSize: 100 })).items;
  const connected = async () => (await admin.request("GET", "/api/config")).json.station.connected;
  const refused = async (what: Parameters<typeof connectStation>[1]) =>
    connectStation(admin.linkUrl, what).then(
      () => assert.fail("the link was accepted"),
      (err: { status?: number }) => err.status,
    );
  return { admin, storage, events, connected, refused };
}
const recorded = async (events: () => Promise<any[]>, n: number) => {
  for (let i = 0; i < 100; i++) {
    const got = await events();
    if (got.length >= n) return got;
    await new Promise((r) => setTimeout(r, 20));
  }
  return events();
};

test("C3: a token for another audience is refused, with a high event", async (t) => {
  const { events, connected, refused } = await anAdmin(t);
  const token = stationToken({ aud: "api://99999999-bbbb-cccc-dddd-eeeeeeeeeeee" });
  assert.equal(await refused({ token }), 401);
  const [event, ...rest] = await recorded(events, 1);
  assert.ok(event, "a station_link_refused event is recorded");
  assert.equal(rest.length, 0);
  assert.equal(event.severity, "high");
  assert.deepEqual(event.details, { reason: "aud: not this admin" });
  assert.equal(event.actor, null);
  assert.equal(await connected(), false);
});

test("C3: an identity that is not in the allow list is refused, with a high event", async (t) => {
  const { events, connected, refused } = await anAdmin(t);
  assert.equal(await refused({ token: stationToken({ oid: OTHER_OID }) }), 403);
  const [event] = await recorded(events, 1);
  assert.equal(event?.severity, "high");
  assert.deepEqual(event.details, { reason: "identity: not allowed for this station" });
  assert.ok(!JSON.stringify(event).includes(OTHER_OID), "nothing of the token is kept");
  assert.equal(await connected(), false);
});

test("C3: every other bad token, and an allowed one for another station, opens nothing", async (t) => {
  const { events, connected, refused } = await anAdmin(t, { identities: stationIdentities(`${STATION_OID}=mar-de-ajo,${STATION_OID}=otra`) });
  const foreign = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const now = Math.floor(Date.now() / 1000);
  const [, body, signature] = stationToken().split(".");
  const none = `${Buffer.from(JSON.stringify({ alg: "none\n<b>", kid: "k1" })).toString("base64url")}.${body}.${signature}`;
  for (const [what, status, reason] of [
    [{}, 401, "missing token"],
    [{ token: "x" }, 401, "malformed token"],
    [{ token: none }, 401, "alg: not RS256"],
    [{ token: sign({ aud: AUDIENCE, iss: V1_ISSUER, oid: STATION_OID }, Date.now(), foreign) }, 401, "signature: invalid"],
    [{ token: stationToken({ iss: `https://sts.windows.net/${CLIENT}/` }) }, 401, "iss: not this tenant"],
    [{ token: stationToken({ exp: now - 120 }) }, 401, "exp: expired"],
    [{ token: stationToken({ oid: undefined }) }, 403, "identity: not allowed for this station"],
    // Allowed by the list, but this admin serves another station.
    [{ token: stationToken(), station: "otra" }, 403, "station: not the one this admin serves"],
  ] as const) {
    assert.equal(await refused(what), status, reason);
    const got = await recorded(async () => (await events()).filter((e) => (e.details as { reason: string }).reason === reason), 1);
    assert.equal(got.length, 1, reason);
  }
  // A signed-in user's own token is no station's.
  assert.equal(await refused({ token: userToken() }), 403);
  assert.equal(await refused({ token: stationToken(), station: "../mar-de-ajo" }), 403);
  assert.equal(await connected(), false);
});

test("C3: the same refusal again within a minute from one address is one event", async (t) => {
  let now = Date.now();
  const { events, refused } = await anAdmin(t, { now: () => now });
  const token = () => stationToken({ oid: OTHER_OID }, now);
  for (let i = 0; i < 5; i++) await refused({ token: token() });
  assert.equal((await recorded(events, 1)).length, 1);
  await refused({ token: "x" }); // another reason is told apart
  assert.equal((await recorded(events, 2)).length, 2);
  now += 61_000;
  await refused({ token: token() });
  assert.equal((await recorded(events, 3)).length, 3);
});

test("C3: with no identity allowed nobody connects, not even with a good token", async (t) => {
  const { refused } = await anAdmin(t, { identities: stationIdentities("") });
  assert.equal(await refused({ token: stationToken() }), 403);
});

test("the allowed identity connects with either version of the tenant's tokens", async (t) => {
  const { admin, events, connected } = await anAdmin(t);
  for (const claims of [{ aud: AUDIENCE, iss: V1_ISSUER }, { aud: CLIENT, iss: V2_ISSUER }]) {
    const station = await connectStation(admin.linkUrl, { token: stationToken(claims) });
    for (let i = 0; i < 100 && !(await connected()); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(await connected(), true);
    await station.close();
  }
  assert.deepEqual(await events(), []);
});

test("another path of the server is no way in, whatever the token", async (t) => {
  const { admin, events } = await anAdmin(t);
  const { WebSocket } = await import("ws");
  for (const path of ["/", "/api/events", "/api/station/link/x"]) {
    const ws = new WebSocket(`${admin.linkUrl}${path}`, { headers: { authorization: `Bearer ${stationToken()}`, "x-fm-station": "mar-de-ajo" } });
    const status = await new Promise((r) => {
      ws.on("unexpected-response", (_q, res) => (res.resume(), r(res.statusCode)));
      ws.on("open", () => r("open"));
      ws.on("error", () => {});
    });
    assert.equal(status, 404, path);
  }
  assert.deepEqual(await events(), []);
});

test("FM_STATION_IDENTITIES: pairs of an object id and a station; anything else stops the start, naming no value", () => {
  assert.deepEqual([...stationIdentities(undefined)], []);
  assert.deepEqual([...stationIdentities(` ${STATION_OID.toUpperCase()} = mar-de-ajo , ${STATION_OID}=otra,`)], [`${STATION_OID}=mar-de-ajo`, `${STATION_OID}=otra`]);
  for (const bad of ["mar-de-ajo", `${STATION_OID}`, `${STATION_OID}=`, `${STATION_OID}=Mar/De`, `not-a-guid=mar-de-ajo`, `${STATION_OID}=mar-de-ajo=x`]) {
    assert.throws(() => stationIdentities(bad), (err: Error) => /FM_STATION_IDENTITIES/.test(err.message) && !err.message.includes(STATION_OID), bad);
  }
  assert.deepEqual(adminAudiences(`api://${CLIENT.toUpperCase()}`), [CLIENT, `api://${CLIENT}`]);
  assert.deepEqual(adminAudiences("api://dilo-admin"), ["api://dilo-admin"]);
  assert.ok(TENANT);
});
