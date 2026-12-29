// The rare-case knobs (#529, proposal 14): Claude's "Ajustes finos" (settings.json's `tuning`), the composer's
// settings (`music`) and the volumes (`mix`). Each value just out of its range is refused with an error naming the
// range, each bound is accepted, and the defaults are today's constants.
import test from "node:test";
import assert from "node:assert/strict";
import { FAILURES_TO_AUTOPILOT, BrainHealth } from "../controller/autopilot.ts";
import { CLEAR_CONFIDENCE, HOLD_MINUTES, unclear } from "../controller/decide.ts";
import { BRAIN_TIMEOUT_MS } from "../controller/round.ts";
import { DEFAULTS, mergeSettings, SettingsStore, validateSettings } from "../controller/settings.ts";

type Knob = { section: "tuning" | "music" | "mix"; key: string; range: [number, number]; below: number; above: number };
const KNOBS: Knob[] = [
  { section: "tuning", key: "clearConfidence", range: [0.5, 0.95], below: 0.49, above: 0.96 },
  { section: "tuning", key: "brainTimeoutSeconds", range: [5, 60], below: 4, above: 61 },
  { section: "tuning", key: "failuresToAutopilot", range: [1, 10], below: 0, above: 11 },
  { section: "tuning", key: "holdMinutes", range: [0, 30], below: -1, above: 31 },
  { section: "music", key: "trackMinutes", range: [2, 12], below: 1.9, above: 12.1 },
  { section: "music", key: "surprises", range: [0, 1], below: -0.01, above: 1.01 },
  { section: "music", key: "composerTimeoutSeconds", range: [10, 180], below: 9, above: 181 },
  { section: "music", key: "maxCompositionsPerHour", range: [0, 60], below: -1, above: 61 },
  { section: "music", key: "chatWindowMinutes", range: [1, 120], below: 0.9, above: 120.1 },
  { section: "mix", key: "musicDb", range: [-24, 6], below: -24.1, above: 6.1 },
  { section: "mix", key: "effectsDb", range: [-24, 6], below: -24.1, above: 6.1 },
];

const check = (k: Knob, value: unknown) => validateSettings(mergeSettings(DEFAULTS, { [k.section]: { [k.key]: value } } as never));

for (const k of KNOBS) {
  test(`C4: ${k.section}.${k.key} refuses a value just out of ${k.range[0]} to ${k.range[1]} with its range, and accepts the bounds`, () => {
    for (const bad of [k.below, k.above, "5", null]) {
      const r = check(k, bad);
      assert.equal(r.ok, false, `${k.key}: ${bad}`);
      const reason = (r as { errors: string[] }).errors.find((e) => e.startsWith(`${k.section}.${k.key}:`));
      assert.ok(reason, `${k.key}: ${bad} → ${(r as { errors: string[] }).errors.join("; ")}`);
      assert.match(reason!, new RegExp(`from ${String(k.range[0]).replace(".", "\\.")} to ${String(k.range[1]).replace(".", "\\.")}`));
    }
    for (const bound of k.range) assert.equal(check(k, bound).ok, true, `${k.key}: ${bound}`);
    // The store refuses it whole, and keeps what it had.
    const store = new SettingsStore();
    const before = store.get();
    assert.throws(() => store.update({ [k.section]: { [k.key]: k.above } } as never), new RegExp(`${k.section}\\.${k.key}`));
    assert.deepEqual(store.get(), before);
  });
}

test("C4: the defaults are today's constants, and a file without the sections loads them", () => {
  assert.deepEqual(DEFAULTS.tuning, { clearConfidence: CLEAR_CONFIDENCE, brainTimeoutSeconds: BRAIN_TIMEOUT_MS / 1000, failuresToAutopilot: FAILURES_TO_AUTOPILOT, holdMinutes: HOLD_MINUTES });
  assert.deepEqual(DEFAULTS.mix, { musicDb: 0, effectsDb: 0 });
  const { tuning, mix, ...older } = DEFAULTS;
  const merged = mergeSettings(DEFAULTS, older as never);
  assert.deepEqual(merged.tuning, tuning);
  assert.deepEqual(merged.mix, mix);
  // Unknown keys are refused, not kept.
  assert.equal(validateSettings({ ...DEFAULTS, tuning: { ...DEFAULTS.tuning, extra: 1 } }).ok, false);
  assert.equal(validateSettings({ ...DEFAULTS, mix: { ...DEFAULTS.mix, extra: 1 } }).ok, false);
});

test("C4: the failures before the autopilot are read on each failure", () => {
  let limit = 1;
  const health = new BrainHealth(() => limit);
  assert.equal(health.failure(false), "autopilot");
  health.success();
  limit = 3;
  assert.equal(health.failure(false), null);
  assert.equal(health.failure(false), null);
  assert.equal(health.failure(false), "autopilot");
  // Without a getter, today's constant.
  const fixed = new BrainHealth();
  for (let i = 1; i < FAILURES_TO_AUTOPILOT; i++) assert.equal(fixed.failure(false), null);
  assert.equal(fixed.failure(false), "autopilot");
});

test("C4: the controller sends the volumes and the autopilot table to each scene as it connects, and again when an admin changes them", async () => {
  const { WebSocket } = await import("ws");
  const { SimulatedChat } = await import("../controller/chat.ts");
  const { startController } = await import("../controller/controller.ts");
  const chat = new SimulatedChat();
  const settings = new SettingsStore();
  const controller = await startController({ chat, sink: chat, settings, brain: async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 }), wsPort: 0, weather: false, log: () => {} });
  const ws = new WebSocket(`ws://127.0.0.1:${controller.wsPort()}`);
  try {
    const got: any[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data))));
    await new Promise((r) => ws.once("open", r));
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.find((m) => m.type === "mix"), { type: "mix", musicDb: 0, effectsDb: 0 }, "on connect");
    assert.deepEqual(got.find((m) => m.type === "autopilot")?.table, DEFAULTS.autopilot, "on connect");
    got.length = 0;
    settings.update({ mix: { musicDb: -6 } });
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.filter((m) => m.type === "mix"), [{ type: "mix", musicDb: -6, effectsDb: 0 }]);
    assert.equal(got.filter((m) => m.type === "autopilot").length, 0, "only what changed");
    got.length = 0;
    settings.update({ autopilot: { ...DEFAULTS.autopilot, waves: { dawn: 0.1, day: 0.2, dusk: 0.3, night: 0.4 } } });
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(got.filter((m) => m.type === "autopilot").map((m) => m.table.waves), [{ dawn: 0.1, day: 0.2, dusk: 0.3, night: 0.4 }]);
  } finally {
    ws.close();
    controller.close();
  }
});

test("C4: the classifier's confidence decides what goes to Claude, the constant without a value", () => {
  const item = { author: "a", text: "x", confidence: 0.75, reading: [] } as never;
  assert.equal(unclear([item]).length, 1, "0.75 is under today's 0.8");
  assert.equal(unclear([item], 0.7).length, 0, "and stands from 0.7");
});
