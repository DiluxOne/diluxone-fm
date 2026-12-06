// The site's check of the radio's feed against public-feed.schema.json (#331), with no dependency: the subset of JSON
// Schema 2020-12 that schema uses (type, const, enum, pattern, minimum/maximum, minItems/maxItems, maxProperties,
// properties, required, additionalProperties, propertyNames, items, $ref to #/$defs, anyOf, oneOf). Any other keyword
// in the schema is refused when it compiles, so the copy can never be checked more loosely than the controller's Ajv.
// tests/site-live.test.mts checks it agrees with Ajv on the feed's messages and on refused ones.
const KNOWN = new Set(["$schema", "$id", "title", "description", "$defs", "type", "const", "enum", "pattern", "minimum", "maximum", "minItems", "maxItems", "maxProperties", "properties", "required", "additionalProperties", "propertyNames", "items", "$ref", "anyOf", "oneOf"]);

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}
const isType = (v, t) => t === typeOf(v) || (t === "number" && typeOf(v) === "integer");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function compile(root) {
  const patterns = new Map();
  const walk = (node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    for (const key of Object.keys(node)) if (!KNOWN.has(key)) throw new Error(`unsupported schema keyword: ${key}`);
    if (node.pattern) patterns.set(node.pattern, new RegExp(node.pattern, "u"));
    for (const k of ["items", "additionalProperties", "propertyNames"]) walk(node[k]);
    for (const k of ["properties", "$defs"]) for (const v of Object.values(node[k] || {})) walk(v);
    for (const k of ["anyOf", "oneOf"]) for (const v of node[k] || []) walk(v);
  };
  walk(root);
  const resolve = (ref) => {
    const m = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(ref);
    const target = m && root.$defs && Object.hasOwn(root.$defs, m[1]) ? root.$defs[m[1]] : null;
    if (!target) throw new Error(`unknown $ref ${ref}`);
    return target;
  };

  function valid(s, v) {
    if (s.$ref && !valid(resolve(s.$ref), v)) return false;
    if (s.type && !(Array.isArray(s.type) ? s.type.some((t) => isType(v, t)) : isType(v, s.type))) return false;
    if ("const" in s && !same(s.const, v)) return false;
    if (s.enum && !s.enum.some((e) => same(e, v))) return false;
    if (typeof v === "string" && s.pattern && !patterns.get(s.pattern).test(v)) return false;
    if (typeof v === "number" && ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum))) return false;
    if (Array.isArray(v)) {
      if ((s.minItems !== undefined && v.length < s.minItems) || (s.maxItems !== undefined && v.length > s.maxItems)) return false;
      if (s.items && !v.every((x) => valid(s.items, x))) return false;
    }
    if (typeOf(v) === "object") {
      const keys = Object.keys(v);
      if (s.maxProperties !== undefined && keys.length > s.maxProperties) return false;
      if (s.required && !s.required.every((k) => Object.hasOwn(v, k))) return false;
      const props = s.properties || {};
      for (const k of keys) {
        if (s.propertyNames && !valid(s.propertyNames, k)) return false;
        if (Object.hasOwn(props, k)) {
          if (!valid(props[k], v[k])) return false;
        } else if (s.additionalProperties === false) return false;
        else if (s.additionalProperties && typeof s.additionalProperties === "object" && !valid(s.additionalProperties, v[k])) return false;
      }
    }
    if (s.anyOf && !s.anyOf.some((x) => valid(x, v))) return false;
    if (s.oneOf && s.oneOf.filter((x) => valid(x, v)).length !== 1) return false;
    return true;
  }
  return (value, ref) => valid(ref ? resolve(ref) : root, value);
}
