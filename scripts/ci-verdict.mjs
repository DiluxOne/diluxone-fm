// The verdicts of the required checks `test` and `coverage` (#568), from the CI jobs' results and the selection:
//   node scripts/ci-verdict.mjs test       exit 1 unless the selection was made and every suite it chose passed
//   node scripts/ci-verdict.mjs coverage   exit 1 when the selection was not made; writes measure=true|false to
//                                          $GITHUB_OUTPUT (false: no test ran, the check passes saying so)
// Environment: SELECT, UNIT, E2E (the jobs' results) and WANT_UNIT, WANT_E2E (the select job's outputs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUITES = ["unit", "e2e"];

// test: the selection succeeded, each chosen suite succeeded, each suite not chosen did not run (skipped).
export function testVerdict({ select, unit, e2e, wanted }) {
  const results = { unit, e2e };
  const lines = [`select: ${select}`];
  let ok = select === "success";
  if (!ok) lines.push("the selection could not be made: no test choice to trust");
  for (const s of SUITES) {
    const want = Boolean(wanted?.[s]);
    lines.push(`${s}: ${results[s]} (${want ? "chosen" : "not chosen"})`);
    if (want && results[s] !== "success") ok = false;
    if (!want && results[s] !== "skipped") ok = false;
  }
  return { ok, lines };
}

// coverage: nothing to measure when no suite was chosen; a selection that failed fails it.
export function coverageVerdict({ select, wanted }) {
  if (select !== "success") return { ok: false, measure: false, lines: [`select: ${select}: the selection could not be made`] };
  const measure = SUITES.some((s) => Boolean(wanted?.[s]));
  return { ok: true, measure, lines: [measure ? "tests ran: coverage measures them" : "no test ran: nothing to measure, the check passes"] };
}

export function fromEnv(env) {
  return {
    select: env.SELECT ?? "",
    unit: env.UNIT ?? "",
    e2e: env.E2E ?? "",
    wanted: { unit: env.WANT_UNIT === "true", e2e: env.WANT_E2E === "true" },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2];
  const jobs = fromEnv(process.env);
  if (kind === "test") {
    const v = testVerdict(jobs);
    for (const l of v.lines) console.log(l);
    process.exit(v.ok ? 0 : 1);
  } else if (kind === "coverage") {
    const v = coverageVerdict(jobs);
    for (const l of v.lines) console.log(l);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `measure=${v.measure}\n`);
    process.exit(v.ok ? 0 : 1);
  } else {
    console.error("usage: ci-verdict.mjs test|coverage");
    process.exit(2);
  }
}
