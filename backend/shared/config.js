// The backend's configuration, read from the environment variables of the
// Cloudflare Pages environment (or .dev.vars locally) and validated once
// per request. Anything missing, unknown or unsafe leaves every feature
// off: the API then answers "disabled", never with a half-configured
// database.
//
//   MV_ENV        development | preview | production      (required)
//   MV_FEATURES   comma-separated: participation, contributions,
//                 research_analytics                        (default: none)
//   SUPABASE_URL  development: http://127.0.0.1:<port> or localhost, a
//                 local Supabase only; preview/production:
//                 https://<project-ref>.supabase.co, a project listed for
//                 that environment below
//   SUPABASE_KEY  the project's publishable (anon) key. Keys that bypass
//                 row-level security (service_role, sb_secret_...) are
//                 refused outright.
//
// Problems are reported as codes only: no value ever appears in them, in
// logs or in responses. docs/backend-security.md explains each rule.

export const ENVIRONMENTS = Object.freeze(["development", "preview", "production"]);
export const FEATURES = Object.freeze(["participation", "contributions", "research_analytics"]);

// Which database each environment may use, checked here in the code on top
// of keeping the credentials apart in the infrastructure
// (docs/backend-security.md, "Ambienti separati"):
//   development -- a local Supabase only (http://127.0.0.1 or localhost)
//   preview     -- only a project listed in STAGING_SUPABASE_REFS
//   production  -- only a project listed in PRODUCTION_SUPABASE_REFS
// Both lists are empty: today no environment can reach a hosted project,
// even if someone configured one. A project ref is the subdomain of the
// project URL, not a secret; add it here, in a reviewed commit, when an
// environment is meant to use that project.
export const PRODUCTION_SUPABASE_REFS = Object.freeze([]); // le-luci-in-duomo, when it holds real data
export const STAGING_SUPABASE_REFS = Object.freeze([]); // a future staging project with synthetic data
if (PRODUCTION_SUPABASE_REFS.some((ref) => STAGING_SUPABASE_REFS.includes(ref))) {
  throw new Error("a Supabase project cannot be both staging and production");
}

const HOSTED = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/;
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/;

function keyKind(key) {
  if (key.startsWith("sb_secret_")) return "secret";
  if (key.startsWith("sb_publishable_")) return "publishable";
  const parts = key.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload && payload.role === "anon") return "anon_jwt";
      if (payload && payload.role) return "privileged_jwt";
    } catch {
      return "unknown";
    }
  }
  return "unknown";
}

export function loadConfig(env = {}) {
  const problems = [];
  const environment = ENVIRONMENTS.includes(env.MV_ENV) ? env.MV_ENV : null;
  if (!environment) problems.push(env.MV_ENV ? "mv_env_unknown" : "mv_env_missing");

  const requested = String(env.MV_FEATURES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = requested.filter((f) => !FEATURES.includes(f));
  if (unknown.length) problems.push("mv_features_unknown");

  let supabase = null;
  const url = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(env.SUPABASE_KEY || "");
  if (url || key) {
    const hosted = HOSTED.exec(url);
    const local = LOCAL.test(url);
    const kind = key ? keyKind(key) : null;
    if (!url) problems.push("supabase_url_missing");
    else if (!hosted && !local) problems.push("supabase_url_invalid");
    // each environment, its own databases only
    else if (environment === "development" && !local) problems.push("supabase_hosted_from_development");
    else if (environment !== "development" && local) problems.push("supabase_url_invalid");
    else if (hosted && environment === "preview" && !STAGING_SUPABASE_REFS.includes(hosted[1])) problems.push("supabase_project_not_allowed");
    else if (hosted && environment === "production" && !PRODUCTION_SUPABASE_REFS.includes(hosted[1])) problems.push("supabase_project_not_allowed");
    if (!key) problems.push("supabase_key_missing");
    else if (kind === "secret" || kind === "privileged_jwt") problems.push("supabase_key_privileged");
    else if (kind === "unknown") problems.push("supabase_key_unrecognized");
    if (hosted && environment !== "production" && PRODUCTION_SUPABASE_REFS.includes(hosted[1])) {
      problems.push("supabase_production_from_non_production");
    }
    if (!environment && url) problems.push("supabase_without_environment");
    if (url && key && !problems.some((p) => p.startsWith("supabase_"))) {
      supabase = Object.freeze({ url, key, keyKind: kind, local: Boolean(local) });
    }
  }

  const wanted = requested.filter((f) => FEATURES.includes(f));
  if (wanted.length && !supabase && !problems.some((p) => p.startsWith("supabase_"))) {
    problems.push("supabase_missing_for_features");
  }

  // any problem at all: every feature off (deny by default)
  const valid = problems.length === 0;
  const features = Object.freeze(Object.fromEntries(FEATURES.map((f) => [f, valid && wanted.includes(f)])));
  return Object.freeze({
    environment: environment || "unconfigured",
    valid,
    problems: Object.freeze(problems),
    features,
    supabase: valid ? supabase : null,
  });
}

// For a route: the feature must be on, or the request ends here.
export function featureEnabled(config, feature) {
  return Boolean(config && config.valid && config.features[feature]);
}
