// Server-side access to PostgreSQL for one module, through its Cloudflare
// Hyperdrive binding (node-postgres, "pg"). The only database code in the
// backend: no ORM, no query builder.
//
//   const db = createModuleDatabase(config.databases.participation, {
//     module: "participation",
//     allow: manifest.functions,          // e.g. ["ping"]
//   });
//   const result = await db.call("ping", [], { requestId, waitUntil });
//
// What it guarantees:
//   * one module, one role: a binding that names another module's role
//     is refused before connecting. Behind Hyperdrive the binding's user is
//     the proxy's, not the login the database sees: the database itself
//     checks the login (session_user) in every function of the module;
//   * only the functions the module declared, in the module's own schema,
//     always schema-qualified (the role's search_path is empty);
//   * the values are always query parameters ($1, $2, ...), never text in
//     the SQL; function and schema names come from the declared lists only
//     and are checked against a strict pattern;
//   * a new client per request (Hyperdrive keeps the pool), closed after;
//   * database errors never reach the client: a fixed ApiError, and only
//     the SQLSTATE code (five characters, no data) may be logged.

import pg from "pg";
import { ApiError } from "./http.js";
import { log } from "./log.js";
import { MODULE_DATABASE, bindingShape } from "./config.js";

const NAME = /^[a-z][a-z0-9_]{0,62}$/;

// SQLSTATE classes that mean "the database is not there right now"
const UNAVAILABLE = /^(08|53|57)/; // connection, insufficient resources, operator intervention (incl. timeouts)

export function createModuleDatabase(binding, { module, allow = [], timeoutMs = 5000, Client = pg.Client } = {}) {
  const spec = MODULE_DATABASE[module];
  if (!spec) throw new Error(`unknown module: ${module}`);
  if (!binding || typeof binding.connectionString !== "string") throw new Error(`no database for ${module}`);
  // a module can only use its own binding: one that names another role
  // (another module's, an owner, a platform role) is refused before
  // connecting. An opaque user (Hyperdrive's proxy credentials) passes: the
  // identity is PostgreSQL's to check.
  const { user: who } = bindingShape(binding, module);
  if (who === "other_module_role" || who === "platform_role") throw new Error(`binding of another role for ${module}`);
  for (const fn of allow) if (!NAME.test(fn)) throw new Error(`invalid function name: ${fn}`);
  const permitted = new Set(allow);

  async function call(fn, params = [], { requestId, waitUntil } = {}) {
    if (!permitted.has(fn)) throw new Error(`function not allowed for ${module}: ${fn}`);
    if (!Array.isArray(params)) throw new Error("params must be an array");
    const placeholders = params.map((_, i) => `$${i + 1}`).join(", ");
    // names from the module's own lists, values as parameters
    const text = `select ${spec.schema}.${fn}(${placeholders}) as result`;

    const client = new Client({
      connectionString: binding.connectionString,
      application_name: `mv-${module}`,
      connectionTimeoutMillis: timeoutMs,
      query_timeout: timeoutMs,
      statement_timeout: timeoutMs,
    });
    // a failed connection may still emit an error later: never let it crash
    client.on("error", () => {});
    try {
      try {
        await client.connect();
      } catch (err) {
        log("error", "database_unreachable", { requestId, feature: module, sqlstate: sqlstate(err) });
        throw new ApiError(503, "upstream_unavailable");
      }
      const result = await client.query({ text, values: params });
      return result.rows.length ? result.rows[0].result : null;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const code = sqlstate(err);
      log("error", "database_error", { requestId, feature: module, sqlstate: code });
      throw new ApiError(UNAVAILABLE.test(code) ? 503 : 502, "upstream_unavailable");
    } finally {
      const closing = client.end().catch(() => {});
      if (typeof waitUntil === "function") waitUntil(closing);
      else await closing;
    }
  }

  return Object.freeze({ call });
}

// the five-character SQLSTATE only, nothing from the message
function sqlstate(err) {
  return err && typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : "none";
}
