// The coverage of a change (#568): of the executable lines it adds or modifies (an lcov DA record), how many the tests
// that ran covered, against coverage.config.json's targets; branches too when those lines hold any (BRDA records),
// else only the lines target. scripts/coverage-report.mjs --scope changed applies it to its own coverage/lcov.info and
// the changed lines the selection (scripts/test-select.mjs, `git diff -U0` from the change's base) recorded.
import path from "node:path";

const rel = (file, root) => {
  const p = path.isAbsolute(file) ? path.relative(root, file) : file;
  return p.split(path.sep).join("/").replace(/^\.\//, "");
};

// lcov text → { file: { lines: Map<line, hits>, branches: Map<line, [taken…]> } }, repository-relative.
export function parseLcov(text, root) {
  const files = {};
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      const f = rel(line.slice(3), root);
      cur = files[f] ??= { lines: new Map(), branches: new Map() };
    } else if (line === "end_of_record") cur = null;
    else if (cur && line.startsWith("DA:")) {
      const [n, hits] = line.slice(3).split(",");
      cur.lines.set(Number(n), (cur.lines.get(Number(n)) ?? 0) + Number(hits));
    } else if (cur && line.startsWith("BRDA:")) {
      const [n, , , taken] = line.slice(5).split(",");
      const list = cur.branches.get(Number(n)) ?? [];
      list.push(taken === "-" ? 0 : Number(taken));
      cur.branches.set(Number(n), list);
    }
  }
  return files;
}

const pct = (m) => (m.total ? (100 * m.covered) / m.total : 100);

export function changedCoverage(lcov, changedLines, target, root = process.cwd()) {
  const files = parseLcov(lcov, root);
  const lines = { covered: 0, total: 0 };
  const branches = { covered: 0, total: 0 };
  const uncovered = [];
  const uncoveredBranches = [];
  for (const [file, changed] of Object.entries(changedLines ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const data = files[rel(file, root)];
    if (!data) continue;
    for (const n of [...new Set(changed)].sort((a, b) => a - b)) {
      if (data.lines.has(n)) {
        lines.total++;
        if (data.lines.get(n) > 0) lines.covered++;
        else uncovered.push(`${file}:${n}`);
      }
      const b = data.branches.get(n);
      if (b) {
        branches.total += b.length;
        const taken = b.filter((t) => t > 0).length;
        branches.covered += taken;
        if (taken < b.length) uncoveredBranches.push(`${file}:${n}`);
      }
    }
  }
  if (!lines.total) {
    return { ok: true, lines, branches, uncovered, uncoveredBranches, report: ["no executable changed line: nothing to gate, the check passes"] };
  }
  const below = [];
  if (pct(lines) < target.lines) below.push(`lines ${pct(lines).toFixed(2)}% < ${target.lines}%`);
  if (branches.total && pct(branches) < target.branches) below.push(`branches ${pct(branches).toFixed(2)}% < ${target.branches}%`);
  const report = [
    `changed lines: lines ${pct(lines).toFixed(2)}% (${lines.covered}/${lines.total})` +
      (branches.total ? `, branches ${pct(branches).toFixed(2)}% (${branches.covered}/${branches.total})` : ", no branch on them: only the lines target"),
  ];
  if (below.length) {
    report.push(`Coverage of the change under target: ${below.join(", ")}`);
    if (uncovered.length) report.push("lines no test ran:", ...uncovered.map((l) => `  ${l}`));
    if (uncoveredBranches.length) report.push("lines with a branch no test took:", ...uncoveredBranches.map((l) => `  ${l}`));
  } else report.push("Coverage of the change meets the target.");
  return { ok: below.length === 0, lines, branches, uncovered, uncoveredBranches, report };
}
