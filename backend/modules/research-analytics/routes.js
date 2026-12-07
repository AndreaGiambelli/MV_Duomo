// Research Analytics V1 (docs/research-analytics.md): daily counters.
//
//   POST /api/analytics/events
//        { v: "1.0", events: [{ name, props }, ...] }   at most 100 events
//        -> 204, no body, no cookie
//
// Sent by the page with navigator.sendBeacon, at most twice per visit
// (js/analytics.js, adapter "server"), as text/plain to stay a simple
// request; JSON all the same. Every event is checked again against the
// taxonomy (taxonomy.js, the mirror of the page's); an event the page would
// not have sent is dropped, a malformed body is refused (400). The batch is
// then folded into (event, key) rows and recorded with ONE database call:
// research_analytics.record() adds them to today's counters.
//
// The key of a row: the event's properties, sorted, as "name=value" joined
// by ";" ("path=materiale;outcome=ok"). Two exceptions:
//   page_view     counted once as a whole (key "") and once per property,
//                 each on its own (never crossed): path, device,
//                 reduced_motion, referrer (a category, sources.js) and each
//                 utm_* present (listed values, else "other")
//   section_time  key "section=<id>"; active_s summed in `seconds`
//                 (visible_s and bucket are not kept)
//
// Never read or kept: the IP, the user agent, any header but the content
// type and length, the time of the request (the day is the database's).

import { ApiError, allowMethods, readJson } from "../../shared/http.js";
import { featureEnabled } from "../../shared/config.js";
import { createModuleDatabase } from "../../shared/postgres.js";
import { log } from "../../shared/log.js";
import { manifest } from "./manifest.js";
import { TAXONOMY_VERSION, cleanEvent } from "./taxonomy.js";
import { referrerLabel, utmValue } from "./sources.js";

export const MAX_EVENTS = 100;
const BLOCKED = ["wrong_identity", "environment_missing", "environment_mismatch", "suspended"];
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

// the rows of one clean event: [name, key, seconds]
function rowsOf({ name, props }) {
  if (name === "page_view") {
    const out = [
      ["page_view", ""],
      ["page_view", `path=${props.path.toLowerCase()}`],
      ["page_view", `device=${props.device}`],
      ["page_view", `reduced_motion=${props.reduced_motion}`],
      ["page_view", `referrer=${referrerLabel(props.referrer_host)}`],
    ];
    for (const k of UTM_KEYS) if (props[k] !== undefined) out.push(["page_view", `${k}=${utmValue(k, props[k])}`]);
    return out.map(([n, key]) => [n, key, 0]);
  }
  if (name === "section_time") return [[name, `section=${props.section}`, props.active_s]];
  const key = Object.keys(props).sort().map((k) => `${k}=${props[k]}`).join(";");
  return [[name, key, 0]];
}

// a batch of clean events -> the rows record() adds, one per (name, key)
export function fold(events) {
  const rows = new Map();
  for (const event of events) {
    for (const [name, key, seconds] of rowsOf(event)) {
      const id = `${name}\u0000${key}`;
      const row = rows.get(id) || { name, key, n: 0, seconds: 0 };
      row.n += 1;
      row.seconds += seconds;
      rows.set(id, row);
    }
  }
  return [...rows.values()];
}

export async function handleAnalytics(context, { openDatabase } = {}) {
  const { request, data } = context;
  const config = data.config;
  const action = new URL(request.url).pathname.replace(/^\/api\/analytics\/?/, "");
  if (action !== "events") throw new ApiError(404, "not_found");
  allowMethods(request, ["POST"]);
  if (!featureEnabled(config, manifest.feature)) throw new ApiError(503, "disabled");

  const body = await readJson(request, undefined, { types: ["application/json", "text/plain"] });
  if (body.v !== TAXONOMY_VERSION) throw new ApiError(400, "bad_request", { field: "v" });
  if (!Array.isArray(body.events) || body.events.length > MAX_EVENTS) throw new ApiError(400, "bad_request", { field: "events" });
  for (const key of Object.keys(body)) if (key !== "v" && key !== "events") throw new ApiError(400, "bad_request", { field: key });

  const rows = fold(body.events.map(cleanEvent).filter(Boolean));
  if (rows.length === 0) return new Response(null, { status: 204 });

  const db = openDatabase
    ? openDatabase()
    : createModuleDatabase(config.databases.research_analytics, { module: "research_analytics", allow: manifest.functions });
  const r = await db.call("record", [config.environment, TAXONOMY_VERSION, JSON.stringify(rows)], { requestId: data.requestId, waitUntil: context.waitUntil });
  if (r && BLOCKED.includes(r.status)) {
    log("error", "research_analytics_blocked", { requestId: data.requestId, code: r.status });
    throw new ApiError(503, "disabled");
  }
  if (!r || r.status !== "recorded") {
    if (r && r.status === "invalid") throw new ApiError(400, "bad_request");
    throw new ApiError(502, "upstream_unavailable");
  }
  return new Response(null, { status: 204 });
}
