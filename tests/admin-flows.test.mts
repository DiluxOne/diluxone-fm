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

// The settings each page saves (C2), through its own controls, in e2e/admin-settings.spec.ts.
export const SETTINGS_CONTROLS = [
  ...["ret-rounds", "ret-security", "ret-audit", "retention-save", "review-enabled", "review-days", "review-save", "review-export"],
  ...["greetings", "kind", "dedications"].map((s) => `index.html#pantalla:[data-screen=${s}]`),
  "screen-messages.js:card:[data-field=enabled]",
  "brain-enabled",
  ...[["on", 1], ["on", 3], ["off", 1], ["off", 8]].map(([on, h]) => `index.html#claude:[data-override=${on}][data-hours=${h}]`),
  ...["override-clear", "window-add", "admin.js:windowRow:button", 'admin.js:windowRow:"Desde"', "admin.js:windowRow:input", 'admin.js:windowRow:"Quitar"', "schedule-enabled", "schedule-save"],
  ...["block-minutes", "pass-minutes", "close-minutes", "replies-per-day"],
  ...["creativity", "repetition", "complexity", "model", "repertoire-mode", "repertoire-share", "repertoire-min-rating", "repertoire-window", "save"].map((k) => `admin-music-${k}`),
  ...["sampleRate", "reverb", "oversample", "shaperPoints", "plucked", "maxPolyphony", "save", "defaults"].map((k) => `admin-audio-${k}`),
  "index.html#claude:[data-billing=api]",
  "index.html#claude:[data-billing=subscription]",
  ...["budget-daily", "budget-monthly", "budget-stop", "budget-save"],
].map((k) => `control:${k}`);

test("C2: every setting of Configuración, En pantalla, Mensajes en pantalla, Claude and Costos is saved by e2e/admin-settings.spec.ts", () => {
  assert.equal(SETTINGS_CONTROLS.length, 52);
  assert.deepEqual(problems(SETTINGS_CONTROLS, "admin-settings.spec.ts", /^C2: /), []);
});

// The fields that take typed input (numbers, times, texts) on those pages (C3; checkboxes, selects and switches are
// out): each one names a title of e2e/admin-settings.spec.ts that types a bad value and sees it refused.
export const TYPED_FIELDS = [
  ...["ret-rounds", "ret-security", "ret-audit", "review-days"],
  ...["sm-${item.id}-text", "screen-messages.js:timeField:[data-field]"],
  ...["replies-per-day", 'admin.js:windowRow:"Desde"', "admin.js:windowRow:input", "admin-music-repertoire-share", "admin-music-repertoire-min-rating", "admin-music-repertoire-window", "admin-audio-maxPolyphony"],
  ...["budget-daily", "budget-monthly"],
].map((k) => `control:${k}`);

test("C3: every typed field of those pages has a refused bad value in e2e/admin-settings.spec.ts", () => {
  assert.equal(TYPED_FIELDS.length, 15);
  assert.deepEqual(problems(TYPED_FIELDS, "admin-settings.spec.ts", /^C3: .*refuses/), []);
});

// Moderación (C4): the strike list's "Bloquear canal", the blocked channels' "Renovar 30 días" and "Desbloquear", and
// the blocked names and words, in e2e/admin-moderation.spec.ts.
export const MODERATION_CONTROLS = ["admin.js:tableButton:button", "moderation-save", "blocked-authors", "blocked-words"].map((k) => `control:${k}`);

test("C4: Moderación's block and unblock, strike list and blocked names and words are driven by e2e/admin-moderation.spec.ts", () => {
  assert.deepEqual(problems(["route:#/moderacion", ...MODERATION_CONTROLS], "admin-moderation.spec.ts", /^C4: /), []);
});

// Claude off (C5): the switch, the schedule (a window added, edited and the other removed) and an exception, then
// back on, in e2e/admin-claude.spec.ts.
export const CLAUDE_OFF_CONTROLS = [
  ...["brain-enabled", "window-add", 'admin.js:windowRow:"Quitar"', 'admin.js:windowRow:"Desde"', "admin.js:windowRow:input", "schedule-enabled", "schedule-save"],
  ...["index.html#claude:[data-override=off][data-hours=1]", "override-clear"],
].map((k) => `control:${k}`);

test("C5: switching Claude off by hand, by schedule and by an exception, and on again, is driven by e2e/admin-claude.spec.ts", () => {
  assert.deepEqual(problems(["route:#/claude", ...CLAUDE_OFF_CONTROLS], "admin-claude.spec.ts", /^C5: /), []);
});

// The tables (C6, as narrowed on the issue): the date filter of Registros, Seguridad, Resumen, Pedidos sin cubrir and
// Costos, the next and previous page where the table pages, the CSV export where the page has one, and the other
// filters, the drawer, the backlog and "Lo entendió mal", in e2e/admin-tables.spec.ts.
export const TABLE_CONTROLS = [
  ...["rnd-from", "rnd-to", 'index.html#registros:"Filtrar"', "rnd-q", "rnd-outcome", 'ui.js:table:"Anterior"', 'ui.js:drawer:"Cerrar"'],
  ...["sec-from", "sec-to", "sec-apply", "sec-q", "sec-type", "sec-severity", "security-csv"],
  ...["stats-from", "stats-to", "stats-csv"],
  ...["ped-from", "ped-to", 'index.html#pedidos:"Filtrar"', "pedidos-csv", "admin.js:renderPedidos:button", "admin.js:renderPedidos:select"],
  ...["costs-from", "costs-to", "costs-group", "costs-csv"],
  ...["admin.js:readingsList:button", "admin.js:reviewForm:button", "admin.js:reviewForm:input", "admin.js:reviewForm:select", "admin.js:loadReviews:button"],
].map((k) => `control:${k}`);

test("C6: every table's date filter, pager and CSV export is driven by e2e/admin-tables.spec.ts", () => {
  const routes = ["registros", "seguridad", "resumen", "pedidos", "costos"].map((r) => `route:#/${r}`);
  assert.deepEqual(problems([...routes, ...TABLE_CONTROLS], "admin-tables.spec.ts", /^C6: /), []);
});
