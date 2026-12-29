const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// #578: the radio is Dilo Radio, with "Música y Contenido con IA" under its name. It was DiloFM (#421) and, before
// that, DiluxOne FM (#446). What a viewer, a visitor of the site or an admin reads, the prompts and the current
// documents never use an old name, except in the list below, kept on purpose.
const OLD = ["DiloFM", "DiluxOne FM"];

// Where the old names are scanned: the viewer-facing sources, the prompts, the controller and the current documents.
// docs/security and docs/ux are dated records of what was true then, and stay as they were.
const DIRS = ["scene", "site", "simulator", "prompts", "controller", "docs"];
const FILES = ["README.md", "AGENTS.md", "infra/README.md"];
const SKIP = new Set(["docs/security", "docs/ux", "site/node_modules"]);
const TEXT = /\.(md|json|js|mjs|cjs|ts|mts|html|css|txt|sh|svg)$/;

// The old names kept on purpose, each as the text a line may hold it in: the line, with these cut out, must name
// neither. A whole file is kept with "*".
const KEPT = {
  // The prefixes of the bot's past replies, recognised on the radio's own lines, never written.
  "controller/chat.ts": ['export const LEGACY_BOT_PREFIXES: readonly string[] = Object.freeze(["🤖 DiloFM (IA): ", "🤖 DiluxOne FM (IA): "]);', "earlier, DiloFM (#421)"],
  // The old names a viewer may not pose as, in the comments around BOT_LIKE.
  "controller/validation.ts": ['the old "DiloFM" and "DiluxOne FM"'],
  "controller/round.ts": ['the old "DiloFM (IA)" and "DiluxOne FM (IA)"'],
  // The history sentences and the rule on the old prefixes.
  "AGENTS.md": ["formerly DiloFM and DiluxOne FM", 'old prefixes "🤖 DiloFM (IA): " and "🤖 DiluxOne FM (IA): "', 'the old "DiloFM" and "DiluxOne"'],
  "docs/SPEC.md": ["formerly DiloFM and DiluxOne FM", 'old prefixes "🤖 DiloFM (IA): " and "🤖 DiluxOne FM (IA): "'],
  "README.md": ["formerly DiloFM and DiluxOne FM"],
  // A schema's title is an internal identifier, never read on a page (the schemas keep it, like the units).
  "site/public-feed.schema.json": ["*"],
};

function walk(dir) {
  if (SKIP.has(dir)) return [];
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) return walk(rel);
    return TEXT.test(e.name) ? [rel] : [];
  });
}

test("C6 (#578): DiloFM and DiluxOne FM appear only in the list of old names kept on purpose", () => {
  const files = [...DIRS.flatMap(walk), ...FILES];
  assert.ok(files.includes("scene/index.html") && files.includes("prompts/round.md") && files.includes("docs/SPEC.md"), "the scan reaches the sources");
  const found = [];
  const used = new Set();
  for (const f of files) {
    const kept = KEPT[f] || [];
    if (kept.includes("*")) {
      used.add(`${f}:*`);
      continue;
    }
    read(f)
      .split("\n")
      .forEach((line, i) => {
        let rest = line;
        for (const k of kept) {
          if (rest.includes(k)) used.add(`${f}:${k}`);
          rest = rest.split(k).join("");
        }
        if (OLD.some((name) => rest.includes(name))) found.push(`${f}:${i + 1}`);
      });
  }
  assert.deepEqual(found, [], "an old name outside the kept list");
  // The list stays exact: an entry nothing uses any more is removed with the text it kept.
  const unused = Object.entries(KEPT).flatMap(([f, ks]) => ks.map((k) => `${f}:${k}`)).filter((k) => !used.has(k));
  assert.deepEqual(unused, [], "a kept entry no file uses");
});

// The privacy policies and the channel description name the radio as viewers see it, quote the bot as the chat shows
// it, and keep the AI disclosure with the line under the logo.
const DISCLOSURE = {
  "docs/privacy-policy.es.md": "inteligencia artificial",
  "docs/privacy-policy.en.md": "artificial intelligence",
  "docs/youtube-description.es.md": "inteligencia artificial",
};

test("C6 (#578): the privacy policies and the YouTube description name Dilo Radio, quote its bot and carry its line", () => {
  for (const [f, ai] of Object.entries(DISCLOSURE)) {
    const text = read(f);
    assert.ok(text.includes("Dilo Radio"), `${f} names the radio Dilo Radio`);
    assert.ok(text.includes('"Dilo Radio (IA)') || text.includes('"🤖 Dilo Radio (IA):'), `${f} quotes the bot as Dilo Radio (IA)`);
    assert.ok(text.includes("Música y Contenido con IA"), `${f} says Música y Contenido con IA`);
    assert.ok(text.includes(ai), `${f} says ${ai}`);
  }
});

// infra/README.md leaves the broadcast's new title ready for Dilo to set on YouTube.
test("C6 (#578): infra/README.md's broadcast title is Dilo Radio's", () => {
  assert.match(read("infra/README.md"), /- \*\*Title\*\*: `Dilo Radio · Música y Contenido con IA desde Mar de Ajó`\./);
});
