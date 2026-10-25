import test from "node:test";
import assert from "node:assert/strict";
import { SimulatedChat } from "../controller/chat.ts";
import { startController } from "../controller/controller.ts";
import { SettingsStore } from "../controller/settings.ts";

const T0 = Date.parse("2026-10-25T21:00:00-03:00");

test("the controller on a fake clock: the real interval, a crowd brings the round forward, no requests no brain", async () => {
  let now = T0;
  let pending: { fn: () => void; at: number } | null = null;
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (pending = { fn, at: now + ms }),
    clearTimeout: (h: unknown) => {
      if (h === pending) pending = null;
    },
  };
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const advance = async (ms: number) => {
    now += ms;
    if (pending && pending.at <= now) {
      const { fn } = pending;
      pending = null;
      fn();
    }
    await settle();
  };
  const calls: any[] = [];
  const brain = async (input: any) => {
    calls.push(input);
    return { ok: true as const, durationMs: 1, decision: { round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music, screen: "ok", chat_reply: null } };
  };
  const chat = new SimulatedChat();
  const settings = new SettingsStore({});
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, roundSeconds: 180, maxPerHour: 20, weather: false, log: () => {}, settings, clock, mode: "development" });
  // What next_round tells the scene, from each "next" time.
  const nexts: number[] = [];
  controller.on("next", (at: number) => nexts.push(Math.round((at - now) / 1000)));
  try {
    assert.equal(controller.pace().hourlyCap, 60); // 3600 / 60 s
    assert.equal(controller.pace().seconds, 180);
    assert.equal(controller.nextAt(), T0 + 180_000);

    // A quiet round: nothing valid, no brain call.
    await advance(180_000);
    assert.equal(calls.length, 0);

    // 25 people within 30 s, 40 s after that round: the round comes forward to the minimum after it.
    const last = now;
    now += 40_000;
    for (let i = 0; i < 25; i++) chat.post(`@p${i}`, "más cumbia");
    assert.equal(controller.pace().early, true);
    assert.equal(controller.nextAt(), last + 60_000);
    assert.equal(nexts.at(-1), 20);
    await advance(20_000);
    assert.equal(calls.length, 1);
    // After it, 25 people in two minutes (12.5 a minute) ask for 120 s.
    assert.equal(controller.pace().seconds, 120);
    assert.equal(controller.pace().reason, "cada 120 s · 13 personas pidiendo por minuto");
    assert.equal(controller.nextAt() - now, 120_000);
    assert.equal(nexts.at(-1), 120);

    // Adaptive off: the default, and the cap from it.
    settings.update({ rounds: { adaptive: false } });
    assert.equal(controller.pace().seconds, 180);
    assert.equal(controller.pace().reason, "cada 180 s · fijo");
    assert.equal(controller.pace().hourlyCap, 20);
  } finally {
    controller.close();
  }
});
