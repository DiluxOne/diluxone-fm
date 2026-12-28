// C3 (#597): the broadcast recovery's times come from the admin's settings, read at every check: a recovery already
// waiting uses the new values at its next check. A clock that stands still until the test moves it drives the client.
import test from "node:test";
import assert from "node:assert/strict";
import { YouTubeChat } from "../controller/youtube.ts";
import { startFakeYouTube } from "./fake-youtube/server.mjs";

const MIN = 60_000;
const SHORT_MS = 1000;

function manualClock(start: string) {
  let at = Date.parse(start);
  let seq = 0;
  const held = new Map<number, { due: number; fn: () => void }>();
  const quick = new Map<number, ReturnType<typeof setImmediate>>();
  return {
    now: () => at,
    setTimer(fn: () => void, ms = 0) {
      const id = ++seq;
      if (ms < SHORT_MS) {
        quick.set(id, setImmediate(() => {
          quick.delete(id);
          fn();
        }));
      } else held.set(id, { due: at + ms, fn });
      return id;
    },
    clearTimer(id: unknown) {
      if (typeof id !== "number") return;
      held.delete(id);
      const q = quick.get(id);
      if (q) clearImmediate(q);
      quick.delete(id);
    },
    // Moves the clock a minute at a time, letting the client's calls answer in between.
    async advance(ms: number) {
      const end = at + ms;
      while (at < end) {
        at = Math.min(end, at + MIN);
        for (const [id, timer] of [...held].sort((a, b) => a[1].due - b[1].due)) {
          if (timer.due > at) continue;
          held.delete(id);
          timer.fn();
        }
        await settle();
      }
    },
  };
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("C3: the recovery waits and retries with the admin's times, also when they change while it is already waiting", { timeout: 60_000 }, async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 60_000 });
  const keys = (fake as unknown as { streamKeys: { live: string; test: string } }).streamKeys;
  const control = fake as unknown as { setStreamPushing: (p: boolean) => void; recovery: () => any; stats: () => any };
  const clock = manualClock("2026-12-24T15:00:00.000Z");
  // What Administración > Al aire > YouTube saved, read live (minutes in the settings, ms here).
  const live = { recoverAfterMs: 10 * MIN, recoverCheckMs: 4 * MIN, recoverIdleMaxMs: 30 * MIN, recreateMinIntervalMs: 60 * MIN };
  const chat = new YouTubeChat({
    ...fake.credentials,
    apiBase: fake.apiBase,
    tokenUrl: fake.tokenUrl,
    grpcTarget: fake.grpcTarget,
    grpcInsecure: true,
    transport: "list",
    backoffMs: 20,
    maxBackoffMs: 100,
    idlePollMs: 60 * MIN,
    idleMaxMs: 60 * MIN,
    quotaPerDay: 1_000_000,
    paces: { activeMs: 0, quietMs: 0, emptyMs: 0 },
    streamKey: keys.live,
    testStreamKey: keys.test,
    autoStartWaitMs: 2 * MIN,
    restartStream: () => {},
    live: () => live,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    log: () => {},
  } as ConstructorParameters<typeof YouTubeChat>[0]);
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  const looks = () => control.stats().calls.liveStreams as number;

  // YouTube ends the broadcast while the stream is not pushing yet.
  control.setStreamPushing(false);
  fake.endBroadcast();
  await clock.advance(MIN); // the read tick finds it ended and starts waiting
  await until(() => chat.status().state === "waiting-broadcast");
  const start = looks();

  // While it waits, the admin moves the first look from 10 to 12 minutes: at 10 nothing is looked at.
  await clock.advance(4 * MIN);
  live.recoverAfterMs = 12 * MIN;
  chat.liveChanged();
  await clock.advance(6 * MIN);
  assert.equal(looks(), start, "no look at the old 10 minutes");
  await clock.advance(2 * MIN);
  assert.equal(looks(), start + 1, "the first look at the new 12 minutes");

  // Nothing to do (not pushing): the next look was due 4 minutes later; the admin makes it 7 while it waits.
  live.recoverCheckMs = 7 * MIN;
  chat.liveChanged();
  control.setStreamPushing(true);
  await clock.advance(4 * MIN);
  assert.equal(looks(), start + 1, "no retry at the old 4 minutes");
  assert.equal(control.recovery().inserts.length, 0);
  await clock.advance(3 * MIN);
  assert.equal(looks(), start + 2, "the retry at the new 7 minutes");
  await until(() => control.recovery().inserts.length === 1);
});

function realChat(fake: Awaited<ReturnType<typeof startFakeYouTube>>, live: Record<string, unknown>, events: unknown[]) {
  const keys = (fake as unknown as { streamKeys: { live: string; test: string } }).streamKeys;
  return new YouTubeChat({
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
    paces: { activeMs: 0, quietMs: 0, emptyMs: 0 },
    streamKey: keys.live,
    testStreamKey: keys.test,
    autoStartWaitMs: 100,
    recoverAfterMs: 150,
    recoverCheckMs: 50,
    restartStream: () => (fake as unknown as { reconnectStream: () => void }).reconnectStream(),
    recordSecurityEvent: (e: unknown) => events.push(e),
    live: () => live,
    log: () => {},
  } as ConstructorParameters<typeof YouTubeChat>[0]);
}

test("#597: with a channel set, a broadcast of another channel is refused with one high event, ids only", { timeout: 30_000 }, async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const events: any[] = [];
  const chat = realChat(fake, { channelId: "UCzzzzzzzzzzzzzzzzzzzzzz" }, events);
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await until(() => events.length > 0);
  assert.equal(chat.status().state, "waiting-broadcast");
  assert.equal(chat.status().liveChatId, null, "its chat is never read");
  assert.equal(events[0].type, "broadcast_channel_refused");
  assert.equal(events[0].severity, "high");
  assert.deepEqual(Object.keys(events[0].details).sort(), ["broadcastId", "channelId", "expectedChannelId", "where"]);
  assert.equal(events[0].details.expectedChannelId, "UCzzzzzzzzzzzzzzzzzzzzzz");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(events.filter((e) => e.details.where === "lookup").length, 1, "one event per broadcast");
});

test("#597: a privacy chosen in the admin is the recreated broadcast's; the quota per day saved wins over the option", { timeout: 30_000 }, async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const control = fake as unknown as { recovery: () => any };
  const live: Record<string, unknown> = { privacy: "unlisted", quotaPerDay: 250_000 };
  const chat = realChat(fake, live, []);
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  assert.equal(chat.status().quota.perDay, 250_000);
  live.quotaPerDay = null;
  assert.equal(chat.status().quota.perDay, 1_000_000, "unsaved: the option (YT_QUOTA_PER_DAY)");
  fake.endBroadcast();
  await until(() => control.recovery().inserts.length === 1);
  assert.equal(control.recovery().inserts[0].status.privacyStatus, "unlisted");
});

test("#597: while the admin has the test key chosen, the recovery never recreates a broadcast; back on the live key it does", { timeout: 30_000 }, async (t) => {
  const fake = await startFakeYouTube({ pollingIntervalMillis: 20 });
  const control = fake as unknown as { recovery: () => any };
  const live: Record<string, unknown> = { streamKey: "test" };
  const chat = realChat(fake, live, []);
  t.after(async () => {
    chat.stop();
    await fake.close();
  });
  chat.start(() => {});
  await until(() => chat.status().state === "live");
  fake.endBroadcast();
  await until(() => chat.status().state === "waiting-broadcast");
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(control.recovery().inserts.length, 0, "fm-stream pushes to the test key: nothing is recreated on the live one");
  live.streamKey = "live";
  chat.liveChanged();
  await until(() => control.recovery().inserts.length === 1);
});
