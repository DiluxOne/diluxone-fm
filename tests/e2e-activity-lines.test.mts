// How the e2e suite finds a line in the Laboratorio's Actividad (#646): the list shows its latest 6 rows and folds
// consecutive lines of one kind into a summary ("Pasaron varias personas ×2"), so a line that did arrive may no
// longer be there with its own words. The rows here are built with the list's own grouping (scene/group-log.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { groupLog, format } = createRequire(import.meta.url)("../scene/group-log.js");

const load = async () => (await import("../e2e/helpers/activity-lines.mts").catch(() => null)) as typeof import("../e2e/helpers/activity-lines.mts") | null;

type Line = { kind: string; text: string };
// The rows as admin/lab.js paints them and e2e/helpers/lab.ts reads them: the time and the text, then the tooltip
// (the text and, in a folded row, the newest line it holds). The time is the row's newest line's.
const rows = (lines: Line[]): string[] =>
  groupLog(lines.map((l, i) => ({ ...l, at: i, line: l.text })), 40, { exact: ["visit"] })
    .slice(0, 6)
    .map((g: any) => `22:10:${String(g.at).padStart(2, "0")}${format(g)}\n${format(g)}${g.line === format(g) ? "" : `\n${g.line}`}`);

const walker: Line = { kind: "person", text: "Pasa alguien caminando →" };
const jogger: Line = { kind: "person", text: "← Pasa alguien corriendo" };
const gulls: Line = { kind: "birds", text: "Aterrizan gaviotas" };
const plovers: Line = { kind: "birds", text: "Llegan chorlitos a la orilla" };
const WANTED = /Pasa alguien caminando/;

test("C5: a line asked for is found alone, repeated, or as the newest of its folded row", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/activity-lines.mts finds a line in the list");
  for (const lines of [[walker, gulls], [walker, walker], [jogger, walker]]) {
    const list = rows(lines);
    assert.match(helper.findActivity(list, WANTED) ?? "none", WANTED, list.join(" | "));
  }
});

test("C5: a line folded into its kind's summary is found by its kind", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/activity-lines.mts finds a line in the list");
  const before = rows([gulls]);
  const list = rows([gulls, walker, jogger]);
  assert.ok(!list.some((row) => WANTED.test(row)), "the list no longer says the line itself");
  assert.match(helper.findActivity(list, WANTED, { kind: "person", before }) ?? "none", /Pasaron varias personas ×2/);
  assert.equal(helper.findActivity(list, WANTED), undefined, "with no kind, only the line itself counts");
});

test("C5: with neither the line nor its summary nothing is found, whatever else the list says", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/activity-lines.mts finds a line in the list");
  assert.equal(helper.findActivity([], WANTED, { kind: "person", before: [] }), undefined);
  // Another kind's line and summary, and another line of the same kind on its own.
  assert.equal(helper.findActivity(rows([gulls, plovers]), WANTED, { kind: "person", before: [] }), undefined);
  assert.equal(helper.findActivity(rows([gulls, jogger]), WANTED, { kind: "person", before: [] }), undefined);
  // A kind with no summary of its own is only its line.
  assert.equal(helper.findActivity(rows([walker, jogger]), WANTED, { kind: "clear", before: [] }), undefined);
  assert.equal(helper.findActivity(rows([walker, jogger]), WANTED, { kind: "toString", before: [] }), undefined);
});

test("C5: a summary that was there before the click never stands in for the line, and one that grew does", async () => {
  const helper = await load();
  assert.ok(helper, "e2e/helpers/activity-lines.mts finds a line in the list");
  const earlier = [jogger, { ...jogger, text: "Pasa alguien con el mate →" }];
  const before = rows(earlier);
  assert.equal(helper.findActivity(before, WANTED, { kind: "person", before }), undefined);
  assert.equal(helper.findActivity(rows([...earlier, gulls]), WANTED, { kind: "person", before }), undefined, "still the same row, lower down");
  assert.match(helper.findActivity(rows([...earlier, walker, jogger]), WANTED, { kind: "person", before }) ?? "none", /Pasaron varias personas ×4/);
});
