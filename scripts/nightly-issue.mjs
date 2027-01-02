// The nightly regression's failure in one issue (#568), for the nightly run on main (or a run by hand) when it fails;
// that run is a separate request, and until it lands CI does not call this script. It opens the issue labelled
// nightly-regression, or comments on the open one, naming the failed tests (from the suites' JUnit reports), the total coverage under its targets (coverage/summary.json) and
// the jobs that did not pass. Only test titles, file paths and figures: never a test's raw output, the environment or
// a token. gh reads GH_TOKEN and GH_REPO from the environment; every call is an argument array, never a shell.
//   node scripts/nightly-issue.mjs --junit <dir> --summary <coverage/summary.json>
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LABEL = "nightly-regression";
const TITLE = "The nightly regression fails on main";
const MAX_TESTS = 60;

const decode = (s) =>
  s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decode(m[1]) : undefined;
};

// A JUnit report (node --test-reporter=junit, Playwright's junit) → its failed test cases, by title and file.
export function parseJUnit(xml, root = ROOT) {
  const failed = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const body = m[3] ?? "";
    if (!/<(failure|error)\b/.test(body)) continue;
    const tag = m[1];
    let file = attr(tag, "file") ?? attr(tag, "classname") ?? "";
    if (path.isAbsolute(file)) file = path.relative(root, file).split(path.sep).join("/");
    failed.push({ name: attr(tag, "name") ?? "(unnamed)", file });
  }
  return failed;
}

// coverage/summary.json → the totals under their targets.
export function coverageBelow(summary) {
  if (!summary?.totals || !summary?.target) return [];
  return Object.entries(summary.target)
    .filter(([k, v]) => typeof summary.totals[k] === "number" && summary.totals[k] < v)
    .map(([k, v]) => `${k} ${summary.totals[k].toFixed(2)}% < ${v}%`);
}

function body(failures) {
  const lines = [`The nightly run of ${failures.date} on main failed: ${failures.runUrl}`, ""];
  lines.push("### Failed tests", "");
  if (failures.tests.length) {
    for (const t of failures.tests.slice(0, MAX_TESTS)) lines.push(`- \`${t.file || "?"}\`: ${t.name.replace(/[\r\n]+/g, " ")}`);
    if (failures.tests.length > MAX_TESTS) lines.push(`- and ${failures.tests.length - MAX_TESTS} more: see the run`);
  } else lines.push("- no failed test in the reports: see the jobs below and the run");
  lines.push("", "### Coverage under target", "");
  lines.push(...(failures.coverage.length ? failures.coverage.map((c) => `- ${c}`) : ["- none"]));
  if (failures.jobs.length) lines.push("", "### Jobs that did not pass", "", ...failures.jobs.map((j) => `- ${j}`));
  return `${lines.join("\n")}\n`;
}

// What to do with a failure: open the issue when none is open, else comment on the open one (the oldest).
export function nightlyIssueAction(openIssues, failures) {
  const open = [...(openIssues ?? [])].sort((a, b) => a.number - b.number)[0];
  if (open) return { action: "comment", number: open.number, body: body(failures) };
  return { action: "create", title: TITLE, label: LABEL, body: body(failures) };
}

async function gh(args) {
  const { stdout } = await run("gh", args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function main(argv) {
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const junitDir = arg("--junit");
  const summaryFile = arg("--summary");
  const tests = [];
  if (junitDir && fs.existsSync(junitDir)) {
    for (const f of fs.readdirSync(junitDir).filter((n) => n.endsWith(".xml")).sort()) tests.push(...parseJUnit(fs.readFileSync(path.join(junitDir, f), "utf8")));
  }
  let summary = null;
  if (summaryFile && fs.existsSync(summaryFile)) summary = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
  let jobs = [];
  try {
    jobs = Object.entries(JSON.parse(process.env.JOBS || "{}"))
      .filter(([, j]) => j?.result && j.result !== "success")
      .map(([name, j]) => `${name}: ${j.result}`);
  } catch {
    jobs = [];
  }
  const failures = { tests, coverage: coverageBelow(summary), jobs, runUrl: process.env.RUN_URL || "(the run)", date: new Date().toISOString().slice(0, 10) };
  const open = JSON.parse((await gh(["issue", "list", "--label", LABEL, "--state", "open", "--json", "number,title", "--limit", "20"])) || "[]");
  const action = nightlyIssueAction(open, failures);
  if (action.action === "comment") {
    await gh(["issue", "comment", String(action.number), "--body", action.body]);
    console.log(`added the failure to the open issue #${action.number}`);
  } else {
    // The label exists before the issue names it; an existing one is left as it is.
    await gh(["label", "create", LABEL, "--color", "B60205", "--description", "The nightly regression on main failed"]).catch(() => {});
    const url = (await gh(["issue", "create", "--title", action.title, "--body", action.body, "--label", action.label])).trim();
    console.log(`opened ${url}`);
  }
  console.log(`${tests.length} failed test(s), ${failures.coverage.length} coverage figure(s) under target`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`nightly-issue: ${String(err.stderr || err.message).split("\n")[0]}`);
    process.exit(1);
  });
}
