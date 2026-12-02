// Server-side access to Supabase: remote procedure calls through the Data
// API (PostgREST), nothing else.
//
// The backend never reads or writes tables directly. Each module calls a
// few functions in the exposed "api" schema (supabase/migrations), which
// validate again what they receive and are the only things the backend's
// key may execute. The key is the publishable (anon) one; config.js
// refuses keys that bypass row-level security.
//
//   const db = createSupabaseClient(config.supabase, { allow: ["ping"] });
//   const result = await db.rpc("ping");
//
// Errors from Supabase are never passed on: a call that fails becomes an
// ApiError with a fixed code ("upstream_unavailable"), and only the HTTP
// status of the upstream answer may be logged.

import { ApiError } from "./http.js";
import { log } from "./log.js";

const NAME = /^[a-z][a-z0-9_]{0,62}$/;

export function createSupabaseClient(settings, { allow = [], schema = "api", timeoutMs = 5000, fetchImpl } = {}) {
  if (!settings || !settings.url || !settings.key) throw new Error("Supabase settings missing");
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  const permitted = new Set(allow);

  async function rpc(fn, args = {}, { requestId } = {}) {
    // a module may call only the functions it declared
    if (!NAME.test(fn) || !permitted.has(fn)) throw new Error(`rpc not allowed: ${fn}`);
    const headers = {
      apikey: settings.key,
      "Content-Type": "application/json",
      Accept: "application/json",
      // the schema the function lives in (PostgREST profiles)
      "Content-Profile": schema,
      "Accept-Profile": schema,
    };
    // legacy anon keys are JWTs and also go as a bearer token; the new
    // publishable keys go only as apikey
    if (settings.keyKind === "anon_jwt") headers.Authorization = `Bearer ${settings.key}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await doFetch(`${settings.url}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers,
        body: JSON.stringify(args),
        signal: controller.signal,
        // never follow a redirect (a 3xx is an error below). Not
        // redirect: "error": Cloudflare's runtime refuses that value and
        // every call would fail (found running under wrangler pages dev).
        redirect: "manual",
      });
    } catch {
      log("error", "supabase_unreachable", { requestId });
      throw new ApiError(503, "upstream_unavailable");
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok || response.status >= 300) {
      // the body may describe the database: read it away, never use it
      await response.body?.cancel();
      log("error", "supabase_error", { requestId, upstreamStatus: response.status });
      throw new ApiError(response.status >= 500 ? 503 : 502, "upstream_unavailable");
    }
    if (response.status === 204) return null;
    try {
      return await response.json();
    } catch {
      log("error", "supabase_bad_response", { requestId, upstreamStatus: response.status });
      throw new ApiError(502, "upstream_unavailable");
    }
  }

  return Object.freeze({ rpc });
}
