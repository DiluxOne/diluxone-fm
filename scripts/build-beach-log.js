// Writes the beach log's allow-list (#332) into the public feed's schema and its site copy
// (schema/public-feed.schema.json, site/public-feed.schema.json): the kinds and every line scene/activity.js can
// tell, as the enums of $defs.beachKind and $defs.beachText, so the feed and the site refuse any other text (a name,
// a viewer's words). Run it after changing a template in scene/activity.js or a genre (node scripts/build-genres.js
// changes the track lines); tests/beach-log.test.mts fails while the schema is out of date.
// Usage: node scripts/build-beach-log.js [--check]   (--check fails if a file is out of date)
const fs = require("node:fs");
const path = require("node:path");
const activity = require("../scene/activity.js");

const ROOT = path.join(__dirname, "..");
const FILES = [path.join(ROOT, "schema", "public-feed.schema.json"), path.join(ROOT, "site", "public-feed.schema.json")];

function beachDefs() {
  const kinds = Object.keys(activity.BEACH_LINES);
  const texts = [...new Set(Object.values(activity.BEACH_LINES).flat())].sort();
  return { beachKind: { enum: kinds }, beachText: { enum: texts } };
}

function render(text) {
  const defs = beachDefs();
  let out = text;
  for (const [name, def] of Object.entries(defs)) {
    const line = new RegExp(`^(\\s*)"${name}": .*?(,?)$`, "m");
    if (!line.test(out)) throw new Error(`$defs.${name} is missing`);
    out = out.replace(line, (_, indent, comma) => `${indent}"${name}": ${JSON.stringify(def)}${comma}`);
  }
  return out;
}

if (require.main === module) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const file of FILES) {
    const before = fs.readFileSync(file, "utf8");
    const after = render(before);
    if (before === after) continue;
    stale++;
    if (check) console.error(`${path.relative(ROOT, file)} is out of date: run node scripts/build-beach-log.js`);
    else fs.writeFileSync(file, after);
  }
  if (check && stale) process.exit(1);
}

module.exports = { beachDefs, render };
