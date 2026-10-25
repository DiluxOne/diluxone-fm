// Structured outputs on the API guarantee the shape (types, enums, required, no extra keys) but not length and
// count limits (maxLength, maxItems), which Claude Code's --json-schema enforced. Before validation, the api engine
// brings its answer within those limits by trimming only: long strings are cut at a word boundary, long lists keep
// their first items (or the most voted, when items have "votes"), and an item whose identity would change if cut
// (an author handle, a viewer's own words picked for the screen) is dropped instead. Nothing is ever added or
// rewritten; every change is reported so it can be counted. The schema stays the contract and ajv still checks it.

export type Change = { path: string; kind: "truncated" | "items" | "dropped"; from: number; to: number };

const ELLIPSIS = "…";

// Cut a string to at most `max` characters, at the last word boundary, with an ellipsis.
export function truncateWords(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, max);
  const room = text.slice(0, max - 1);
  const space = room.lastIndexOf(" ");
  const cut = space > max * 0.5 ? room.slice(0, space) : room;
  return cut.replace(/[\s,;:.\-–—]+$/u, "") + ELLIPSIS;
}

const typeOf = (schema: any): string[] => (Array.isArray(schema?.type) ? schema.type : schema?.type ? [schema.type] : []);

// Strings whose meaning is an identity: cutting them would make them false, so their item is dropped instead.
const KEEP_WHOLE = (path: string, key: string) => key === "author" || /^\/on_screen\/\d+$/.test(path) && key === "text";

function tooLong(item: any, schema: any, path: string): boolean {
  if (!item || typeof item !== "object" || !schema?.properties) return false;
  return Object.entries(schema.properties).some(([key, prop]: [string, any]) => {
    const v = item[key];
    return typeof v === "string" && typeof prop?.maxLength === "number" && v.length > prop.maxLength && KEEP_WHOLE(path, key);
  });
}

function walk(value: any, schema: any, path: string, changes: Change[]): any {
  if (value === null || value === undefined || !schema || typeof schema !== "object") return value;
  const types = typeOf(schema);

  if (typeof value === "string" && typeof schema.maxLength === "number" && value.length > schema.maxLength) {
    const out = truncateWords(value, schema.maxLength);
    changes.push({ path, kind: "truncated", from: value.length, to: out.length });
    return out;
  }

  if (Array.isArray(value) && (types.includes("array") || schema.items)) {
    let items = value.map((item, i) => ({ item, i }));
    const kept = items.filter(({ item, i }) => !tooLong(item, schema.items, `${path}/${i}`));
    if (kept.length < items.length) changes.push({ path, kind: "dropped", from: items.length, to: kept.length });
    items = kept;
    if (typeof schema.maxItems === "number" && items.length > schema.maxItems) {
      const byVotes = items.every(({ item }) => typeof item?.votes === "number");
      const ordered = byVotes ? [...items].sort((a, b) => b.item.votes - a.item.votes || a.i - b.i) : items;
      changes.push({ path, kind: "items", from: items.length, to: schema.maxItems });
      items = ordered.slice(0, schema.maxItems);
    }
    return items.map(({ item }, j) => walk(item, schema.items, `${path}/${j}`, changes));
  }

  if (typeof value === "object" && !Array.isArray(value) && schema.properties) {
    const out: Record<string, unknown> = { ...value };
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (key in out) out[key] = walk(out[key], prop, `${path}/${key}`, changes);
    }
    return out;
  }
  return value;
}

export function normalizeToSchema(value: unknown, schema: unknown): { value: unknown; changes: Change[] } {
  const changes: Change[] = [];
  return { value: walk(value, schema, "", changes), changes };
}
