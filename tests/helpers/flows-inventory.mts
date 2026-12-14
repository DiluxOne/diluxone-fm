// The user-facing flows of the radio, read statically from the sources (#459): the control center's routes and
// controls, the scene's on-air overlay and the public site's cards, live numbers, controls and live panels. Each flow gets a stable key; the
// test compares the keys with e2e/flows.json (the flows an E2E drives) and e2e/flows-missing.json (the baseline that
// only shrinks). Everything here is a pure function of source strings, so the test can feed it fake pages too.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type Flow = { key: string; where: string };

const CONTROL_TAGS = "button|input|select|textarea";

// Attributes of an opening tag's inner text, e.g. ` id="x" data-a="b" hidden`.
function attributes(raw: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const m of raw.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    out.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? null);
  }
  return out;
}

const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

// The data-* hooks of a control, in source order: `[data-override=on][data-hours=1]`.
function dataHooks(attrs: Map<string, string | null>): string {
  let out = "";
  for (const [name, value] of attrs) if (name.startsWith("data-")) out += value === null ? `[${name}]` : `[${name}=${value}]`;
  return out;
}

// The section an offset of simulator/index.html sits in: the nearest page (`data-page`), main view or tool panel
// opened before it, else "header".
function pageAt(html: string, offset: number): string {
  let page = "header";
  const opener = /<(?:section|main|div)\b[^>]*?\b(?:data-page="([^"]+)"|id="((?:lab|admin|tp-[\w-]+))")/g;
  for (const m of html.matchAll(opener)) {
    if ((m.index ?? 0) > offset) break;
    page = m[1] ?? m[2];
  }
  return page;
}

// Routes (`#/page`) named by the control center's links and code.
export function routesIn(source: string, file: string): Flow[] {
  const out: Flow[] = [];
  for (const m of source.matchAll(/["'`]#\/([a-z][\w-]*)["'`]/g)) out.push({ key: `route:#/${m[1]}`, where: file });
  return out;
}

// Controls of an HTML page: `control:<id>`, else `control:<file>#<page>:[data-…]`, else its name and value (radios),
// else `control:<file>#<page>:"<label>"`.
export function htmlControls(html: string, file: string): Flow[] {
  const out: Flow[] = [];
  const tag = new RegExp(`<(${CONTROL_TAGS})\\b([^>]*)>`, "gi");
  for (const m of html.matchAll(tag)) {
    const offset = m.index ?? 0;
    const page = pageAt(html, offset);
    const where = `${file}#${page}`;
    const attrs = attributes(m[2]);
    const id = attrs.get("id");
    if (id) {
      out.push({ key: `control:${id}`, where });
      continue;
    }
    const hooks = dataHooks(attrs);
    if (hooks) {
      out.push({ key: `control:${where}:${hooks}`, where });
      continue;
    }
    if (attrs.get("name") && attrs.get("value")) {
      out.push({ key: `control:${where}:[name=${attrs.get("name")}][value=${attrs.get("value")}]`, where });
      continue;
    }
    let label = attrs.get("aria-label") || attrs.get("placeholder") || "";
    if (!label && m[1].toLowerCase() !== "input") {
      const close = html.indexOf(`</${m[1]}`, offset);
      label = close > 0 ? plain(html.slice(offset + m[0].length, close)) : "";
    }
    out.push({ key: `control:${where}:"${label || m[1].toLowerCase()}"`, where });
  }
  return out;
}

// For every "{" of a script, the offset of its matching "}" (strings, template literals and comments skipped).
function braceMatches(source: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: { at: number; template: boolean }[] = [];
  let i = 0;
  const skipQuoted = (q: string) => {
    for (i++; i < source.length && source[i] !== q; i++) if (source[i] === "\\") i++;
  };
  // Inside a template literal: up to its end, or to a "${" whose "}" brings us back here.
  const template = (): boolean => {
    for (i++; i < source.length; i++) {
      if (source[i] === "\\") i++;
      else if (source[i] === "`") return false;
      else if (source[i] === "$" && source[i + 1] === "{") {
        stack.push({ at: ++i, template: true });
        return true;
      }
    }
    return false;
  };
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") i = source.indexOf("\n", i) < 0 ? source.length : source.indexOf("\n", i);
    else if (c === "/" && source[i + 1] === "*") i = source.indexOf("*/", i + 2) < 0 ? source.length : source.indexOf("*/", i + 2) + 1;
    else if (c === '"' || c === "'") skipQuoted(c);
    else if (c === "`") template();
    else if (c === "{") stack.push({ at: i, template: false });
    else if (c === "}") {
      const open = stack.pop();
      if (!open) continue;
      pairs.set(open.at, i);
      if (open.template) template();
    }
  }
  return pairs;
}

// The innermost named function an offset of a script sits in, else "top".
export function enclosingFunction(source: string, offset: number): string {
  let name = "top";
  let innermost = -1;
  const pairs = braceMatches(source);
  const decl = /\bfunction\s+([\w$]+)\s*\([^)]*\)\s*\{|\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b[^{]*\{|(?:\([^()]*\)|[\w$]+)\s*=>\s*\{?)/g;
  for (const m of source.matchAll(decl)) {
    const start = m.index ?? 0;
    if (start > offset) break;
    const end = m[0].endsWith("{") ? pairs.get(start + m[0].length - 1) ?? -1 : source.indexOf("\n", start);
    if (end >= offset && start > innermost) {
      innermost = start;
      name = m[1] ?? m[2];
    }
  }
  return name;
}

// A string literal with no interpolation, unquoted; null otherwise.
function literal(text: string | undefined): string | null {
  if (!text) return null;
  const m = /^\s*(?:"([^"\\]*)"|'([^'\\]*)'|`([^`\\$]*)`)\s*$/.exec(text);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

// A template literal or string kept as written (ids built from a key, e.g. `music-${key}`).
function idText(text: string | undefined): string | null {
  if (!text) return null;
  const m = /^\s*(?:"([^"\\]*)"|'([^'\\]*)'|`([^`\\]*)`)\s*$/.exec(text);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

// Top-level comma-separated arguments of a call whose text starts right after its "(".
function callArgs(source: string, start: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      current += c;
      if (c === "\\") current += source[++i] ?? "";
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      current += c;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    }
    if (c === "," && depth === 0) {
      args.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  args.push(current);
  return args.map((a) => a.trim()).filter((a, i, all) => a || i < all.length - 1);
}

// A property of an object literal argument: `{ id: "x" }`.
function objectProp(arg: string | undefined, name: string): string | undefined {
  if (!arg || !arg.startsWith("{")) return undefined;
  const m = new RegExp(`\\b${name}\\s*:\\s*("[^"]*"|'[^']*'|\`[^\`]*\`)`).exec(arg);
  return m ? m[1] : undefined;
}

// Controls a script builds: `el("button"|"input"|"select"|"textarea", …)` (or `el(multi ? "textarea" : "input")`), `document.createElement(…)` and the
// `button(label, …)` helper. The key is `control:<id>` when it has one (in the call or set on its variable right
// after), else `control:<file>:<function>:` followed by its data hooks, its literal label or its tag.
export function scriptControls(source: string, file: string): Flow[] {
  const out: Flow[] = [];
  const call = new RegExp(`(?:\\b(?:el|createElement)\\(\\s*(?:[\\w$.]+\\s*\\?\\s*)?["'](${CONTROL_TAGS})["']\\s*,?|(?<![\\w$.])(?:ui\\.)?button\\()`, "g");
  for (const m of source.matchAll(call)) {
    const offset = m.index ?? 0;
    if (/function\s+$/.test(source.slice(Math.max(0, offset - 12), offset))) continue; // the helper's own declaration
    const tag = m[1] ?? "button";
    const args = callArgs(source, offset + m[0].length);
    const lineStart = source.lastIndexOf("\n", offset) + 1;
    const variable = /(?:const|let|var)\s+([\w$]+)\s*=\s*$|([\w$]+)\s*=\s*$/.exec(source.slice(lineStart, offset));
    const name = variable ? (variable[1] ?? variable[2]) : null;
    // Statements on the variable in the next lines, until the next control is built.
    const after = source.slice(offset + m[0].length).split("\n").slice(0, 12);
    const next = new RegExp(call.source);
    const rest: string[] = [];
    for (const [i, line] of after.entries()) {
      if (i > 0 && next.test(line)) break;
      rest.push(line);
    }
    const on = (re: string) => (name ? new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\.${re}`).exec(rest.join("\n")) : null);
    let id = idText(objectProp(args[0], "id"));
    const setId = on(`id\\s*=\\s*("[^"]*"|'[^']*'|\`[^\`]*\`)`);
    if (!id && setId) id = idText(setId[1]);
    const where = `${file}:${enclosingFunction(source, offset)}`;
    if (id) {
      out.push({ key: `control:${id}`, where });
      continue;
    }
    let hooks = "";
    if (name) {
      const block = rest.join("\n");
      const esc = name.replace(/\$/g, "\\$");
      for (const d of block.matchAll(new RegExp(`\\b${esc}\\.dataset\\.([\\w$]+)\\s*=\\s*([^;\\n]+)`, "g"))) {
        const attr = `data-${d[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
        const value = literal(d[2]);
        hooks += value === null ? `[${attr}]` : `[${attr}=${value}]`;
      }
      for (const d of block.matchAll(new RegExp(`\\b${esc}\\.setAttribute\\(\\s*["'](data-[\\w-]+)["']\\s*,\\s*([^)]+)\\)`, "g"))) {
        const value = literal(d[2]);
        hooks += value === null ? `[${d[1]}]` : `[${d[1]}=${value}]`;
      }
    }
    if (hooks) {
      out.push({ key: `control:${where}:${hooks}`, where });
      continue;
    }
    const aria = on(`setAttribute\\(\\s*["']aria-label["']\\s*,\\s*([^)]+)\\)`);
    const label =
      (m[1] ? literal(args[2]) ?? literal(objectProp(args[0], "textContent")) : literal(args[0])) ??
      (aria ? literal(aria[1]) : null) ??
      literal(objectProp(args[0], "placeholder"));
    out.push({ key: `control:${where}:${label ? `"${label}"` : tag}`, where });
  }
  return out;
}

// The scene's overlay: every element with an id in its page, and every canvas label (`fillText`) by the function
// that draws it.
export function overlayFlows(html: string, scripts: Record<string, string>): Flow[] {
  const out: Flow[] = [];
  for (const m of html.matchAll(/<[a-z][\w-]*\b[^>]*?\sid="([^"]+)"/gi)) out.push({ key: `overlay:#${m[1]}`, where: "scene/index.html" });
  for (const [file, source] of Object.entries(scripts)) {
    for (const m of source.matchAll(/\.fillText\(/g)) {
      const fn = enclosingFunction(source, m.index ?? 0);
      out.push({ key: `overlay:canvas:${file}:${fn}`, where: `scene/${file}` });
    }
  }
  return out;
}

// The public site (#477): its cards, its live numbers, its buttons and live regions with an id (and any tab or tab
// panel, should one come back).
export function siteFlows(html: string): Flow[] {
  const out: Flow[] = [];
  for (const m of html.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi)) {
    const attrs = attributes(m[2]);
    const id = attrs.get("id");
    if (!id) continue;
    const role = attrs.get("role");
    const classes = (attrs.get("class") || "").split(/\s+/);
    const flow = role === "tab" || role === "tabpanel" || attrs.has("aria-live") || m[1].toLowerCase() === "button" || classes.includes("card") || classes.includes("stat");
    if (flow) out.push({ key: `site:#${id}`, where: "site/public/index.html" });
  }
  return out;
}

// One entry per key, keeping the first place it was found.
export function unique(flows: Flow[]): Flow[] {
  const seen = new Map<string, Flow>();
  for (const f of flows) if (!seen.has(f.key)) seen.set(f.key, f);
  return [...seen.values()];
}

// ---- test titles -------------------------------------------------------------------------------------------

// Every runnable test(…) and test.describe(…) title in a spec (test.fixme and test.skip don't run, so they cover
// nothing). A template literal's `${…}` is kept as written; titleMatches treats it as a wildcard.
export function testTitles(source: string): string[] {
  const out: string[] = [];
  const re = /\btest(?:\.describe(?:\.(?:serial|parallel|configure))?|\.fail|\.only)?\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g;
  for (const m of source.matchAll(re)) out.push(m[1].slice(1, -1).replace(/\\(.)/g, "$1"));
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whether a title named in flows.json exists: equal to one, or one concrete expansion of a template title.
export function titleMatches(wanted: string, titles: string[]): boolean {
  for (const t of titles) {
    if (t === wanted) return true;
    if (!t.includes("${")) continue;
    const pattern = t.split(/\$\{[^}]*\}/).map(escapeRe).join(".+");
    if (new RegExp(`^${pattern}$`).test(wanted)) return true;
  }
  return false;
}

// ---- the comparison ----------------------------------------------------------------------------------------

export type FlowsFile = { about?: string; flows: Record<string, string[]> };
export type MissingFile = { issue?: string; about?: string; missing: string[] };

// Every problem as one line naming the key (and where it is, or the title): empty when all is true.
export function compareFlows(inventory: Flow[], flows: FlowsFile, missing: MissingFile, titles: string[]): string[] {
  const problems: string[] = [];
  const found = new Set(inventory.map((f) => f.key));
  const covered = new Set(Object.keys(flows.flows));
  const baseline = new Set(missing.missing);
  for (const f of inventory) {
    if (!covered.has(f.key) && !baseline.has(f.key)) problems.push(`no E2E: ${f.key} (in ${f.where}): add its E2E and list it in e2e/flows.json`);
  }
  for (const [key, list] of Object.entries(flows.flows)) {
    if (!Array.isArray(list) || list.length === 0) problems.push(`flows.json: ${key} names no test title`);
    for (const title of list || []) if (!titleMatches(title, titles)) problems.push(`flows.json: ${key} names a test title not found in e2e/: "${title}"`);
    if (!found.has(key)) problems.push(`flows.json: ${key} is not in the sources any more: remove it`);
  }
  for (const key of baseline) {
    if (covered.has(key)) problems.push(`flows-missing.json: ${key} is covered in e2e/flows.json: remove it from the baseline`);
    if (!found.has(key)) problems.push(`flows-missing.json: ${key} is not in the sources any more: remove it from the baseline`);
  }
  return problems;
}

// ---- the repository ----------------------------------------------------------------------------------------

const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");
const scriptsOf = (root: string, dir: string) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(".js"))
    .sort();

// The whole inventory of the repository at root.
export function repoInventory(root: string): Flow[] {
  const flows: Flow[] = [];
  const index = read(root, "simulator/index.html");
  flows.push(...routesIn(index, "simulator/index.html"));
  for (const f of scriptsOf(root, "simulator")) flows.push(...routesIn(read(root, `simulator/${f}`), `simulator/${f}`));
  flows.push(...htmlControls(index, "index.html"));
  for (const f of scriptsOf(root, "simulator")) flows.push(...scriptControls(read(root, `simulator/${f}`), f));
  const scene: Record<string, string> = {};
  for (const f of scriptsOf(root, "scene")) scene[f] = read(root, `scene/${f}`);
  flows.push(...overlayFlows(read(root, "scene/index.html"), scene));
  flows.push(...siteFlows(read(root, "site/public/index.html")));
  return unique(flows);
}

// Every test title of the E2E specs.
export function repoTitles(root: string): string[] {
  return readdirSync(join(root, "e2e"))
    .filter((f) => f.endsWith(".spec.ts"))
    .sort()
    .flatMap((f) => testTitles(read(root, `e2e/${f}`)));
}
