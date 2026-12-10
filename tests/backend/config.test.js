import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, featureEnabled, FEATURES, MODULE_DATABASE, CONFIG_CODES, bindingShape, hostForm, SHAPES } from "../../backend/shared/config.js";

// a Hyperdrive binding as the runtime hands it to the Function: the fields
// of the official interface and connect(). Locally the host is
// <32 hex>.hyperdrive.local (verified); remotely its form is not documented
// and changed in December 2026.
const HD_HOST = "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local";
const binding = (module, { host = HD_HOST, user = MODULE_DATABASE[module].role } = {}) => ({
  connectionString: `postgresql://${user}:dev-password-never-real@${host}:5432/postgres?sslmode=disable`,
  host,
  port: 5432,
  user,
  password: "dev-password-never-real",
  database: "postgres",
  connect() {
    throw new Error("test: no socket");
  },
});
const allBindings = (opts) =>
  Object.fromEntries(Object.entries(MODULE_DATABASE).map(([module, { binding: name }]) => [name, binding(module, opts)]));
const allOff = (c) => FEATURES.every((f) => !featureEnabled(c, f));
// staging answers only on its own alias (see the staging tests below)
const STAGING_HOST = { MV_STAGING_HOST: "duomo-2026.mv-duomo.pages.dev" };

test("nothing configured: unconfigured, every feature off", () => {
  const c = loadConfig({});
  assert.equal(c.environment, "unconfigured");
  assert.equal(c.valid, false);
  assert.ok(allOff(c));
});

test("an environment alone is valid, with every feature off", () => {
  for (const env of ["development", "preview", "staging", "production"]) {
    const c = loadConfig(env === "staging" ? { MV_ENV: env, ...STAGING_HOST } : { MV_ENV: env }, { host: STAGING_HOST.MV_STAGING_HOST });
    assert.equal(c.valid, true, env);
    assert.ok(allOff(c));
  }
});

test("development, staging and production: each feature with its own Hyperdrive binding", () => {
  for (const env of ["development", "staging", "production"]) {
    const c = loadConfig({ MV_ENV: env, MV_FEATURES: " participation ", ...allBindings(), ...(env === "staging" ? STAGING_HOST : {}) }, { host: STAGING_HOST.MV_STAGING_HOST });
    assert.equal(c.valid, true, c.problems.join(","));
    assert.equal(featureEnabled(c, "participation"), true);
    assert.equal(featureEnabled(c, "contributions"), false);
    // only the database of a feature that is on is handed out
    assert.ok(c.databases.participation);
    assert.equal(c.databases.contributions, null);
  }
});

test("development: only Wrangler's exact local binding (the real values: role and <32 hex>.hyperdrive.local)", () => {
  const refused = ["127.0.0.1", "localhost", "db.abcdefghijklmnopqrst.supabase.co", "aws-0-eu-central-1.pooler.supabase.com", "A24F1290166C052848E2E0F8FB7F5746.hyperdrive.local", "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local.evil.example", "hyperdrive.local", ".hyperdrive.local", "x.hyperdrive.local"];
  for (const host of refused) {
    const c = loadConfig({ MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { host }) });
    assert.ok(c.problems.includes("participation_binding_not_hyperdrive"), host);
    assert.ok(allOff(c), host);
  }
  assert.equal(loadConfig({ MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation") }).valid, true);
});

test("staging and production: a Hyperdrive binding by its interface (connect() and its fields), whatever the host's name", () => {
  const cfg = (env, b) =>
    loadConfig({ MV_ENV: env, MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: b, ...(env === "staging" ? STAGING_HOST : {}) }, { host: STAGING_HOST.MV_STAGING_HOST });
  for (const env of ["staging", "production"]) {
    // the name is not documented: the form seen until December 2026, and others
    for (const host of [HD_HOST, "0123abcd-ef.hyperdrive.local", "a1b2c3d4e5f60718.hdrv-internal.example", "h-7f3a"]) {
      assert.equal(cfg(env, binding("participation", { host, user: "opaque-proxy-user" })).valid, true, `${env} ${host}`);
    }
    // a plain object from the configuration (no function possible), or incomplete
    const plain = JSON.parse(JSON.stringify(binding("participation", { user: "opaque-proxy-user" })));
    const without = (key) => {
      const b = binding("participation", { user: "opaque-proxy-user" });
      delete b[key];
      return b;
    };
    for (const [what, b] of [
      ["plain object, no connect()", plain],
      ["connect not a function", { ...binding("participation"), connect: "x" }],
      ["empty host", binding("participation", { host: "" })],
      ["no password", without("password")],
      ["empty password", { ...binding("participation"), password: "" }],
      ["no port", without("port")],
      ["port as text", { ...binding("participation"), port: "5432" }],
      ["empty connection string", { ...binding("participation"), connectionString: "" }],
      ["direct Supabase host", binding("participation", { host: "db.abcdefghijklmnopqrst.supabase.co" })],
      ["Supabase pooler host", binding("participation", { host: "aws-0-eu-central-1.pooler.supabase.com" })],
      ["localhost", binding("participation", { host: "localhost" })],
    ]) {
      const c = cfg(env, b);
      assert.ok(c.problems.includes("participation_binding_not_hyperdrive") || c.problems.includes("participation_binding_invalid"), `${env}: ${what}`);
      assert.ok(allOff(c), what);
    }
    // a recognisable wrong role is still refused, whatever the binding
    for (const user of ["postgres", "mv_contributions_backend", "mv_participation_owner"]) {
      assert.ok(cfg(env, binding("participation", { user })).problems.includes("participation_binding_wrong_role"), `${env} ${user}`);
    }
  }
});

test("preview: any database binding makes the configuration invalid", () => {
  const c = loadConfig({ MV_ENV: "preview", HYPERDRIVE_RESEARCH_ANALYTICS: binding("research_analytics") });
  assert.ok(c.problems.includes("research_analytics_binding_not_allowed"));
  assert.ok(allOff(c));
  const asked = loadConfig({ MV_ENV: "preview", MV_FEATURES: "participation" });
  assert.ok(asked.problems.includes("participation_binding_missing"));
});

test("production: several features at once", () => {
  const ok = loadConfig({ MV_ENV: "production", MV_FEATURES: "participation,research_analytics", ...allBindings() });
  assert.equal(ok.valid, true, ok.problems.join(","));
  assert.deepEqual(FEATURES.filter((f) => featureEnabled(ok, f)), ["participation", "research_analytics"]);
});

test("a binding must not name another role, in every environment", () => {
  for (const env of ["development", "staging", "production"]) {
    for (const user of ["postgres", "service_role", "anon", "mv_contributions_backend", "mv_participation_owner", "authenticator", "supabase_admin", "postgres.abcdefghijklmnopqrst", "mv_participation_backend.abc"]) {
      const c = loadConfig(
        { MV_ENV: env, MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { user }), ...(env === "staging" ? STAGING_HOST : {}) },
        { host: STAGING_HOST.MV_STAGING_HOST }
      );
      assert.ok(c.problems.includes("participation_binding_wrong_role"), `${env} ${user}`);
      assert.ok(allOff(c), user);
    }
  }
});

test("development: the binding carries the real local role, so it must be exactly the module's", () => {
  const ok = loadConfig({ MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { user: "mv_participation_backend.abcdefghijklmnopqrst" }) });
  assert.equal(ok.valid, true, ok.problems.join(","));
  for (const user of ["mv_participation_backend.ABCDEFGHIJKLMNOPQRST", "mv_participation_backend.abcdefghijklmnopqrst.x", "xmv_participation_backend", "a1b2c3d4e5f6", ""]) {
    const c = loadConfig({ MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { user }) });
    assert.equal(c.valid, false, user);
  }
});

test("staging and production: the proxy's opaque user is accepted, the database checks the login", () => {
  // what Hyperdrive hands a deployed Worker: credentials of its own proxy
  for (const user of ["a1b2c3d4e5f6a7b8", "hd_9f8e7d6c", "user-0123456789abcdef", "xmv_participation_backend", "mv_participation_backend", "mv_participation_backend.abcdefghijklmnopqrst"]) {
    for (const env of ["staging", "production"]) {
      const c = loadConfig(
        { MV_ENV: env, MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { user, host: "0123456789abcdef.hyperdrive.local" }), ...(env === "staging" ? STAGING_HOST : {}) },
        { host: STAGING_HOST.MV_STAGING_HOST }
      );
      assert.equal(c.valid, true, `${env} ${user}: ${c.problems}`);
      assert.ok(featureEnabled(c, "participation"));
    }
  }
});

test("bindingShape: closed categories, never the value", () => {
  const cases = [
    [{ user: "mv_participation_backend", host: HD_HOST }, { user: "module_role", host: "hyperdrive_local_32hex" }],
    [{ user: "mv_participation_backend.abcdefghijklmnopqrst", host: "x.hyperdrive.local" }, { user: "module_role_pooler", host: "hyperdrive_local_other" }],
    [{ user: "mv_contributions_backend", host: "db.abcdefghijklmnopqrst.supabase.co" }, { user: "other_module_role", host: "supabase_direct" }],
    [{ user: "postgres.abcdefghijklmnopqrst", host: "aws-1-eu-central-1.pooler.supabase.com" }, { user: "platform_role", host: "supabase_pooler" }],
    [{ user: "Zx81-opaque", host: "10.0.0.1" }, { user: "opaque", host: "ip_literal" }],
    [{ user: "", host: "localhost" }, { user: "empty", host: "localhost" }],
    [{ host: "example.org" }, { user: "empty", host: "other" }],
    [null, { user: "empty", host: "empty" }],
  ];
  for (const [b, expected] of cases) {
    const shape = bindingShape(b, "participation");
    assert.deepEqual(shape, expected, JSON.stringify(b));
    assert.ok(SHAPES.user.includes(shape.user) && SHAPES.host.includes(shape.host));
  }
});

test("incomplete or inconsistent configurations: everything off (fail-closed)", () => {
  const prod = allBindings();
  const cases = {
    "features without environment": { MV_FEATURES: "participation", ...prod },
    "unknown environment": { MV_ENV: "testing", MV_FEATURES: "participation", ...prod },
    "environment in capitals": { MV_ENV: "Production", MV_FEATURES: "participation", ...prod },
    "unknown feature next to a known one": { MV_ENV: "production", MV_FEATURES: "participation,surveys", ...prod },
    "feature without binding": { MV_ENV: "production", MV_FEATURES: "contributions" },
    "binding that is a string": { MV_ENV: "production", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: "postgresql://x" },
    "binding without connectionString": { MV_ENV: "production", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: { host: HD_HOST, user: "mv_participation_backend", database: "postgres" } },
    "old Data API settings still there": { MV_ENV: "production", MV_FEATURES: "participation", ...prod, SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co" },
    "old Data API key still there": { MV_ENV: "production", ...prod, SUPABASE_KEY: "anything" },
    "one bad binding among good ones": {
      MV_ENV: "production",
      MV_FEATURES: "participation",
      ...prod,
      HYPERDRIVE_CONTRIBUTIONS: binding("contributions", { user: "postgres" }),
    },
    "a binding in preview": { MV_ENV: "preview", ...prod },
    "direct host in development": { MV_ENV: "development", MV_FEATURES: "participation", ...allBindings({ host: "127.0.0.1" }) },
    "direct host in production": { MV_ENV: "production", MV_FEATURES: "participation", ...allBindings({ host: "db.abcdefghijklmnopqrst.supabase.co" }) },
  };
  for (const [name, env] of Object.entries(cases)) {
    const c = loadConfig(env);
    assert.equal(c.valid, false, name);
    assert.ok(allOff(c), name);
    assert.ok(FEATURES.every((f) => c.databases[f] === null), name);
  }
});

test("problems, and the configuration as JSON, never contain a credential", () => {
  const c = loadConfig({ MV_ENV: "production", MV_FEATURES: "participation", ...allBindings() });
  assert.equal(c.valid, true);
  const dump = JSON.stringify(c) + JSON.stringify(c.problems) + String(Object.keys(c));
  for (const leak of ["dev-password-never-real", "postgresql://", "hyperdrive.local"]) assert.ok(!dump.includes(leak), leak);
  const bad = loadConfig({ MV_ENV: "production", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding("participation", { user: "postgres" }) });
  assert.ok(!JSON.stringify(bad).includes("dev-password-never-real"));
});

test("the configuration is frozen", () => {
  const c = loadConfig({ MV_ENV: "development" });
  assert.throws(() => {
    c.features.participation = true;
  });
  assert.throws(() => {
    c.databases.participation = {};
  });
});

test("staging: the host is required and must be exactly MV_STAGING_HOST", () => {
  const env = { MV_ENV: "staging", MV_FEATURES: "participation", ...allBindings(), ...STAGING_HOST };
  assert.equal(loadConfig(env, { host: "duomo-2026.mv-duomo.pages.dev" }).valid, true);
  for (const host of [undefined, "", "lab-facciata.mv-duomo.pages.dev", "abc123.mv-duomo.pages.dev", "duomo-2026.mv-duomo.pages.dev.", "x.duomo-2026.mv-duomo.pages.dev"]) {
    const c = loadConfig(env, { host });
    assert.equal(c.valid, false, String(host));
    assert.deepEqual(c.problems, ["staging_host_mismatch"]);
    assert.ok(allOff(c));
    assert.equal(c.databases.participation, null);
  }
});

test("every code loadConfig reports is in CONFIG_CODES", () => {
  const cases = [
    {},
    { MV_ENV: "nope", MV_FEATURES: "nope", SUPABASE_KEY: "x" },
    { MV_ENV: "staging" },
    { MV_ENV: "staging", MV_STAGING_HOST: "bad host" },
    { MV_ENV: "production", MV_STAGING_HOST: "a.b" },
    { MV_ENV: "preview", ...allBindings() },
    { MV_ENV: "production", MV_FEATURES: "participation,contributions,research_analytics" },
    { MV_ENV: "production", ...allBindings({ user: "postgres" }) },
    { MV_ENV: "production", ...allBindings({ host: "db.example.supabase.co" }) },
    { MV_ENV: "production", HYPERDRIVE_PARTICIPATION: "postgresql://x" },
  ];
  const seen = new Set();
  for (const env of cases) for (const code of loadConfig(env, { host: "x.example" }).problems) seen.add(code);
  for (const code of seen) assert.ok(CONFIG_CODES.includes(code), code);
  assert.ok(seen.size >= 12);
});

test("hostForm (temporary diagnostics): closed tokens only, never a label of the host", () => {
  const FORM = /^labels=(0|1|2|3|4\+);local=[yn];internal=[yn];hyperdrive=[yn];hex32=[yn];ip240=[yn]$/;
  for (const [host, ip, expected] of [
    [HD_HOST, "240.0.0.7", "labels=3;local=y;internal=n;hyperdrive=y;hex32=y;ip240=y"],
    ["secretlabel.hdrv.cloudflare.internal", "10.0.0.1", "labels=4+;local=n;internal=y;hyperdrive=n;hex32=n;ip240=n"],
    ["h-7f3a", undefined, "labels=1;local=n;internal=n;hyperdrive=n;hex32=n;ip240=n"],
    ["", undefined, "labels=0;local=n;internal=n;hyperdrive=n;hex32=n;ip240=n"],
  ]) {
    const form = hostForm({ host, ip });
    assert.match(form, FORM);
    assert.equal(form, expected, host);
    // (the token names themselves aside: "local", "internal", "hyperdrive")
    for (const label of host.split(".").filter((l) => l.length > 2 && !["local", "internal", "hyperdrive"].includes(l))) assert.ok(!form.includes(label), label);
  }
  assert.match(hostForm(null), FORM);
});
