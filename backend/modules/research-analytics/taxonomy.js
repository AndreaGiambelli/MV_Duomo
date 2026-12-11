// The analytics taxonomy, version 1.0, as the server checks it: the same
// events, properties and allowed values as EVENTS and OPTIONAL in
// js/analytics.js (the page). tests/backend/research-analytics.test.js
// loads the page's file and compares the two, event by event and value by
// value: they cannot drift apart unnoticed. Change both together, and the
// version with them (docs/analytics.md, "Versioni").

export const TAXONOMY_VERSION = "1.1";

const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const T = {
  id: (v) => typeof v === "string" && ID.test(v),
  year: (v) => Number.isInteger(v) && v >= 1945 && v <= 1999,
  seconds: (v) => Number.isInteger(v) && v >= 0 && v <= 86400,
  percent: (v) => [25, 50, 75, 100].includes(v),
  bool: (v) => typeof v === "boolean",
  host: (v) => typeof v === "string" && /^[a-z0-9.-]{1,80}$/.test(v),
  path: (v) => typeof v === "string" && /^\/[\w\-./]{0,120}$/.test(v),
  utm: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9_.+-]{0,39}$/.test(v),
};
const oneOf = (...values) => (v) => values.includes(v);
const DEVICE = oneOf("phone", "tablet", "desktop");
const OUTCOME = oneOf("ok", "network", "unavailable", "disabled", "rejected");
const PATH = oneOf("materiale", "ricordo");
const BUCKET = oneOf("0-10s", "10-30s", "30-60s", "1-3m", "3-10m", "10m+");
const TRIGGER = oneOf("user", "autoplay");
const ERROR_CODE = oneOf(
  "type_error", "reference_error", "syntax_error", "range_error",
  "network_error", "abort_error", "security_error", "other_error",
  "image", "video", "audio", "script", "stylesheet", "other_resource"
);

export const EVENTS = Object.freeze({
  page_view: {
    path: T.path, referrer_host: T.host, device: DEVICE, reduced_motion: T.bool,
    utm_source: T.utm, utm_medium: T.utm, utm_campaign: T.utm, utm_content: T.utm, utm_term: T.utm,
  },
  section_view: { section: T.id },
  section_time: { section: T.id, active_s: T.seconds, visible_s: T.seconds, bucket: BUCKET },
  year_select: { year: T.year, control: oneOf("dock", "dock_range", "timeline") },
  sign_inspect: { sign: T.id, view: oneOf("timeline", "catalog", "treemap") },
  photo_open: { photo: T.id, from: oneOf("strip", "archive", "browse") },
  video_play: { video: T.id, trigger: TRIGGER },
  video_progress: { video: T.id, percent: T.percent, trigger: TRIGGER },
  video_complete: { video: T.id, trigger: TRIGGER },
  nav_click: { target: T.id, menu: oneOf("topbar", "sections_menu", "partecipa_menu", "scroll_cue", "brand") },
  outbound_click: { host: T.host },
  notice_open: { doc: oneOf("privacy", "materiali") },
  poll_answer_select: {},
  poll_submit: {},
  poll_result: { outcome: OUTCOME },
  contrib_open: { path: PATH },
  contrib_close: { path: PATH },
  contrib_invalid: { path: PATH, field: oneOf("files", "text", "rights", "email", "consent") },
  contrib_submit: { path: PATH, mode: oneOf("caricamento", "segnalazione", "testo"), files: oneOf("0", "1", "2", "3") },
  contrib_result: { path: PATH, outcome: OUTCOME },
  // one attachment's attempt: never its name, size, content or id
  contrib_file: { outcome: oneOf("ok", "unsupported", "too_large", "network", "other") },
  share: { context: oneOf("poll"), method: oneOf("native", "clipboard", "manual") },
  error: { kind: oneOf("js", "promise", "resource"), code: ERROR_CODE, origin: oneOf("app", "vendor", "other") },
});

export const OPTIONAL = Object.freeze(new Set([
  "page_view.referrer_host",
  "page_view.utm_source", "page_view.utm_medium", "page_view.utm_campaign",
  "page_view.utm_content", "page_view.utm_term",
]));

// One event as the page would send it: the clean props, or null when the
// page itself would not have sent it (unknown event, unknown property,
// missing or invalid required value). An optional property (OPTIONAL) with
// an invalid value is left out, as if absent: the event still counts, the
// value is never kept (a page_view with an odd referrer is still a visit).
// Stricter than the page in one way only: an unknown property drops the
// whole event (the page never sends one).
export function cleanEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const schema = Object.hasOwn(EVENTS, event.name) ? EVENTS[event.name] : null;
  if (!schema) return null;
  const props = event.props === undefined ? {} : event.props;
  if (!props || typeof props !== "object" || Array.isArray(props)) return null;
  for (const key of Object.keys(props)) if (!Object.hasOwn(schema, key)) return null;
  const clean = {};
  for (const [key, check] of Object.entries(schema)) {
    const value = props[key];
    if (value === undefined || value === null) {
      if (OPTIONAL.has(`${event.name}.${key}`)) continue;
      return null;
    }
    if (!check(value)) {
      if (OPTIONAL.has(`${event.name}.${key}`)) continue;
      return null;
    }
    clean[key] = value;
  }
  return { name: event.name, props: clean };
}
