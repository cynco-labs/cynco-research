/**
 * The subset of JSON Schema 2020-12 that schema/*.schema.json uses: type,
 * required, properties, additionalProperties, items, minItems, minProperties,
 * anyOf, enum, pattern, minimum, maximum and local $ref. The published
 * schema is the one source of truth; the build checks the results against it
 * so a file with a different shape fails here, not in a chart.
 */
const typeOf = (v) =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;

const typeMatches = (want, v) =>
  [want].flat().some((t) => t === typeOf(v) || (t === "number" && typeOf(v) === "integer"));

export function validate(schema, value) {
  const errors = [];
  const resolve = (s) => (s.$ref ? schema.$defs[s.$ref.replace("#/$defs/", "")] : s);

  const walk = (s, v, path) => {
    s = resolve(s);
    if (s.anyOf) {
      if (!s.anyOf.some((alt) => check(alt, v).length === 0)) errors.push(`${path}: matches no alternative`);
      return;
    }
    if (s.type && !typeMatches(s.type, v)) return errors.push(`${path}: expected ${[s.type].flat().join(" or ")}, got ${typeOf(v)}`);
    if (s.enum && !s.enum.includes(v)) errors.push(`${path}: ${JSON.stringify(v)} not in ${JSON.stringify(s.enum)}`);
    if (typeof v === "number") {
      if (s.minimum !== undefined && v < s.minimum) errors.push(`${path}: ${v} < ${s.minimum}`);
      if (s.maximum !== undefined && v > s.maximum) errors.push(`${path}: ${v} > ${s.maximum}`);
    }
    if (typeof v === "string" && s.pattern && !new RegExp(s.pattern).test(v)) errors.push(`${path}: "${v}" does not match ${s.pattern}`);
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) errors.push(`${path}: fewer than ${s.minItems} items`);
      if (s.items) v.forEach((x, i) => walk(s.items, x, `${path}[${i}]`));
    }
    if (typeOf(v) === "object") {
      const keys = Object.keys(v);
      if (s.minProperties !== undefined && keys.length < s.minProperties) errors.push(`${path}: fewer than ${s.minProperties} keys`);
      for (const k of s.required ?? []) if (!(k in v)) errors.push(`${path}: missing "${k}"`);
      for (const k of keys) {
        if (s.properties?.[k]) walk(s.properties[k], v[k], `${path}.${k}`);
        else if (s.additionalProperties === false) errors.push(`${path}: unexpected key "${k}"`);
        else if (typeof s.additionalProperties === "object") walk(s.additionalProperties, v[k], `${path}.${k}`);
      }
    }
  };
  const check = (s, v) => {
    const before = errors.length;
    walk(s, v, "");
    return errors.splice(before);
  };

  walk(schema, value, "$");
  return errors;
}
