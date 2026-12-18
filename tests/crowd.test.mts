import test from "node:test";
import assert from "node:assert/strict";
import traffic from "../simulator/traffic.js";
import { CrowdEmulator } from "../controller/crowd.ts";

function setup() {
  let now = 1_000_000;
  const posted: { author: string; text: string }[] = [];
  const crowd = new CrowdEmulator((author, text) => posted.push({ author, text }), { now: () => now, manual: true });
  return { crowd, posted, advance: (ms: number) => ((now += ms), crowd.tick()) };
}

test("one batch: every viewer writes once, spread over a few seconds", () => {
  const { crowd, posted, advance } = setup();
  crowd.start({ ...traffic.DEFAULT, viewers: 300, mode: "once" });
  advance(250);
  assert.ok(posted.length > 0 && posted.length < 300);
  for (let i = 0; i < 100; i++) advance(250);
  assert.equal(posted.length, 300);
  assert.equal(new Set(posted.map((m) => m.author)).size, 300);
  const stats = crowd.stats();
  assert.equal(stats.running, false);
  assert.equal(stats.sent, 300);
  assert.equal(stats.authors, 300);
});

test("a stream: messages per minute for a while, then it stops by itself", () => {
  const { crowd, posted, advance } = setup();
  crowd.start({ ...traffic.DEFAULT, viewers: 50, mode: "stream", perMinute: 120, minutes: 2 });
  for (let i = 0; i < 4 * 60; i++) advance(250); // one minute
  assert.ok(Math.abs(posted.length - 120) <= 2, String(posted.length));
  assert.ok(crowd.stats().perMinute >= 115);
  for (let i = 0; i < 4 * 90; i++) advance(250); // 1.5 more minutes
  assert.ok(Math.abs(posted.length - 240) <= 2, String(posted.length));
  assert.equal(crowd.stats().running, false);
  assert.ok(crowd.stats().authors <= 50);
});

test("stop halts it right away; minutes 0 runs until stopped", () => {
  const { crowd, posted, advance } = setup();
  crowd.start({ ...traffic.DEFAULT, mode: "stream", perMinute: 600, minutes: 0 });
  for (let i = 0; i < 4 * 60 * 5; i++) advance(250); // five minutes
  assert.equal(crowd.stats().running, true);
  crowd.stop();
  const sent = posted.length;
  advance(10_000);
  assert.equal(posted.length, sent);
  assert.equal(crowd.stats().running, false);
});

test("clear stops it and zeroes the counters, for a new stream", () => {
  const { crowd, advance } = setup();
  crowd.start({ ...traffic.DEFAULT, viewers: 20, mode: "once" });
  for (let i = 0; i < 20; i++) advance(250);
  assert.equal(crowd.stats().sent, 20);
  crowd.clear();
  const { seq, ...cleared } = crowd.stats();
  assert.equal(typeof seq, "number");
  assert.deepEqual(cleared, { running: false, sent: 0, authors: 0, perMinute: 0, startedAt: null, config: null });
});

// #543: the page draws the newest stats only, so a start's response that arrives after the finished run's push
// cannot put the counter back to 0.
test("C3: stats().seq rises on start, each send, stop and clear, and never on a read", () => {
  const { crowd, advance } = setup();
  const seq = () => crowd.stats().seq;
  assert.equal(typeof seq(), "number");
  const first = seq();
  assert.equal(seq(), first, "reading the stats does not raise it");
  crowd.start({ ...traffic.DEFAULT, viewers: 3, mode: "once" });
  const started = seq();
  assert.ok(started > first, "start");
  advance(250);
  const afterSend = seq();
  assert.ok(crowd.stats().sent > 0 && afterSend > started, "a send");
  for (let i = 0; i < 8; i++) advance(250);
  assert.equal(crowd.stats().sent, 3);
  assert.equal(crowd.stats().running, false);
  const finished = seq();
  assert.ok(finished >= afterSend + 2, "every send and the stop at the end");
  crowd.start({ ...traffic.DEFAULT, mode: "stream", perMinute: 600, minutes: 0 });
  const restarted = seq();
  assert.ok(restarted > finished);
  crowd.stop();
  const stopped = seq();
  assert.ok(stopped > restarted, "stop");
  crowd.clear();
  assert.ok(seq() > stopped, "clear");
});
