// The backend's configuration, read from the Cloudflare Pages environment
// (wrangler.toml / dashboard; .dev.vars and local Hyperdrive connection
// strings locally) and validated once per request. Fail-closed: anything
// missing, unknown, unsafe or inconsistent leaves every feature off and the
// API answers "disabled".
//
//   MV_ENV          development | preview | staging | production  (required)
//   MV_FEATURES     comma-separated: participation, contributions,
//                   research_analytics                    (default: none)
//   MV_STAGING_HOST staging only, required there: the one host name the
//                   staging deployment answers on (the branch alias,
//                   duomo-2026.mv-duomo.pages.dev). Compared with the host
//                   of the request's own URL, never with a header such as
//                   X-Forwarded-Host. Any other host (a deployment's hash
//                   URL, another branch's alias, a branch made from
//                   duomo-2026) and the configuration is invalid: every
//                   module off, no database. A guard against accidents, not
//                   a security boundary (docs/backend-staging-guide.md § 12).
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
//                  invalid (previews of branches without the staging
//                  configuration, e.g. lab-facciata)
//   staging     -- the Hyperdrive bindings of the staging project: the
//                  Preview environment of duomo-2026 declares MV_ENV=staging,
//                  and only on MV_STAGING_HOST (docs/backend-staging-guide.md)
//   production  -- the Hyperdrive bindings of the production configuration
// A binding's user, password and host are the PROXY's: Hyperdrive's
// endpoint inside the Worker, never the origin database's. They say
// nothing reliable about who the database will see:
//   development -- Wrangler connects straight to the local database, so
//                  the binding carries the real local role: it must be the
//                  module's own (mv_<module>_backend), on a
//                  <32 hex>.hyperdrive.local host;
//   staging, production -- the user is Hyperdrive's own (the first remote
//                  test found one that is not the module's role): only a
//                  recognisable OTHER role is refused. The binding must be
//                  a Hyperdrive binding as its official interface defines
//                  it: a connect() method and its fields (a plain object
//                  from the configuration, which can't hold a function, is
//                  refused). The host's NAME is not checked: Cloudflare
//                  documents it only as "a randomly generated hostname"; the
//                  *.hyperdrive.local form observed until 6 December 2026
//                  changed by 10 December (docs/backend-lessons.md § 3).
//                  A host recognisable as a direct database (Supabase,
//                  localhost) is still refused. This is a configuration
//                  check, not proof of identity.
// The identity of the login is checked by PostgreSQL itself, in every
// application function (session_user, migration
// 20261204150000_participation_identity): the authoritative check.
// bindingShape() describes user and host in closed categories, for the
// log, never their values. What a Worker can't see either: whether the
// binding leads to the local or the hosted database. Locally Wrangler
// proxies the local connection string behind the same kind of host, so the
// local/remote separation rests on configuration, not on this check:
// placeholder ids and local-only connection strings for development,
// the staging id only in [env.preview] of duomo-2026 (built only from that
// branch, scripts/build.py), the remote ids only in [env.production]
// (docs/backend-hyperdrive-setup.md, docs/backend-staging-guide.md § 12).
// Problems are codes only, from the closed list CONFIG_CODES: no value
// (host, user, password) appears in them, so they can be logged as they are.

export const ENVIRONMENTS = Object.freeze(["development", "preview", "staging", "production"]);
export const FEATURES = Object.freeze(["participation", "contributions", "research_analytics"]);

// the binding and the database role of each module
export const MODULE_DATABASE = Object.freeze({
  participation: Object.freeze({ binding: "HYPERDRIVE_PARTICIPATION", role: "mv_participation_backend", schema: "participation" }),
  contributions: Object.freeze({ binding: "HYPERDRIVE_CONTRIBUTIONS", role: "mv_contributions_backend", schema: "contributions" }),
  research_analytics: Object.freeze({ binding: "HYPERDRIVE_RESEARCH_ANALYTICS", role: "mv_research_analytics_backend", schema: "research_analytics" }),
});

// key-value storage of the modules that keep files: a Workers KV namespace
// binding, private, EU jurisdiction (Contributions' attachments). Allowed
// where a database is; one namespace per environment.
export const MODULE_STORAGE = Object.freeze({ contributions: "CONTRIBUTIONS_FILES" });
const STORAGE_CODES = ["storage_missing", "storage_not_allowed", "storage_invalid"];
const isStore = (b) => b && typeof b === "object" && ["put", "get", "delete", "list"].every((m) => typeof b[m] === "function");

// every code loadConfig can report: a closed list, nothing else is logged
const BINDING_CODES = ["binding_missing", "binding_not_allowed", "binding_invalid", "binding_wrong_role", "binding_not_hyperdrive"];
export const CONFIG_CODES = Object.freeze([
  "mv_env_missing",
  "mv_env_unknown",
  "mv_features_unknown",
  "legacy_supabase_settings",
  "staging_host_missing",
  "staging_host_invalid",
  "staging_host_mismatch",
  "staging_host_unexpected",
  ...FEATURES.flatMap((f) => BINDING_CODES.map((c) => `${f}_${c}`)),
  ...Object.keys(MODULE_STORAGE).flatMap((f) => STORAGE_CODES.map((c) => `${f}_${c}`)),
]);

// a host name as MV_STAGING_HOST may give it: lowercase labels, no port,
// no trailing dot, no scheme or path
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// databases allowed per environment (see above)
export const DATABASE_POLICY = Object.freeze({ development: "hyperdrive", preview: "none", staging: "hyperdrive", production: "hyperdrive" });

// settings of the previous Data API adapter: refused if still around
const LEGACY = ["SUPABASE_URL", "SUPABASE_KEY"];
// the host Wrangler hands to the Worker locally (verified, Wrangler 4.170):
// required in development only, where the binding's values are the real ones
const HYPERDRIVE_HOST = /^[0-9a-f]{32}\.hyperdrive\.local$/;
// the names Hyperdrive hosts had remotely until December 2026: a log
// category only (bindingShape), never a condition
const HYPERDRIVE_ANY = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.hyperdrive\.local$/;
// roles of the platform: never a module's binding
const PLATFORM_ROLES = /^(postgres|supabase_[a-z_]+|authenticator|anon|authenticated|service_role|pgbouncer|dashboard_user)(\.[a-z]{20})?$/;

// A binding's user and host in closed categories: what the log may say
// about them (never the value, never a hash of it).
export const SHAPES = Object.freeze({
  user: Object.freeze(["module_role", "module_role_pooler", "other_module_role", "platform_role", "empty", "opaque"]),
  host: Object.freeze(["hyperdrive_local_32hex", "hyperdrive_local_other", "supabase_direct", "supabase_pooler", "ip_literal", "localhost", "empty", "other"]),
});
export function bindingShape(binding, module) {
  const user = binding && typeof binding.user === "string" ? binding.user : "";
  const host = binding && typeof binding.host === "string" ? binding.host.toLowerCase() : "";
  const own = MODULE_DATABASE[module] ? MODULE_DATABASE[module].role : null;
  const role = bindingRole(user);
  const userShape = !user
    ? "empty"
    : role && role === own
      ? user === own
        ? "module_role"
        : "module_role_pooler"
      : /^mv_/.test(user)
        ? "other_module_role" // another module's role, an owner, or a malformed form of ours
        : PLATFORM_ROLES.test(user)
          ? "platform_role"
          : "opaque";
  const hostShape = !host
    ? "empty"
    : HYPERDRIVE_HOST.test(host)
      ? "hyperdrive_local_32hex"
      : HYPERDRIVE_ANY.test(host)
        ? "hyperdrive_local_other"
        : /\.pooler\.supabase\.com$/.test(host)
          ? "supabase_pooler"
          : /\.supabase\.co$/.test(host)
            ? "supabase_direct"
            : /^\d{1,3}(\.\d{1,3}){3}$|^\[?[0-9a-f:]+\]?$/.test(host)
              ? "ip_literal"
              : host === "localhost"
                ? "localhost"
                : "other";
  return { user: userShape, host: hostShape };
}

// Diagnostics, for a host that fits no category above ("other"): its
// structure in closed tokens, never its name. Temporary (staging test of
// December 2026): to be removed once the remote form is known.
export function hostForm(binding) {
  const host = binding && typeof binding.host === "string" ? binding.host.toLowerCase() : "";
  const labels = host ? host.split(".") : [];
  const yes = (v) => (v ? "y" : "n");
  return [
    `labels=${labels.length >= 4 ? "4+" : labels.length}`,
    `local=${yes(/\.local$/.test(host))}`,
    `internal=${yes(/\.internal$/.test(host))}`,
    `hyperdrive=${yes(host.includes("hyperdrive"))}`,
    `hex32=${yes(/^[0-9a-f]{32}$/.test(labels[0] || ""))}`,
    `ip240=${yes(binding && typeof binding.ip === "string" && /^(24[0-9]|25[0-5])\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(binding.ip))}`,
  ].join(";");
}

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

// a Hyperdrive binding as the runtime gives it (official interface: a
// connect() method, the connection fields): what staging and production
// require. Verified on workerd locally: connect() is on the prototype.
function isHyperdriveBinding(b) {
  return (
    typeof b.connect === "function" &&
    b.connectionString.length > 0 &&
    b.host.length > 0 &&
    b.user.length > 0 &&
    typeof b.password === "string" &&
    b.password.length > 0 &&
    Number.isInteger(b.port)
  );
}

// host: the host name of the request's own URL (new URL(request.url).hostname),
// which is what Cloudflare routed the request to; staging needs it
export function loadConfig(env = {}, { host } = {}) {
  const problems = [];
  const environment = ENVIRONMENTS.includes(env.MV_ENV) ? env.MV_ENV : null;
  if (!environment) problems.push(env.MV_ENV ? "mv_env_unknown" : "mv_env_missing");

  // staging answers only on its own alias; MV_STAGING_HOST anywhere else is
  // an inconsistency, not something to ignore
  const stagingHost = env.MV_STAGING_HOST;
  if (environment === "staging") {
    if (!stagingHost) problems.push("staging_host_missing");
    else if (typeof stagingHost !== "string" || !HOST_NAME.test(stagingHost)) problems.push("staging_host_invalid");
    else if (host !== stagingHost) problems.push("staging_host_mismatch");
  } else if (environment && stagingHost !== undefined) {
    problems.push("staging_host_unexpected");
  }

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
    // the proxy's properties (see above): strict where they are the real
    // local values, only what they can tell where they are Hyperdrive's
    const shape = bindingShape(binding, feature);
    const local = environment === "development";
    const wrongRole = local
      ? bindingRole(binding.user) !== role
      : shape.user === "other_module_role" || shape.user === "platform_role";
    if (wrongRole) {
      problems.push(`${feature}_binding_wrong_role`);
      continue;
    }
    // remotely: the interface, and never a host recognisable as a direct
    // database (no fallback to a direct connection); any other name passes
    const direct = ["supabase_direct", "supabase_pooler", "localhost"].includes(shape.host);
    if (local ? !HYPERDRIVE_HOST.test(binding.host) : !isHyperdriveBinding(binding) || direct) {
      problems.push(`${feature}_binding_not_hyperdrive`);
      continue;
    }
    databases[feature] = binding;
  }

  // the modules' object storage: required when the module is on, refused
  // where no database is allowed, and a real bucket binding
  const storage = {};
  for (const [feature, name] of Object.entries(MODULE_STORAGE)) {
    const bucket = env[name];
    storage[feature] = null;
    if (bucket === undefined) {
      if (requested.includes(feature)) problems.push(`${feature}_storage_missing`);
      continue;
    }
    if (policy === "none") {
      problems.push(`${feature}_storage_not_allowed`);
      continue;
    }
    if (!isStore(bucket)) {
      problems.push(`${feature}_storage_invalid`);
      continue;
    }
    storage[feature] = bucket;
  }

  // any problem at all: every feature off (deny by default)
  const valid = problems.length === 0;
  const features = Object.freeze(
    Object.fromEntries(
      FEATURES.map((f) => [f, valid && requested.includes(f) && databases[f] !== null && (!(f in MODULE_STORAGE) || storage[f] !== null)])
    )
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
  Object.defineProperty(config, "storage", {
    value: Object.freeze(Object.fromEntries(Object.keys(MODULE_STORAGE).map((f) => [f, features[f] ? storage[f] : null]))),
    enumerable: false,
  });
  return Object.freeze(config);
}

// For a route: the feature must be on, or the request ends here.
// For the log: the configuration's problems as one string of codes from
// CONFIG_CODES (anything else, which can't happen, becomes "unlisted")
export function problemCodes(config) {
  return (config && config.problems ? config.problems : []).map((c) => (CONFIG_CODES.includes(c) ? c : "unlisted")).join(",");
}

export function featureEnabled(config, feature) {
  return Boolean(config && config.valid && config.features[feature]);
}
