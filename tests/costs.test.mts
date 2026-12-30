import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAdminGuard } from "../controller/admin-guard.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { startControlServer } from "../controller/control-server.ts";
import { startController } from "../controller/controller.ts";
import { BudgetWatch, callCost, monthProjection } from "../controller/costs.ts";
import { engineDefaults, type EngineSettings } from "../controller/engine-settings.ts";
import * as settingsModule from "../controller/settings.ts";
import { DEFAULTS, SettingsStore, mergeSettings, validateSettings } from "../controller/settings.ts";
import { openTestStorage } from "./helpers/pg.mts";
import { UsageLog } from "../controller/usage.ts";

const ar = (iso: string) => Date.parse(`${iso}-03:00`);
// The controller writes its records and checks the budget after the pass, without waiting (#594): poll for it.
async function until(cond: () => boolean, ms = 3000) {
  for (let waited = 0; !cond() && waited < ms; waited += 10) await new Promise((r) => setTimeout(r, 10));
}

test("a call's cost: tokens × pricing.ts for the model on that date, or the recorded cost when no price applies", () => {
  const tokens = { inputTokens: 1_000_000, outputTokens: 100_000, cacheCreationTokens: 200_000, cacheReadTokens: 2_000_000 };
  // Haiku 5.5: 1 × 0.1 + 0.1 × 0.5 + 0.2 × 0.125 + 2 × 0.01 = 0.195
  assert.equal(callCost({ ...tokens, model: "claude-haiku-5-5", at: ar("2026-10-20T12:00:00"), costUsd: 9 }), 0.195);
  assert.equal(callCost({ ...tokens, model: "haiku", at: ar("2026-10-20T12:00:00"), costUsd: 9 }), 0.195); // the alias too
  assert.equal(callCost({ ...tokens, model: "unknown", at: ar("2026-10-20T12:00:00"), costUsd: 0.0123 }), 0.0123);
  assert.equal(callCost({ ...tokens, model: "claude-haiku-5-5", at: ar("2026-09-01T12:00:00"), costUsd: 0.5 }), 0.5); // before its price
});

test("month-to-date and the projection to the end of the month", () => {
  // 10 days and a half into a 31-day month, US$ 21 spent: US$ 2 a day → US$ 62.
  const p = monthProjection(21, ar("2026-10-11T12:00:00"));
  assert.deepEqual(p, { month: "2026-10", daysInMonth: 31, daysElapsed: 10.5, projectedUsd: 62 });
  // At the very start of a month the projection does not explode.
  assert.ok(monthProjection(0.5, ar("2026-11-01T00:05:00")).projectedUsd <= 0.5 * 30 * 24);
  assert.equal(monthProjection(0, ar("2026-02-10T00:00:00")).daysInMonth, 28);
});

test("settings: budget (30 USD a month by default) and infra validated", () => {
  assert.deepEqual(DEFAULTS.budget, { dailyUsd: 2, monthlyUsd: 30, stopAtMonthly: true });
  const ok = (patch: object) => validateSettings(mergeSettings(DEFAULTS, patch as any)).ok;
  assert.equal(ok({ budget: { dailyUsd: 2, monthlyUsd: 50, stopAtMonthly: true } }), true);
  assert.equal(ok({ budget: { monthlyUsd: -5 } }), false);
  assert.equal(ok({ budget: { stopAtMonthly: "yes" } }), false);
  assert.equal(ok({ infra: { monthly: [{ month: "2026-10", vmUsd: 49.64, egressUsd: 72.8, diskIpUsd: 6 }] } }), true);
  assert.equal(ok({ infra: { monthly: [{ month: "2026/10", vmUsd: 1, egressUsd: 1, diskIpUsd: 1 }] } }), false);
  assert.equal(ok({ infra: { rates: { vmPerHour: -1 } } }), false);
});

async function storageWithCalls() {
  const s = await openTestStorage();
  const call = (iso: string, o: Record<string, unknown> = {}) =>
    s.recordCall({
      at: ar(iso), kind: "round", model: "claude-haiku-5-5", engine: "claude-code", billing: "api", durationMs: 5000,
      inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 1, ok: true, usageLimit: false, ...o,
    });
  return { s, call };
}

test("costs per day in the backoffice's shape: Claude by kind, API-equivalent, infra entered or estimated, totals and projection", async () => {
  const { s, call } = await storageWithCalls();
  await call("2026-10-10T20:00:00"); // 1M input on Haiku: 0.1
  await call("2026-10-10T21:00:00", { kind: "composer", engine: "api", inputTokens: 0, outputTokens: 1_000_000 }); // 0.5
  await call("2026-10-11T20:00:00", { billing: "subscription", usageLimit: true, ok: false });
  await s.dailyStore().save({ date: "2026-10-11", brainOnMinutes: 600, brainOffMinutes: 120 } as any);
  const settings = mergeSettings(DEFAULTS, { infra: { rates: { vmPerHour: 0.07, egressGbPerHour: 1.4, egressPerGb: 0.08, diskIpPerMonth: 6.2 } } } as any);
  const c = (await s.costs({ from: "2026-10-10", to: "2026-10-11" }, settings, "api", ar("2026-10-11T12:00:00")));
  const [d10, d11] = c.days;
  assert.deepEqual(d10.claude, {
    rounds_usd: 0.1, composer_usd: 0.5, equivalent_usd: 0.6, limit_warnings: 0, calls: { rounds: 1, composer: 1 },
    tokens: { in: 1_000_000, out: 1_000_000, cache_read: 0, cache_write: 0 },
  });
  // On the subscription nothing is billed; the API-equivalent is kept and the limit counts as a warning.
  assert.equal(d11.claude.rounds_usd, 0);
  assert.equal(d11.claude.equivalent_usd, 0.1);
  assert.equal(d11.claude.limit_warnings, 1);
  // 12 hours on air × (0.07 + 1.4 × 0.08) + 6.2 / 31 = 2.184 + 0.2 = 2.384
  assert.deepEqual([d11.infra_usd, d11.infra_source, d11.hours_on_air], [2.384, "estimated", 12]);
  assert.equal(d10.total_usd, Math.round((0.6 + d10.infra_usd) * 1e4) / 1e4);
  assert.ok(c.month_to_date_usd > 0);
  assert.ok(c.projected_month_usd > c.month_to_date_usd);
  assert.deepEqual(c.budgets, { daily_usd: 2, monthly_usd: 30, stop_brain_at_budget: true });
  assert.equal(c.billing, "api");
  // Entered monthly figures win over the estimate, spread over the month's days.
  const entered = mergeSettings(settings, { infra: { monthly: [{ month: "2026-10", vmUsd: 31, egressUsd: 62, diskIpUsd: 6.2 }] } } as any);
  const e = (await s.costs({ from: "2026-10-11", to: "2026-10-11" }, entered, "api", ar("2026-10-11T12:00:00")));
  assert.deepEqual([e.days[0].infra_usd, e.days[0].infra_source], [3.2, "entered"]);
});

// The home target's helpers (#339), looked up so a module without them fails on an assertion rather than the import.
function targetHelpers() {
  const m = settingsModule as unknown as Record<string, any>;
  assert.equal(typeof m.targetDefaults, "function", "settings.ts exports targetDefaults(env)");
  assert.equal(typeof m.targetFromEnv, "function", "settings.ts exports targetFromEnv(env)");
  return { targetDefaults: m.targetDefaults as (env: Record<string, string | undefined>) => object, targetFromEnv: m.targetFromEnv as (env: Record<string, string | undefined>) => string };
}

test("C1: on the home target with no figures entered, infra is US$ 0 and the projection counts only Claude", async () => {
  const { targetDefaults, targetFromEnv } = targetHelpers();
  assert.equal(targetFromEnv({}), "vm");
  assert.equal(targetFromEnv({ FM_TARGET: "vm" }), "vm");
  assert.equal(targetFromEnv({ FM_TARGET: "home" }), "home");
  assert.throws(() => targetFromEnv({ FM_TARGET: "laptop" }), /FM_TARGET/);
  assert.deepEqual(targetDefaults({}), {});
  const home = new SettingsStore({ defaults: targetDefaults({ FM_TARGET: "home" }) as any, target: "home" } as any).get();
  assert.deepEqual(home.infra.rates, { vmPerHour: 0, egressGbPerHour: 0, egressPerGb: 0, diskIpPerMonth: 0 });

  const { s, call } = await storageWithCalls();
  await call("2026-10-10T20:00:00"); // 0.1
  await call("2026-10-11T09:00:00"); // 0.1
  await s.dailyStore().save({ date: "2026-10-10", brainOnMinutes: 600, brainOffMinutes: 120 } as any);
  await s.dailyStore().save({ date: "2026-10-11", brainOnMinutes: 300, brainOffMinutes: 0 } as any);
  const now = ar("2026-10-11T12:00:00");
  const c = (await s.costs({ from: "2026-10-01", to: "2026-10-11" }, home, "api", now));
  for (const d of c.days) assert.equal(d.infra_usd, 0, d.date);
  assert.equal(c.month_to_date_usd, 0.2);
  assert.equal(c.projected_month_usd, monthProjection(0.2, now).projectedUsd);
});

test("C1: on the home target a saved settings.json with the VM's default rates loads as zero rates; zeros and real figures stay; the VM keeps them", (t) => {
  const { targetDefaults } = targetHelpers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-target-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const load = (rates: object, env: Record<string, string>) => {
    const file = path.join(dir, `${Math.random()}.json`);
    fs.writeFileSync(file, JSON.stringify(mergeSettings(DEFAULTS, { infra: { rates } } as any)));
    const lines: string[] = [];
    const store = new SettingsStore({ file, defaults: targetDefaults(env) as any, target: env.FM_TARGET || "vm", log: (l: string) => lines.push(l) } as any);
    return { rates: store.get().infra.rates, lines, saved: JSON.parse(fs.readFileSync(file, "utf8")).infra.rates };
  };
  const zero = { vmPerHour: 0, egressGbPerHour: 0, egressPerGb: 0, diskIpPerMonth: 0 };
  const vmDefaults = { ...DEFAULTS.infra.rates };
  const reset = load(vmDefaults, { FM_TARGET: "home" });
  assert.deepEqual(reset.rates, zero);
  assert.deepEqual(reset.lines, ["settings: home target, default VM rates reset to 0"]);
  // The install that reported it had its rates set to 0 by hand: they load as they are, with nothing to say.
  const zeros = load(zero, { FM_TARGET: "home" });
  assert.deepEqual([zeros.rates, zeros.lines], [zero, []]);
  // A figure an admin really typed is kept.
  const typed = { ...vmDefaults, vmPerHour: 0.05 };
  assert.deepEqual(load(typed, { FM_TARGET: "home" }).rates, typed);
  // The VM keeps its defaults.
  const vm = load(vmDefaults, {});
  assert.deepEqual([vm.rates, vm.lines], [vmDefaults, []]);
});

test("C2: a day with no minutes on air gets no infra cost on either target, unless its month has entered figures", async () => {
  const { targetDefaults } = targetHelpers();
  const { s } = await storageWithCalls();
  await s.dailyStore().save({ date: "2026-10-10", brainOnMinutes: 60, brainOffMinutes: 0 } as any);
  const now = ar("2026-10-11T12:00:00");
  for (const env of [{}, { FM_TARGET: "home" }]) {
    const settings = mergeSettings(DEFAULTS, targetDefaults(env) as any);
    const c = (await s.costs({ from: "2026-10-09", to: "2026-10-11" }, settings, "api", now));
    const [d9, d10, d11] = c.days;
    assert.deepEqual([d9.infra_usd, d11.infra_usd], [0, 0], JSON.stringify(env));
    assert.deepEqual([d9.hours_on_air, d11.hours_on_air], [0, 0]);
    // A day on air keeps the estimate (0 on the home target's zero rates).
    assert.equal(d10.infra_usd, env.FM_TARGET ? 0 : Math.round((0.068 + 1.4 * 0.08 + 6 / 31) * 1e4) / 1e4);
  }
  // Entered figures for the month: every day keeps its share, on air or not.
  const entered = mergeSettings(DEFAULTS, { infra: { monthly: [{ month: "2026-10", vmUsd: 31, egressUsd: 62, diskIpUsd: 6.2 }] } } as any);
  const e = (await s.costs({ from: "2026-10-09", to: "2026-10-09" }, entered, "api", now));
  assert.deepEqual([e.days[0].infra_usd, e.days[0].infra_source, e.days[0].hours_on_air], [3.2, "entered", 0]);
});

test("C3: the cost per hour on air is null under 1 hour on air in the range, and the total over the hours from 1 hour", async () => {
  const { s, call } = await storageWithCalls();
  await call("2026-10-10T20:00:00"); // 0.1
  const settings = mergeSettings(DEFAULTS, { infra: { rates: { vmPerHour: 0, egressGbPerHour: 0, egressPerGb: 0, diskIpPerMonth: 0 } } } as any);
  const now = ar("2026-10-11T12:00:00");
  const report = async (minutes: number) => {
    await s.dailyStore().save({ date: "2026-10-10", brainOnMinutes: minutes, brainOffMinutes: 0 } as any);
    return (await s.costs({ from: "2026-10-01", to: "2026-10-11" }, settings, "api", now)) as any;
  };
  const few = await report(45);
  assert.deepEqual([few.hours_on_air, few.min_hours_for_rate, few.cost_per_hour_usd], [0.75, 1, null]);
  assert.equal((await report(0)).cost_per_hour_usd, null);
  const hour = await report(60);
  assert.deepEqual([hour.hours_on_air, hour.cost_per_hour_usd], [1, 0.1]);
  assert.equal((await report(240)).cost_per_hour_usd, 0.025);
});

test("C4: on the VM with no figures entered (no FM_TARGET), a day on air is estimated as before: hours × (0.068 + 1.4 × 0.08) + 6 / days in month", async () => {
  const { targetDefaults, targetFromEnv } = targetHelpers();
  const env = {};
  const settings = new SettingsStore({ defaults: targetDefaults(env) as any, target: targetFromEnv(env) } as any).get();
  assert.deepEqual(settings.infra.rates, { vmPerHour: 0.068, egressGbPerHour: 1.4, egressPerGb: 0.08, diskIpPerMonth: 6 });
  const { s } = await storageWithCalls();
  await s.dailyStore().save({ date: "2026-10-10", brainOnMinutes: 600, brainOffMinutes: 120 } as any);
  await s.dailyStore().save({ date: "2026-02-10", brainOnMinutes: 90, brainOffMinutes: 0 } as any);
  const day = async (date: string) => (await s.costs({ from: date, to: date }, settings, "api", ar("2026-10-11T12:00:00"))).days[0];
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  assert.deepEqual([(await day("2026-10-10")).infra_usd, (await day("2026-10-10")).infra_source], [r4(12 * (0.068 + 1.4 * 0.08) + 6 / 31), "estimated"]);
  assert.equal((await day("2026-02-10")).infra_usd, r4(1.5 * (0.068 + 1.4 * 0.08) + 6 / 28));
});

test("budget alerts at 80% and 100%, once per day or month; optional stop at the daily and the monthly budget", async () => {
  const { s, call } = await storageWithCalls();
  // A model without a price: the recorded cost counts.
  const spend = (iso: string, usd: number) => call(iso, { model: "test-model", costUsd: usd });
  const settings = mergeSettings(DEFAULTS, { budget: { dailyUsd: 2, monthlyUsd: 3, stopAtMonthly: true } } as any);
  const watch = new BudgetWatch(s);
  await spend("2026-10-10T10:00:00", 1);
  assert.deepEqual((await watch.check(settings, ar("2026-10-10T10:00:01"))), { stopUntil: null, tight: false, events: [] }); // 1 of 2 a day
  await spend("2026-10-10T11:00:00", 0.7);
  const tight = (await watch.check(settings, ar("2026-10-10T11:00:01"))); // 1.7 ≥ 1.6
  assert.deepEqual(tight.events, ["budget_daily_80"]);
  assert.equal(tight.tight, true); // rounds go back to the default interval
  assert.deepEqual((await watch.check(settings, ar("2026-10-10T11:00:02"))).events, []); // once
  await spend("2026-10-10T12:00:00", 0.5); // 2.2: daily 100% and the day's stop, monthly 2.2 of 3 (73%)
  const daily = (await watch.check(settings, ar("2026-10-10T12:00:01")));
  assert.deepEqual(daily.events, ["budget_daily_100", "budget_daily_stop"]);
  assert.equal(daily.stopUntil, ar("2026-10-11T00:00:00"));
  assert.equal((await watch.check(settings, ar("2026-10-10T12:00:02"))).stopUntil, ar("2026-10-11T00:00:00")); // the event once
  // Without the stop flag, the alerts only.
  assert.equal((await new BudgetWatch(s).check(mergeSettings(settings, { budget: { stopAtMonthly: false } } as any), ar("2026-10-10T12:00:03"))).stopUntil, null);
  await spend("2026-10-11T12:00:00", 1); // monthly 3.2: 80% and 100%, and the stop
  const r = (await watch.check(settings, ar("2026-10-11T12:00:01")));
  assert.deepEqual(r.events, ["budget_monthly_80", "budget_monthly_100", "budget_stop"]);
  assert.equal(r.stopUntil, ar("2026-11-01T00:00:00"));
  assert.equal((await s.security.page({ from: "2026-10-01", to: "2026-10-31", type: "budget_stop" }, ar("2026-10-11T13:00:00"))).total, 1);
  // Subscription calls never count against the budget.
  const sub = await storageWithCalls();
  await sub.call("2026-10-10T10:00:00", { billing: "subscription", model: "test-model", costUsd: 100 });
  assert.deepEqual((await new BudgetWatch(sub.s).check(settings, ar("2026-10-10T10:00:01"))).events, []);
  // Without a budget, nothing.
  const none = mergeSettings(DEFAULTS, { budget: { dailyUsd: 0, monthlyUsd: 0 } } as any);
  assert.deepEqual((await new BudgetWatch(s).check(none, ar("2026-10-11T12:00:02"))), { stopUntil: null, tight: false, events: [] });
});

test("the controller keeps every call with its engine and billing, and the stop turns Claude off with reason budget", async () => {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 5, model: "test-model", engine: "claude-code" as const };
  const brain = async (input: any) => ({
    ok: true as const, durationMs: 3, usage,
    decision: { round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music, screen: "ok", chat_reply: null },
  });
  const settings = new SettingsStore({ defaults: { budget: { monthlyUsd: 4, stopAtMonthly: true } } });
  const engine: EngineSettings = engineDefaults({}, "production");
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, settings, storage, engine: () => engine });
  try {
    chat.post("@a", "más olas");
    await controller.runner.runRound();
    await until(() => controller.brainStatus().reason === "budget");
    const [c] = (await storage.calls({ startMs: 0, endMs: Date.now() + 1 }));
    assert.deepEqual([c.kind, c.model, c.engine, c.billing, c.costUsd], ["round", "test-model", "claude-code", "api", 5]);
    assert.equal(controller.brainStatus().reason, "budget");
    assert.equal(controller.brainStatus().on, false);
  } finally {
    controller.close();
  }
});

// A controller on the default settings whose brain costs `costUsd` a call, on a mocked Date (no other timer).
async function onDefaults(costUsd: number, nowMs: number) {
  mock.timers.enable({ apis: ["Date"], now: nowMs });
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd, model: "test-model", engine: "api" as const };
  const calls: unknown[] = [];
  const brain = async (input: any) => {
    calls.push(input);
    return { ok: true as const, durationMs: 3, usage, decision: { round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music, screen: "ok", chat_reply: null } };
  };
  const settings = new SettingsStore({});
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, settings, storage, engine: () => engineDefaults({}, "production") });
  const close = () => {
    controller.close();
    mock.timers.reset();
  };
  return { storage, chat, calls, settings, controller, close };
}

test("C1: on the default settings the month's spend reaching the monthly budget stops Claude until the next month; the radio keeps going", async () => {
  const t = await onDefaults(30, ar("2026-10-20T12:00:00"));
  try {
    assert.equal(t.settings.get().budget.stopAtMonthly, true);
    assert.equal(t.controller.brainStatus().on, true);
    t.chat.post("@a", "más olas");
    await t.controller.runner.runRound(); // US$ 30 of 30
    await until(() => t.controller.brainStatus().reason === "budget");
    assert.equal(t.calls.length, 1);
    assert.deepEqual(t.controller.brainStatus(), { on: false, reason: "budget", until: ar("2026-11-01T00:00:00") });
    assert.equal((await t.storage.security.page({ from: "2026-10-01", to: "2026-10-31", type: "budget_stop" }, Date.now())).total, 1);
    // A later pass makes no call and still runs on its own.
    mock.timers.setTime(ar("2026-10-25T12:00:00"));
    t.chat.post("@b", "más olas");
    t.chat.post("@c", "qué lindo todo esto, che, ¿se puede pedir algo raro?");
    const pass = await t.controller.runner.runPass();
    assert.equal(pass.skipped, "brain-off");
    assert.equal(pass.accepted.length, 2);
    assert.equal(t.calls.length, 1);
    assert.equal(t.controller.brainStatus().reason, "budget");
  } finally {
    t.close();
  }
});

test("C2: on the default settings the day's spend reaching the daily budget turns Claude off for the rest of the day", async () => {
  // The watch: US$ 2 by default, a stop until the next Argentina midnight and its event once that day.
  const { s, call } = await storageWithCalls();
  const watch = new BudgetWatch(s);
  await call("2026-10-10T10:00:00", { model: "test-model", costUsd: 1.5 });
  assert.equal((await watch.check(DEFAULTS, ar("2026-10-10T10:00:01"))).stopUntil, null);
  await call("2026-10-10T18:00:00", { model: "test-model", costUsd: 0.5 });
  const r = (await watch.check(DEFAULTS, ar("2026-10-10T18:00:01")));
  assert.equal(r.stopUntil, ar("2026-10-11T00:00:00"));
  assert.deepEqual(r.events, ["budget_daily_80", "budget_daily_100", "budget_daily_stop"]);
  assert.equal((await s.security.page({ from: "2026-10-10", to: "2026-10-10", type: "budget_daily_stop" }, ar("2026-10-10T19:00:00"))).total, 1);
  // When both are spent, the later stop (the month's) wins.
  await call("2026-10-10T19:00:00", { model: "test-model", costUsd: 28 });
  assert.equal((await watch.check(DEFAULTS, ar("2026-10-10T19:00:01"))).stopUntil, ar("2026-11-01T00:00:00"));

  // Through the controller: Claude off with reason budget, and back on its own the next day.
  const t = await onDefaults(2, ar("2026-10-20T21:00:00"));
  try {
    t.chat.post("@a", "más olas");
    await t.controller.runner.runRound(); // US$ 2 of 2 today, 2 of 30 this month
    await until(() => t.controller.brainStatus().reason === "budget");
    assert.deepEqual(t.controller.brainStatus(), { on: false, reason: "budget", until: ar("2026-10-21T00:00:00") });
    t.chat.post("@b", "más olas");
    assert.equal((await t.controller.runner.runPass()).skipped, "brain-off");
    assert.equal(t.calls.length, 1);
    mock.timers.setTime(ar("2026-10-21T00:00:01"));
    t.settings.update({ onScreen: { greetings: true } }); // any change looks at Claude's status again, as the schedule's timer does
    assert.deepEqual(t.controller.brainStatus(), { on: true, reason: "always" });
  } finally {
    t.close();
  }
});

async function server(mode: "production" | "development") {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const settings = new SettingsStore({});
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode, settings, storage });
  const guard = createAdminGuard({ mode, storage, localUntil: Date.now() + 3_600_000 });
  const env = { ANTHROPIC_API_KEY: "sk-ant-x" };
  let engine = engineDefaults({}, mode);
  const access = mode === "development" ? { get: () => engine, set: (next: EngineSettings) => (engine = next) } : { get: () => engine };
  const control = startControlServer({ mode, port: 0, scenePort: 1, wsPort: 0, controller, usage: new UsageLog({}), storage, guard, env, engine: access });
  await new Promise((r) => control.server.once("listening", r));
  const port = (control.server.address() as { port: number }).port;
  const call = (method: string, p: string, body?: unknown) =>
    new Promise<{ status: number; body: any }>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path: p, method, headers: { "content-type": "application/json" } }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: text ? (text.startsWith("{") ? JSON.parse(text) : text) : null }));
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  return { storage, settings, engine: () => engine, call, close: () => (control.close(), controller.close()) };
}

test("account API: the engine settings' billing, which credentials are present (never their values), switched with confirmation, audited", async () => {
  const dev = await server("development");
  try {
    const a = await dev.call("GET", "/api/account");
    assert.deepEqual(a.body, {
      billing: "subscription",
      engine: "claude-code",
      allowed: ["api", "subscription"],
      credentials: { subscription: { present: false, name: "CLAUDE_CODE_OAUTH_TOKEN" }, api: { present: true, name: "ANTHROPIC_API_KEY" } },
    });
    assert.ok(!JSON.stringify(a.body).includes("sk-ant-x"));
    assert.equal((await dev.call("POST", "/api/account", { billing: "api" })).status, 400); // no confirm
    assert.equal((await dev.call("POST", "/api/account", { billing: "openai", confirm: true })).status, 400);
    const switched = await dev.call("POST", "/api/account", { billing: "api", confirm: true });
    assert.equal(switched.status, 200);
    assert.equal(switched.body.billing, "api");
    assert.equal(dev.engine().billing, "api");
    assert.deepEqual((await dev.storage.auditPage({ action: "account.update" })).items[0].details, { billing: "api", previous: "subscription" });
  } finally {
    dev.close();
  }
  const prod = await server("production");
  try {
    assert.deepEqual((await prod.call("GET", "/api/account")).body.allowed, ["api"]);
    const refused = await prod.call("POST", "/api/account", { billing: "subscription", confirm: true });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /subscription/);
    assert.equal(prod.engine().billing, "api");
    assert.equal((await prod.storage.auditPage({ action: "account.refused" })).total, 1);
  } finally {
    prod.close();
  }
});

test("costs API and budgets: GET /api/costs (+ CSV), POST /api/costs/budgets", async () => {
  const dev = await server("development");
  try {
    const c = await dev.call("GET", "/api/costs");
    assert.deepEqual(Object.keys(c.body).sort(), ["billing", "budgets", "cost_per_hour_usd", "days", "from", "hours_on_air", "min_hours_for_rate", "month_to_date_usd", "projected_month_usd", "to"]);
    assert.equal(c.body.billing, "subscription");
    const b = await dev.call("POST", "/api/costs/budgets", { daily_usd: 1.5, monthly_usd: 40, stop_brain_at_budget: true });
    assert.deepEqual(b.body, { daily_usd: 1.5, monthly_usd: 40, stop_brain_at_budget: true });
    assert.deepEqual(dev.settings.get().budget, { dailyUsd: 1.5, monthlyUsd: 40, stopAtMonthly: true });
    assert.equal((await dev.storage.auditPage({ action: "costs.budgets" })).total, 1);
    assert.equal((await dev.call("POST", "/api/costs/budgets", { monthly_usd: -1 })).status, 400);
    const csv = await dev.call("GET", "/api/costs.csv");
    assert.equal(csv.status, 200);
    assert.ok(String(csv.body).includes("fecha,claude_rondas_usd"));
  } finally {
    dev.close();
  }
});

// A networked database can fail a write or a read (#594): the hard caps never fail open.
test("a call whose write failed still counts against the budget from memory, and its retry writes it once", async () => {
  const { s } = await storageWithCalls();
  const watch = new BudgetWatch(s);
  const at = ar("2026-10-10T10:00:00");
  const call = {
    at, kind: "round" as const, model: "test-model", engine: "api" as const, billing: "api" as const, durationMs: 5,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 2, ok: true, usageLimit: false,
  };
  watch.hold(call);
  assert.equal(watch.unwritten, 1);
  assert.equal((await watch.check(DEFAULTS, at + 1000)).stopUntil, ar("2026-10-11T00:00:00")); // US$ 2 of 2, none in the records
  assert.deepEqual(await watch.spent(at + 1000), { todayUsd: 2, monthUsd: 2 });
  await watch.retry();
  assert.equal(watch.unwritten, 0);
  assert.equal((await s.calls({ startMs: 0, endMs: at + 1000 })).length, 1);
  assert.deepEqual(await watch.spent(at + 1000), { todayUsd: 2, monthUsd: 2 }); // counted once, not from memory and the records
  // A retry that fails again keeps the call in memory.
  watch.hold({ ...call, at: at + 1 });
  const write = s.recordCall;
  (s as any).recordCall = async () => { throw new Error("database down"); };
  await assert.rejects(watch.retry());
  assert.equal(watch.unwritten, 1);
  (s as any).recordCall = write;
});

test("a budget read while a held call's retry is writing it counts the call once", async () => {
  const { s } = await storageWithCalls();
  const watch = new BudgetWatch(s);
  const at = ar("2026-10-10T10:00:00");
  watch.hold({
    at, kind: "round", model: "test-model", engine: "api", billing: "api", durationMs: 5,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 2, ok: true, usageLimit: false,
  });
  // The row is in the records but the retry has not yet taken it out of memory.
  const write = s.recordCall.bind(s);
  let written!: () => void;
  let release!: () => void;
  const inRecords = new Promise<void>((r) => (written = r));
  const gate = new Promise<void>((r) => (release = r));
  (s as any).recordCall = async (c: any) => { await write(c); written(); await gate; };
  const retrying = watch.retry();
  await inRecords;
  const spending = watch.spent(at + 1000);
  release();
  assert.deepEqual(await spending, { todayUsd: 2, monthUsd: 2 });
  await retrying;
  assert.equal(watch.unwritten, 0);
  (s as any).recordCall = write;
});

test("a held call whose insert committed while the client saw a timeout is counted and written once", async () => {
  const { s } = await storageWithCalls();
  const watch = new BudgetWatch(s);
  const at = ar("2026-10-10T10:00:00");
  const call = {
    at, kind: "round" as const, model: "test-model", engine: "api" as const, billing: "api" as const, durationMs: 5,
    inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 1.5, ok: true, usageLimit: false,
  };
  // The insert commits, then the client hears a timeout: the call is held although it is in the records.
  await s.recordCall(call);
  watch.hold(call);
  assert.deepEqual(await watch.spent(at + 1000), { todayUsd: 1.5, monthUsd: 1.5 }); // once, not from the records and memory
  await watch.retry();
  assert.equal(watch.unwritten, 0);
  assert.equal((await s.calls({ startMs: 0, endMs: at + 1000 })).length, 1, "the retry wrote the call a second time");
  // Another call at the same time, but different, is still written.
  watch.hold({ ...call, outputTokens: 3 });
  await watch.retry();
  assert.equal((await s.calls({ startMs: 0, endMs: at + 1000 })).length, 2);
});

async function failingController(costUsd: number, broken: "write" | "read") {
  const storage = await openTestStorage();
  const chat = new SimulatedChat();
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd, model: "test-model", engine: "api" as const };
  const calls: unknown[] = [];
  const brain = async (input: any) => {
    calls.push(input);
    return { ok: true as const, durationMs: 3, usage, decision: { round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music, screen: "ok", chat_reply: null } };
  };
  const lines: string[] = [];
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: (l) => lines.push(l), settings: new SettingsStore({}), storage, engine: () => engineDefaults({}, "production") });
  if (broken === "write") (storage as any).recordCall = async () => { throw new Error("database down"); };
  else (storage as any).calls = async () => { throw new Error("database down"); };
  return { storage, chat, calls, controller, lines };
}

test("a failed write of a call still trips the daily cap: Claude off with reason budget", async () => {
  const t = await failingController(2, "write");
  try {
    t.chat.post("@a", "más olas");
    await t.controller.runner.runRound(); // US$ 2 of 2, never written
    await until(() => t.controller.brainStatus().reason === "budget");
    assert.equal(t.controller.brainStatus().reason, "budget");
    assert.equal(t.controller.brainStatus().on, false);
    assert.ok(t.lines.some((l) => l.includes('"records_failed":"call"')));
  } finally {
    t.controller.close();
  }
});

test("a spend that cannot be read turns Claude off with reason budget until it reads again", async () => {
  const t = await failingController(0.01, "read");
  try {
    t.chat.post("@a", "más olas");
    await t.controller.runner.runRound();
    await until(() => t.controller.brainStatus().reason === "budget");
    const status = t.controller.brainStatus();
    assert.equal(status.reason, "budget");
    assert.ok(status.until! > Date.now());
    assert.ok(t.lines.some((l) => l.includes('"records_failed":"budget"')));
  } finally {
    t.controller.close();
  }
});
