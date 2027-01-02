// The backoffice's Costos and Cuenta routes (shapes in docs/SPEC.md 4.8): what the radio costs, Claude's budgets,
// and how Claude is paid (the engine settings' billing, controller/engine-settings.ts) with which credentials are
// present (names only, never values).
import type http from "node:http";
import type { AdminGuard, AdminIdentity } from "./admin-guard.ts";
import { validateEngineSettings, type Billing, type EngineSettings } from "./engine-settings.ts";
import type { Mode } from "./mode.ts";
import { toCsv } from "./security.ts";
import { STALE_SETTINGS, StaleRevision, type SettingsStore } from "./settings.ts";
import type { Storage } from "./storage.ts";

// The engine settings: read everywhere; changed live only where they can be (development).
export type EngineAccess = { get(): EngineSettings; set?(settings: EngineSettings): void };

export type CostsContext = {
  mode: Mode;
  store: SettingsStore;
  storage: Storage;
  engine: EngineAccess;
  env: Record<string, string | undefined>;
  // The admin's process (#598) holds no Claude credential: what the station said of its own, or null while it is not
  // connected (then nobody knows). Without it, `env` is looked at.
  credentials?: () => Record<Billing, boolean> | null;
  guard?: AdminGuard;
  who: AdminIdentity;
  readBody: () => Promise<Record<string, any>>;
};

// The routes this module audits itself (with details), so the control server's generic audit skips them.
export const COSTS_ROUTES = new Set(["POST /api/costs/budgets", "POST /api/account"]);

const CREDENTIAL: Record<Billing, string> = { subscription: "CLAUDE_CODE_OAUTH_TOKEN", api: "ANTHROPIC_API_KEY" };

function account(ctx: CostsContext) {
  const said = ctx.credentials ? ctx.credentials() : undefined;
  const present = (billing: Billing) => ({ present: said === undefined ? Boolean(ctx.env[CREDENTIAL[billing]]) : (said?.[billing] ?? null), name: CREDENTIAL[billing] });
  const e = ctx.engine.get();
  return {
    billing: e.billing,
    engine: e.engine,
    allowed: ctx.mode === "production" || e.engine === "api" ? (["api"] as Billing[]) : (["api", "subscription"] as Billing[]),
    credentials: { subscription: present("subscription"), api: present("api") },
  };
}

const budgets = (ctx: CostsContext) => {
  const b = ctx.store.get().budget;
  return { daily_usd: b.dailyUsd, monthly_usd: b.monthlyUsd, stop_brain_at_budget: b.stopAtMonthly };
};

// Returns true when it answered the request.
export async function handleCosts(route: string, url: URL, res: http.ServerResponse, ctx: CostsContext): Promise<boolean> {
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(data));
  const q = Object.fromEntries(url.searchParams) as Record<string, string>;
  try {
    switch (route) {
      case "GET /api/costs":
        json(200, await ctx.storage.costs(q, ctx.store.get(), ctx.engine.get().billing));
        return true;

      case "GET /api/costs.csv": {
        const c = await ctx.storage.costs(q, ctx.store.get(), ctx.engine.get().billing);
        const rows = c.days.map((d) => [
          d.date, d.claude.rounds_usd, d.claude.composer_usd, d.claude.equivalent_usd, d.claude.limit_warnings,
          d.claude.tokens.in, d.claude.tokens.out, d.claude.tokens.cache_read, d.claude.tokens.cache_write,
          d.infra_usd, d.infra_source, d.hours_on_air, d.total_usd,
        ]);
        const header = ["fecha", "claude_rondas_usd", "claude_compositor_usd", "claude_equivalente_api_usd", "avisos_de_limite", "tokens_entrada", "tokens_salida", "tokens_cache_lectura", "tokens_cache_escritura", "infra_usd", "infra_origen", "horas_al_aire", "total_usd"];
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="diluxone-fm-costos-${c.from}-a-${c.to}.csv"`, "cache-control": "no-store" });
        res.end(`﻿${toCsv([header, ...rows])}`);
        return true;
      }

      case "POST /api/costs/budgets": {
        const body = await ctx.readBody();
        const patch: Record<string, unknown> = {};
        if (body.daily_usd !== undefined) patch.dailyUsd = body.daily_usd;
        if (body.monthly_usd !== undefined) patch.monthlyUsd = body.monthly_usd;
        if (body.stop_brain_at_budget !== undefined) patch.stopAtMonthly = body.stop_brain_at_budget;
        try {
          await ctx.store.save({ budget: patch }, { by: ctx.who.actor });
        } catch (err) {
          // Another save got there first (#598: the admin and the station both write the settings), or the database is down.
          if (err instanceof StaleRevision) return json(409, { error: STALE_SETTINGS, rev: ctx.store.rev() }), true;
          if (!(err instanceof RangeError)) return json(503, { error: "No se pudieron guardar los ajustes. Probá de nuevo en un rato." }), true;
          json(400, { error: (err as Error).message });
          return true;
        }
        await ctx.guard?.audit(ctx.who, "costs.budgets", { details: { changed: patch } });
        json(200, budgets(ctx));
        return true;
      }

      case "GET /api/account":
        json(200, account(ctx));
        return true;

      case "POST /api/account": {
        const body = await ctx.readBody();
        if (body.confirm !== true) {
          json(400, { error: "confirm: true is required to change the account mode" });
          return true;
        }
        const previous = ctx.engine.get();
        const checked = validateEngineSettings({ billing: body.billing }, previous, ctx.mode);
        if (!checked.ok) {
          // The subscription in production, above all: refused and on the record.
          await ctx.guard?.audit(ctx.who, "account.refused", { details: { billing: String(body.billing).slice(0, 40), reason: checked.errors.join("; ") } });
          json(400, { error: checked.errors.join("; ") });
          return true;
        }
        if (checked.settings.billing !== previous.billing) {
          if (!ctx.engine.set) {
            json(400, { error: "the engine settings are fixed here (FM_BRAIN_ENGINE, FM_BRAIN_BILLING)" });
            return true;
          }
          // Applies on the next call: the brain and the composer read the engine settings on every call.
          ctx.engine.set(checked.settings);
          await ctx.guard?.audit(ctx.who, "account.update", { details: { billing: checked.settings.billing, previous: previous.billing } });
        }
        json(200, account(ctx));
        return true;
      }
    }
  } catch (err) {
    if (err instanceof RangeError) {
      json(400, { error: err.message });
      return true;
    }
    throw err;
  }
  return false;
}
