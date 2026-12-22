// Every user-facing flow has its E2E (#459): the control center's routes and controls, the scene's overlay and the
// public site's tabs, live numbers and live panels, read from the sources, are each listed in e2e/flows.json with the E2E tests that
// drive them in a real browser, or in e2e/flows-missing.json, the baseline that only shrinks.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareFlows, htmlControls, repoInventory, repoTitles, scriptControls, testTitles, titleMatches, unique, type FlowsFile, type MissingFile } from "./helpers/flows-inventory.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const flows = (): FlowsFile => readJson("e2e/flows.json");
const missing = (): MissingFile => readJson("e2e/flows-missing.json");

test("C1: every route, control, overlay element and site panel has an entry in flows.json or flows-missing.json", () => {
  const inventory = repoInventory(ROOT);
  const kinds = new Set(inventory.map((f) => f.key.split(":")[0]));
  assert.deepEqual([...kinds].sort(), ["control", "overlay", "route", "site"], "the inventory finds every kind of flow");
  for (const key of ["route:#/moderacion", "route:#/pantalla", "control:moderation-save", "control:menu-toggle", "overlay:#strip-text", "site:#tab-music", "site:#stat-vote"]) {
    assert.ok(inventory.some((f) => f.key === key), `the inventory finds ${key}`);
  }
  const problems = compareFlows(inventory, flows(), missing(), repoTitles(ROOT));
  assert.deepEqual(problems, []);
});

test("C1: the two files are disjoint, sorted and point at this issue", () => {
  const covered = Object.keys(flows().flows);
  const baseline = missing().missing;
  assert.equal(new Set(baseline).size, baseline.length, "no key twice in the baseline");
  assert.deepEqual(baseline, [...baseline].sort(), "the baseline is sorted");
  assert.deepEqual(covered, [...covered].sort(), "flows.json's keys are sorted");
  assert.match(missing().issue ?? "", /\/issues\/459$/);
});

// The real inventory with admin/index.html or a script swapped for a changed copy.
function withPage(index: string, scripts: Record<string, string> = {}) {
  const inventory = repoInventory(ROOT).filter((f) => !f.where.startsWith("index.html#") && !Object.keys(scripts).some((s) => f.where.startsWith(`${s}:`)));
  inventory.push(...htmlControls(index, "index.html"));
  for (const [file, source] of Object.entries(scripts)) inventory.push(...scriptControls(source, file));
  return compareFlows(unique(inventory), flows(), missing(), repoTitles(ROOT));
}
const INDEX = () => readFileSync(join(ROOT, "admin/index.html"), "utf8");

test("C2: a new button with no entry on an Administración page fails and names the button and its page", () => {
  const page = INDEX().replace('<button id="moderation-save"', '<button class="btn danger" type="button">Borrar todo</button>\n          <button id="moderation-save"');
  const problems = withPage(page);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /no E2E: control:index\.html#chat:"Borrar todo" \(in index\.html#chat\)/);
});

test("C2: a new button with an id or a data hook is named by it", () => {
  const page = INDEX().replace('<button id="moderation-save"', '<button id="moderation-purge" type="button">Vaciar</button><button data-purge="all" type="button">Vaciar todo</button><button id="moderation-save"');
  const problems = withPage(page);
  assert.ok(problems.some((p) => p.startsWith("no E2E: control:moderation-purge (in index.html#chat)")), problems.join("\n"));
  assert.ok(problems.some((p) => p.startsWith("no E2E: control:index.html#chat:[data-purge=all]")), problems.join("\n"));
});

test("C2: a button a script builds with no entry fails and names it, with its file and function", () => {
  const admin = readFileSync(join(ROOT, "admin/admin.js"), "utf8");
  const changed = admin.replace("function renderPedidos(", 'function purgeAll(host) {\n    host.append(ui.button("Vaciar los pedidos", () => {}));\n  }\n  function renderPedidos(');
  const problems = withPage(INDEX(), { "admin.js": changed });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /no E2E: control:admin\.js:purgeAll:"Vaciar los pedidos"/);
});

test("C3: an entry naming a test title not found in e2e/ fails and names the entry and the title", () => {
  const changed = flows();
  changed.flows["control:moderation-save"] = ["Moderación: saving the blocked words keeps them"];
  const baseline = missing();
  baseline.missing = baseline.missing.filter((k) => k !== "control:moderation-save");
  const problems = compareFlows(repoInventory(ROOT), changed, baseline, repoTitles(ROOT));
  assert.deepEqual(problems, ['flows.json: control:moderation-save names a test title not found in e2e/: "Moderación: saving the blocked words keeps them"']);
});

test("C3: a template title matches its concrete expansions, and nothing else", () => {
  const titles = testTitles('test(`C5: at ${width} px, every tab`, () => {});\ntest("plain \\"one\\"", () => {});\ntest.fixme("not yet", () => {});');
  assert.deepEqual(titles, ["C5: at ${width} px, every tab", 'plain "one"']);
  assert.ok(titleMatches("C5: at 360 px, every tab", titles));
  assert.ok(titleMatches("C5: at ${width} px, every tab", titles));
  assert.ok(!titleMatches("C5: at 360 px, one tab", titles));
  assert.ok(!titleMatches("not yet", titles), "a test.fixme covers nothing");
  const changed = flows();
  changed.flows["route:#/inicio"] = [];
  assert.deepEqual(compareFlows(repoInventory(ROOT), changed, missing(), repoTitles(ROOT)), ["flows.json: route:#/inicio names no test title"]);
});

test("C4: a baseline flow an E2E now covers fails until it is removed from flows-missing.json", () => {
  const changed = flows();
  changed.flows["control:bench-max"] = ["Mensajes en pantalla: an admin edits a message and the scene shows it, then restores the defaults"];
  const baseline = missing();
  assert.ok(baseline.missing.includes("control:bench-max"), "the fixture starts in the baseline");
  const problems = compareFlows(repoInventory(ROOT), changed, baseline, repoTitles(ROOT));
  assert.deepEqual(problems, ["flows-missing.json: control:bench-max is covered in e2e/flows.json: remove it from the baseline"]);
  baseline.missing = baseline.missing.filter((k) => k !== "control:bench-max");
  assert.deepEqual(compareFlows(repoInventory(ROOT), changed, baseline, repoTitles(ROOT)), []);
});

test("C4: an entry the sources no longer have fails in either file, so both stay true", () => {
  const changed = flows();
  changed.flows["control:gone-button"] = ["production refuses the development operations"];
  const baseline = missing();
  baseline.missing = [...baseline.missing, "control:old-toggle"];
  assert.deepEqual(compareFlows(repoInventory(ROOT), changed, baseline, repoTitles(ROOT)), [
    "flows.json: control:gone-button is not in the sources any more: remove it",
    "flows-missing.json: control:old-toggle is not in the sources any more: remove it from the baseline",
  ]);
});

test("C5: AGENTS.md's Way of working says a user-facing change carries its E2E in a real browser, and jsdom alone does not count", () => {
  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  const start = agents.indexOf("## Way of working");
  assert.ok(start >= 0, "AGENTS.md has a Way of working section");
  const next = agents.indexOf("\n## ", start + 1);
  const section = agents.slice(start, next < 0 ? undefined : next);
  const rule = section.split("\n").find((l) => l.includes("e2e/flows.json"));
  assert.ok(rule, "a bullet names e2e/flows.json");
  assert.match(rule!, /every user-facing change carries the E2E that drives it in a real browser/i);
  assert.match(rule!, /jsdom test alone does not count for UI/i);
  assert.match(rule!, /review checks it/i);
  assert.match(rule!, /e2e\/flows-missing\.json` only shrinks/);
});

test("C4 (#592): the control center's flows are read from admin/, and every one in flows.json still has its E2E", () => {
  const inventory = repoInventory(ROOT);
  const routes = inventory.filter((f) => f.key.startsWith("route:"));
  assert.ok(routes.length > 0, "the inventory finds the control center's routes");
  assert.ok(routes.every((f) => f.where.startsWith("admin/")), "every route is read from admin/");
  assert.ok(inventory.some((f) => f.where.startsWith("admin/index.html")), "the page is admin/index.html");
  const found = new Set(inventory.map((f) => f.key));
  const titles = repoTitles(ROOT);
  for (const [key, list] of Object.entries(flows().flows)) {
    assert.ok(found.has(key), `${key} is still in the sources`);
    for (const title of list) assert.ok(titleMatches(title, titles), `${key}: "${title}" is an E2E in e2e/`);
  }
});
