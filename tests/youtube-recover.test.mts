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
  const chat = make({ quotaPerDay: 100 });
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
