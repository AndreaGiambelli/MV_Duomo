// Server-side validation of request bodies: small, explicit schemas. A body
// that doesn't match is refused with 400 "bad_request" and the name of the
// first field that failed (a name from the schema, never the value sent).
// Unknown fields are refused too: nothing reaches the database that a
// schema didn't ask for.
//
//   const schema = v.object({
//     choice: v.oneOf(["permanente", "occasioni", "no", "indeciso"]),
//     note: v.optional(v.string({ max: 200 })),
//   });
//   const body = v.check(schema, await readJson(request));

import { ApiError } from "./http.js";

class Invalid extends Error {
  constructor(field) {
    super("invalid");
    this.field = field;
  }
}

const fail = (path) => {
  throw new Invalid(path || "body");
};

export const string = ({ min = 0, max, pattern, trim = true } = {}) => {
  if (!Number.isInteger(max)) throw new Error("string(): max is required");
  return (value, path) => {
    if (typeof value !== "string") fail(path);
    const s = trim ? value.trim() : value;
    // length in characters, control characters refused (but newlines and tabs)
    if ([...s].length < min || [...s].length > max) fail(path);
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s)) fail(path);
    if (pattern && !pattern.test(s)) fail(path);
    return s;
  };
};

export const oneOf = (values) => (value, path) => (values.includes(value) ? value : fail(path));

export const integer = ({ min, max }) => (value, path) =>
  Number.isInteger(value) && value >= min && value <= max ? value : fail(path);

export const boolean = () => (value, path) => (typeof value === "boolean" ? value : fail(path));

export const literal = (expected) => (value, path) => (value === expected ? value : fail(path));

// absent, null or "" -> null
export const optional = (inner) => (value, path) =>
  value === undefined || value === null || value === "" ? null : inner(value, path);

export const array = (inner, { max }) => (value, path) => {
  if (!Array.isArray(value) || value.length > max) fail(path);
  return value.map((item, i) => inner(item, `${path}[${i}]`));
};

export const object = (shape) => (value, path) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path);
  for (const key of Object.keys(value)) if (!(key in shape)) fail(path ? `${path}.${key}` : key);
  const out = {};
  for (const [key, check] of Object.entries(shape)) out[key] = check(value[key], path ? `${path}.${key}` : key);
  return out;
};

export function check(schema, value) {
  try {
    return schema(value, "");
  } catch (err) {
    if (err instanceof Invalid) throw new ApiError(400, "bad_request", { field: err.field });
    throw err;
  }
}
