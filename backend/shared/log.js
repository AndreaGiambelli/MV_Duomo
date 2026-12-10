// Minimal structured logging. One line per request, from a fixed list of
// fields: what happened, never who or what was sent. No IP address, no
// user agent, no query string, no body, no header, no configuration value.
// Cloudflare keeps these lines only while someone is watching the
// deployment's real-time logs (Workers Logs are not enabled).

// sqlstate: PostgreSQL's five-character error code (e.g. 42501), no data
// userShape / hostShape: closed categories (config.js SHAPES), never values
// hostForm: closed tokens (config.js hostForm), never the host's name
const ALLOWED = new Set(["requestId", "route", "method", "status", "ms", "code", "feature", "sqlstate", "userShape", "hostShape", "hostForm"]);

// /api/... paths are ours; anything else in them (ids, typos, probes) is
// reduced to a safe shape before it is logged
export function routeLabel(pathname) {
  const clean = pathname.toLowerCase().replace(/[^a-z0-9/_-]/g, "_");
  return clean.length > 64 ? clean.slice(0, 64) + "…" : clean;
}

export function log(level, event, fields = {}) {
  const entry = { level, event };
  for (const [key, value] of Object.entries(fields)) {
    if (ALLOWED.has(key) && (typeof value === "string" || typeof value === "number")) entry[key] = value;
  }
  (level === "error" ? console.error : console.log)(JSON.stringify(entry));
}
