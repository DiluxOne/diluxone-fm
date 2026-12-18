// Every Administración page and control has its E2E in a real browser, in production (#460): each route of
// Administración and each control this issue covers is listed in e2e/flows.json with a title of the admin spec
// that drives it (e2e/admin-*.spec.ts), and none of them is left in the baseline, e2e/flows-missing.json.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { testTitles, titleMatches, type FlowsFile, type MissingFile } from "./helpers/flows-inventory.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const flows = (): FlowsFile => readJson("e2e/flows.json");
const missing = (): MissingFile => readJson("e2e/flows-missing.json");

// The runnable test titles of one admin spec; none when it does not exist yet.
function titlesOf(spec: string): string[] {
  const file = join(ROOT, "e2e", spec);
  return existsSync(file) ? testTitles(readFileSync(file, "utf8")) : [];
}

// Every key is out of the baseline, listed in flows.json, and names at least one title of `spec` (optionally one
// whose title matches `about`); one line per problem.
function problems(keys: string[], spec: string, about?: RegExp): string[] {
  const out: string[] = [];
  const titles = titlesOf(spec);
  if (!titles.length) out.push(`e2e/${spec} has no runnable test`);
  const covered = flows().flows;
  const baseline = new Set(missing().missing);
  for (const key of keys) {
    if (baseline.has(key)) out.push(`${key} is still in e2e/flows-missing.json`);
    const named = covered[key] ?? [];
    if (!named.length) {
      out.push(`${key} is not in e2e/flows.json`);
      continue;
    }
    const mine = named.filter((t) => titleMatches(t, titles));
    if (!mine.length) out.push(`${key} names no title of e2e/${spec}`);
    else if (about && !mine.some((t) => about.test(t))) out.push(`${key} names no title of e2e/${spec} matching ${about}`);
  }
  return out;
}

export const ADMIN_ROUTES = ["inicio", "monitor", "claude", "pantalla", "mensajes", "moderacion", "pedidos", "escucha", "seguridad", "registros", "resumen", "costos", "configuracion"].map((r) => `route:#/${r}`);

test("C1: every Administración route is opened by e2e/admin-pages.spec.ts, with Inicio's preview and the track rating", () => {
  assert.equal(ADMIN_ROUTES.length, 13);
  const baseline = missing().missing;
  assert.deepEqual(baseline.filter((k) => k.startsWith("route:") && k !== "route:#/laboratorio"), [], "no Administración route in the baseline");
  const keys = [...ADMIN_ROUTES, "control:admin.js:renderPreview:button", "control:listening.js:rateGroup:[data-rating]"];
  assert.deepEqual(problems(keys, "admin-pages.spec.ts"), []);
});
