// The backend's configuration, read from the Cloudflare Pages environment
// (wrangler.toml / dashboard; .dev.vars and local Hyperdrive connection
// strings locally) and validated once per request. Fail-closed: anything
// missing, unknown, unsafe or inconsistent leaves every feature off and the
// API answers "disabled".
//
//   MV_ENV          development | preview | staging | production  (required)
//   MV_FEATURES     comma-separated: participation, contributions,
//                   research_analytics                    (default: none)
//   HYPERDRIVE_PARTICIPATION, HYPERDRIVE_CONTRIBUTIONS,
//   HYPERDRIVE_RESEARCH_ANALYTICS
//                   Hyperdrive bindings, one per module, each connecting as
//                   that module's backend role (mv_<module>_backend). No
//                   database credential is ever an environment variable.
//
// Which database each environment may use is decided here, in the code, on
// top of keeping the bindings apart in the infrastructure; each module's
// database also checks MV_ENV against its own protected marker:
//   development -- the Hyperdrive bindings of wrangler.toml, which locally
//                  point at the local Supabase
//   preview     -- none: any database binding makes the configuration
//                  invalid (the default for previews)
//   staging     -- the Hyperdrive bindings of the staging project: a
//                  preview becomes staging only by declaring MV_ENV=staging
//                  (docs/backend-staging-guide.md)
//   production  -- the Hyperdrive bindings of the production configuration
// Every binding must be a real Hyperdrive binding (host
// <32 hex>.hyperdrive.local, a plain object or JSON variable is refused)
// connecting as its module's role. What a Worker can't see: whether the
// binding leads to the local or the hosted database. Locally Wrangler
// proxies the local connection string behind the same kind of host, so the
// local/remote separation rests on configuration, not on this check:
// placeholder ids and local-only connection strings for development,
// hyperdrive = [] for preview, the remote ids only in [env.production]
// (docs/backend-hyperdrive-setup.md).
// Problems are codes only: no value (host, user, password) appears in them.

export const ENVIRONMENTS = Object.freeze(["development", "preview", "staging", "production"]);
export const FEATURES = Object.freeze(["participation", "contributions", "research_analytics"]);

// the binding and the database role of each module
export const MODULE_DATABASE = Object.freeze({
  participation: Object.freeze({ binding: "HYPERDRIVE_PARTICIPATION", role: "mv_participation_backend", schema: "participation" }),
  contributions: Object.freeze({ binding: "HYPERDRIVE_CONTRIBUTIONS", role: "mv_contributions_backend", schema: "contributions" }),
  research_analytics: Object.freeze({ binding: "HYPERDRIVE_RESEARCH_ANALYTICS", role: "mv_research_analytics_backend", schema: "research_analytics" }),
});

// databases allowed per environment (see above)
export const DATABASE_POLICY = Object.freeze({ development: "hyperdrive", preview: "none", staging: "hyperdrive", production: "hyperdrive" });

// settings of the previous Data API adapter: refused if still around
const LEGACY = ["SUPABASE_URL", "SUPABASE_KEY"];
// the host a Hyperdrive binding hands to the Worker, local and remote alike
const HYPERDRIVE_HOST = /^[0-9a-f]{32}\.hyperdrive\.local$/;

// The user a binding connects as: the module's role, or, through Supabase's
// session pooler (Supavisor), "<role>.<project ref>" (20 lowercase letters)
export function bindingRole(user) {
  const m = /^(mv_[a-z_]+_backend)(?:\.[a-z]{20})?$/.exec(typeof user === "string" ? user : "");
  return m ? m[1] : null;
}

function isBinding(b) {
  return (
    b &&
    typeof b === "object" &&
    typeof b.connectionString === "string" &&
    typeof b.host === "string" &&
    typeof b.user === "string" &&
    typeof b.database === "string"
  );
}

export function loadConfig(env = {}) {
  const problems = [];
  const environment = ENVIRONMENTS.includes(env.MV_ENV) ? env.MV_ENV : null;
  if (!environment) problems.push(env.MV_ENV ? "mv_env_unknown" : "mv_env_missing");

  const requested = String(env.MV_FEATURES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (requested.some((f) => !FEATURES.includes(f))) problems.push("mv_features_unknown");
  if (LEGACY.some((name) => env[name])) problems.push("legacy_supabase_settings");

  const policy = environment ? DATABASE_POLICY[environment] : "none";
  const databases = {};
  for (const [feature, { binding: name, role }] of Object.entries(MODULE_DATABASE)) {
    const binding = env[name];
    databases[feature] = null;
    if (binding === undefined) {
      if (requested.includes(feature)) problems.push(`${feature}_binding_missing`);
      continue;
    }
    // any database binding in an environment that may have none
    if (policy === "none") {
      problems.push(`${feature}_binding_not_allowed`);
      continue;
    }
    if (!isBinding(binding)) {
      problems.push(`${feature}_binding_invalid`);
      continue;
    }
    // the module's own role, never another module's, never a platform role
    if (bindingRole(binding.user) !== role) {
      problems.push(`${feature}_binding_wrong_role`);
      continue;
    }
    if (!HYPERDRIVE_HOST.test(binding.host)) {
      problems.push(`${feature}_binding_not_hyperdrive`);
      continue;
    }
    databases[feature] = binding;
  }

  // any problem at all: every feature off (deny by default)
  const valid = problems.length === 0;
  const features = Object.freeze(
    Object.fromEntries(FEATURES.map((f) => [f, valid && requested.includes(f) && databases[f] !== null]))
  );
  // only the databases of features that are on are handed out, on a
  // non-enumerable property: a JSON.stringify of the configuration never
  // shows a binding, and so never a connection string
  const config = {
    environment: environment || "unconfigured",
    valid,
    problems: Object.freeze(problems),
    features,
  };
  Object.defineProperty(config, "databases", {
    value: Object.freeze(Object.fromEntries(FEATURES.map((f) => [f, features[f] ? databases[f] : null]))),
    enumerable: false,
  });
  return Object.freeze(config);
}

// For a route: the feature must be on, or the request ends here.
export function featureEnabled(config, feature) {
  return Boolean(config && config.valid && config.features[feature]);
}
