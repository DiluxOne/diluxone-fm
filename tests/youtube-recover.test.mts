import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { YouTubeChat, resolveYouTubeOptions } from "../controller/youtube.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

// Issue #412: on 2026-12-10 YouTube ended the radio's broadcast while fm-stream kept pushing to the same key, and
// nothing created a new one. The client now recreates it from the last one (title, description, category, privacy
// and settings), binds it to the live key's stream and gets it live, at most once an hour.

type Fake = Awaited<ReturnType<typeof startFakeYouTube>>;
type SecurityInput = { type: string; severity?: string; details?: Record<string, unknown> };

// The controls the recovery needs from the fake: their absence fails an assertion, never a crash.
const CONTROLS = ["clearBroadcasts", "setStreamPushing", "reconnectStream", "recovery"];

const LIMIT = { timeout: 30_000 };

async function setup(t: { after: (fn: () => Promise<void> | void) => void }, fakeOptions: Record<string, unknown> = {}) {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20, ...fakeOptions });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-yt-recover-"));
  const chats: YouTubeChat[] = [];
  t.after(async () => {
    for (const c of chats) c.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const name of CONTROLS) assert.equal(typeof (fake as Record<string, unknown>)[name], "function", `the fake offers ${name}`);
  const keys = (fake as unknown as { streamKeys: { live: string; test: string } }).streamKeys;
  const events: SecurityInput[] = [];
  const lines: string[] = [];
  let restarts = 0;
  const cacheFile = path.join(dir, "youtube-chat.json");
  const make = (extra: Record<string, unknown> = {}) => {
    const c = new YouTubeChat({
      ...fake.credentials,
      apiBase: fake.apiBase,
      tokenUrl: fake.tokenUrl,
      grpcTarget: fake.grpcTarget,
      grpcInsecure: true,
      transport: "list",
      backoffMs: 20,
      maxBackoffMs: 100,
      idlePollMs: 50,
      idleMaxMs: 100,
      quotaPerDay: 1_000_000,
      paces: { activeMs: 0, quietMs: 0, emptyMs: 0 }, // YouTube's interval rules, not the chat's pace (#513)
      cacheFile,
      streamKey: keys.live,
      testStreamKey: keys.test,
      recoverAfterMs: 150,
      recoverCheckMs: 50,
      autoStartWaitMs: 100,
      restartStream: () => {
        restarts++;
        (fake as unknown as { reconnectStream: () => void }).reconnectStream();
      },
      recordSecurityEvent: (e: SecurityInput) => events.push(e),
      log: (l: string) => lines.push(l),
      ...extra,
    } as ConstructorParameters<typeof YouTubeChat>[0]);
    chats.push(c);
    return c;
  };
  return { fake, keys, make, events, lines, cacheFile, restarts: () => restarts };
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function recovery(fake: Fake): any {
  return (fake as unknown as { recovery: () => any }).recovery();
}

// Nothing secret or written by a person in the logs: never a key, the title or the description.
function assertCleanLogs(lines: string[], keys: { live: string; test: string }) {
  for (const l of lines) {
    assert.ok(!l.includes(keys.live) && !l.includes(keys.test), `no stream key in "${l}"`);
    assert.ok(!l.includes("DiluxOne FM · en vivo") && !l.includes("Mar de Ajó"), `no title or description in "${l}"`);
  }
}

test("C1: the defaults recreate the broadcast within 15 minutes of its end", () => {
  const o = resolveYouTubeOptions({ clientId: "a", clientSecret: "b", refreshToken: "c" }) as Record<string, unknown>;
  const total = Number(o.recoverAfterMs) + Number(o.recoverCheckMs) + Number(o.autoStartWaitMs);
  assert.ok(Number.isFinite(total) && total <= 15 * 60_000, `waits ${total} ms at most`);
  assert.equal(o.recreateMinIntervalMs, 3_600_000, "one an hour");
});

test("C1: an ended broadcast with the stream pushing is recreated, bound to the live key and goes live after a restart", LIMIT, async (t) => {
  const { fake, keys, make, events, lines, restarts } = await setup(t);
  const chat = make();
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  assert.equal(chat.status().state, "live");
  const previous = fake.stats().currentId;
  fake.endBroadcast(); // YouTube ends it; fm-stream keeps pushing to the same key
  await until(() => recovery(fake).current !== null && chat.status().state === "live" && chat.status().liveChatId === fake.stats().liveChatId && events.length > 0);
  const r = recovery(fake);
  assert.equal(r.inserts.length, 1, "one broadcast created");
  const insert = r.inserts[0];
  assert.equal(insert.snippet.title, "DiluxOne FM · en vivo", "the previous title");
  assert.equal(insert.snippet.description, "Radio con IA desde Mar de Ajó.", "the previous description");
  assert.equal(insert.status.privacyStatus, "public", "the previous privacy, as it was");
  assert.equal(insert.status.selfDeclaredMadeForKids, false);
  assert.equal(insert.contentDetails.enableAutoStart, true);
  assert.equal(insert.contentDetails.enableAutoStop, false);
  assert.equal(insert.contentDetails.enableDvr, true, "the previous settings");
  assert.deepEqual(r.binds, [{ id: r.created[0].id, streamId: "stream-live" }], "bound to the live key's stream");
  assert.equal(r.videoUpdates.length, 1);
  assert.equal(r.videoUpdates[0].snippet.categoryId, "10", "the previous category");
  assert.equal(r.videoUpdates[0].snippet.title, "DiluxOne FM · en vivo");
  assert.equal(r.current?.id, r.created[0].id, "the new broadcast is live");
  assert.equal(restarts(), 1, "auto-start did not fire on its own: the stream was reconnected through the trigger");
  assert.equal(chat.status().state, "live", "the chat of the new broadcast is read");
  const event = events.find((e) => e.type === "broadcast_recreated");
  assert.ok(event, "a broadcast_recreated event");
  assert.equal(event.severity, "high");
  assert.deepEqual(event.details, { previousId: previous, newId: r.created[0].id, restarted: true }, "ids only");
  const status = chat.status() as unknown as { broadcastRecovery: Record<string, unknown> | null };
  assert.equal(status.broadcastRecovery?.outcome, "created");
  assert.equal(status.broadcastRecovery?.previousId, previous);
  assert.equal(status.broadcastRecovery?.newId, r.created[0].id);
  assert.equal(status.broadcastRecovery?.restarted, true);
  assert.equal(typeof status.broadcastRecovery?.at, "number");
  assertCleanLogs(lines, keys);
});

test("C1: when auto-start fires on the bind, the stream is not restarted", LIMIT, async (t) => {
  const { fake, make, events, restarts } = await setup(t, { autoStartOnBind: true });
  const chat = make();
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  fake.endBroadcast();
  await until(() => events.length > 0);
  await sleep(200);
  const r = recovery(fake);
  assert.equal(r.created.length, 1);
  assert.equal(r.current?.id, r.created[0].id, "live");
  assert.equal(restarts(), 0, "no restart needed");
  assert.equal(events[0]?.details?.restarted, false);
});

test("C1: the recovery's calls are charged in the same quota budget", LIMIT, async (t) => {
  const { fake, make, events } = await setup(t);
  const chat = make();
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  const before = chat.status().quota.used;
  fake.endBroadcast();
  await until(() => events.length > 0);
  // insert, bind and videos.update are 50 each; liveStreams.list, the completed list, videos.list and the look 1 each.
  assert.ok(chat.status().quota.used - before >= 3 * 50 + 4, `charged ${chat.status().quota.used - before}`);
  // The client counts at least what YouTube charged (it also counts the refused reads of the ended chat).
  assert.ok(chat.status().quota.used >= fake.stats().quotaUsed);
});

test("C1: nothing is created when the day's quota does not cover the whole sequence", LIMIT, async (t) => {
  const { fake, make, lines } = await setup(t);
  fake.endBroadcast(); // ended before the client starts: it waits from the first lookup
  const chat = make({ quotaPerDay: 100, quotaShares: { marginUnits: 0, messagesUnits: 0 } });
  chat.start(() => {});
  await until(() => lines.some((l) => l.includes("not enough quota")));
  assert.ok(lines.includes("youtube: broadcast recovery: nothing to do (not enough quota left today)"));
  assert.equal(recovery(fake).inserts.length, 0);
});

test("C2: a channel that never had a broadcast gets none, and the client keeps waiting with fewer and fewer looks", LIMIT, async (t) => {
  const { fake, make, events, lines } = await setup(t);
  (fake as unknown as { clearBroadcasts: () => void }).clearBroadcasts();
  const chat = make();
  chat.start(() => {});
  await sleep(1200);
  assert.equal(chat.status().state, "waiting-broadcast", "still waiting");
  assert.equal(recovery(fake).inserts.length, 0, "nothing created");
  assert.equal(events.length, 0, "no event");
  assert.equal((chat.status() as unknown as { broadcastRecovery: unknown }).broadcastRecovery, null);
  const nothing = lines.filter((l) => l === "youtube: broadcast recovery: nothing to do (no previous broadcast)");
  assert.equal(nothing.length, 1, "the reason is logged once");
  // Looks at 150 ms, then 50, 100, 200, 400 ms apart and so on: a handful in a second, not one every 50 ms.
  const looks = fake.stats().calls.liveStreams;
  assert.ok(looks >= 2 && looks <= 6, `${looks} looks`);
});

test("C3: a second end within the hour creates nothing, and one high event says why", LIMIT, async (t) => {
  const { fake, make, events, lines, keys } = await setup(t);
  const chat = make();
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  fake.endBroadcast();
  await until(() => events.some((e) => e.type === "broadcast_recreated") && chat.status().state === "live");
  const first = recovery(fake).created[0].id;
  assert.equal(fake.stats().currentId, first, "the recreated broadcast is live");
  fake.endBroadcast(); // and YouTube ends it too, minutes later
  await until(() => events.some((e) => e.type === "broadcast_recreate_refused"));
  await sleep(500); // more looks: the event is not repeated
  assert.equal(recovery(fake).inserts.length, 1, "no second broadcast");
  assert.equal(fake.stats().calls.broadcastInsert, 1);
  const refused = events.filter((e) => e.type === "broadcast_recreate_refused");
  assert.equal(refused.length, 1, "one event for this ended broadcast");
  assert.equal(refused[0].severity, "high");
  assert.equal(refused[0].details?.previousId, first);
  assert.equal(refused[0].details?.minutesSinceLast, 0);
  assert.equal(refused[0].details?.limitMinutes, 60);
  assert.match(String(refused[0].details?.reason), /created 0 min ago; at most one every 60 min/);
  const status = chat.status() as unknown as { broadcastRecovery: Record<string, unknown> };
  assert.equal(status.broadcastRecovery.outcome, "refused");
  assert.equal(status.broadcastRecovery.newId, null);
  assert.equal(chat.status().state, "waiting-broadcast");
  assertCleanLogs(lines, keys);
});

test("C3: the cap survives a restart through the cache file", LIMIT, async (t) => {
  const { fake, make, events, cacheFile, keys } = await setup(t);
  fake.endBroadcast();
  const previous = recovery(fake);
  assert.equal(previous.current, null);
  // An earlier run created one ten minutes ago.
  const at = Date.now() - 10 * 60_000;
  fs.writeFileSync(cacheFile, JSON.stringify({ savedAt: new Date().toISOString(), recovery: { recreatedAt: at, refusedFor: null } }));
  const chat = make();
  chat.start(() => {});
  await until(() => events.length > 0);
  assert.equal(recovery(fake).inserts.length, 0, "nothing created");
  assert.equal(events[0]?.type, "broadcast_recreate_refused");
  assert.equal(events[0]?.details?.minutesSinceLast, 10);
  chat.stop();
  const saved = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  assert.equal(saved.recovery.recreatedAt, at, "kept");
  assert.equal(typeof saved.recovery.refusedFor, "string", "the refused broadcast's id");
  // A second restart does not repeat the event for the same ended broadcast.
  const again = make();
  again.start(() => {});
  await sleep(500);
  assert.equal(events.length, 1, "no second event");
  const raw = fs.readFileSync(cacheFile, "utf8");
  assert.ok(!raw.includes(keys.live) && !raw.includes(keys.test), "no stream key in the cache");
});

test("C4: a broadcast that ends while the stream is not pushing is not recreated", LIMIT, async (t) => {
  const { fake, make, events, lines } = await setup(t);
  const chat = make();
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  (fake as unknown as { setStreamPushing: (on: boolean) => void }).setStreamPushing(false); // fm-stream stopped
  fake.endBroadcast();
  await until(() => lines.some((l) => l.includes("not pushing")));
  await sleep(500);
  assert.equal(recovery(fake).inserts.length, 0, "nothing created");
  assert.equal(fake.stats().calls.broadcastInsert + fake.stats().calls.bind, 0, "no write");
  assert.equal(events.length, 0);
  assert.equal(lines.filter((l) => l === "youtube: broadcast recovery: nothing to do (the stream is not pushing)").length, 1);
  assert.equal(chat.status().state, "waiting-broadcast");
  // fm-stream comes back: the next look recreates it.
  (fake as unknown as { setStreamPushing: (on: boolean) => void }).setStreamPushing(true);
  await until(() => events.some((e) => e.type === "broadcast_recreated"), 8000);
  assert.equal(recovery(fake).inserts.length, 1, "recreated once the stream pushes");
});

test("C4: never bound to the test key's stream, and nothing without a live key", LIMIT, async (t) => {
  const { fake, keys, make, events } = await setup(t);
  fake.endBroadcast();
  // The test key given as the live one too: nothing.
  const same = make({ streamKey: keys.test, testStreamKey: keys.test });
  same.start(() => {});
  // No live key at all: nothing, and no look.
  const none = make({ streamKey: undefined });
  none.start(() => {});
  await sleep(700);
  assert.equal(fake.stats().calls.liveStreams, 0, "no look without a usable live key");
  assert.equal(recovery(fake).inserts.length, 0);
  assert.equal(events.length, 0);
  assert.equal(recovery(fake).binds.length, 0, "nothing bound");
});

test("C3: a creation that fails after the insert still counts against the cap, with its event", LIMIT, async (t) => {
  const { fake, make, events, lines, keys } = await setup(t);
  fake.fail("server-error", 1, "bind");
  fake.endBroadcast();
  const chat = make();
  chat.start(() => {});
  await until(() => events.length > 0);
  await sleep(500); // more looks: no second insert within the hour
  assert.equal(recovery(fake).inserts.length, 1, "inserted once, not repeated");
  assert.equal(recovery(fake).binds.length, 0);
  assert.equal(events.length, 1, "one event");
  assert.equal(events[0].type, "broadcast_recreated");
  assert.equal(events[0].details?.failed, true);
  const status = chat.status() as unknown as { broadcastRecovery: Record<string, unknown> };
  assert.equal(status.broadcastRecovery.outcome, "failed");
  assert.ok(lines.includes("youtube: broadcast recovery failed: POST /liveBroadcasts/bind: 503 backendError"), "status and reason only");
  assertCleanLogs(lines, keys);
});
