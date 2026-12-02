import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadConfig, featureEnabled, FEATURES, PRODUCTION_SUPABASE_REFS, STAGING_SUPABASE_REFS } from "../../backend/shared/config.js";
import { fakeJwt, DEV_KEY } from "./helpers.js";

const PROD_REF = "abcdefghijklmnopqrst";
const STAGING_REF = "stagingstagingstagin"; // project refs are 20 characters
const PROD = `https://${PROD_REF}.supabase.co`;
const STAGING = `https://${STAGING_REF}.supabase.co`;
const LOCAL = "http://127.0.0.1:54321";
// fake secret-style keys, assembled at runtime so that no literal that looks
// like a real secret sits in the repository (structure.test.js scans for them)
const FAKE_SECRET = (tail) => ["sb", "secret", tail].join("_");

// config.js with project lists filled in (the real file keeps them empty)
const SOURCE = readFileSync(new URL("../../backend/shared/config.js", import.meta.url), "utf8");
async function configWith({ production = [], staging = [] }) {
  const src = SOURCE.replace(
    "export const PRODUCTION_SUPABASE_REFS = Object.freeze([]);",
    `export const PRODUCTION_SUPABASE_REFS = Object.freeze(${JSON.stringify(production)});`
  ).replace("export const STAGING_SUPABASE_REFS = Object.freeze([]);", `export const STAGING_SUPABASE_REFS = Object.freeze(${JSON.stringify(staging)});`);
  return import("data:text/javascript," + encodeURIComponent(src));
}
const allOff = (c) => FEATURES.every((f) => !featureEnabled(c, f));

test("the repository ships with no hosted project allowed anywhere", () => {
  assert.deepEqual([...PRODUCTION_SUPABASE_REFS], []);
  assert.deepEqual([...STAGING_SUPABASE_REFS], []);
  for (const env of ["preview", "production"]) {
    const c = loadConfig({ MV_ENV: env, MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY });
    assert.ok(c.problems.includes("supabase_project_not_allowed"), env);
    assert.ok(allOff(c));
  }
});

test("nothing configured: unconfigured, every feature off", () => {
  const c = loadConfig({});
  assert.equal(c.environment, "unconfigured");
  assert.equal(c.valid, false);
  assert.equal(c.supabase, null);
  assert.ok(allOff(c));
});

test("an environment alone is valid, with every feature off", () => {
  for (const env of ["development", "preview", "production"]) {
    const c = loadConfig({ MV_ENV: env });
    assert.equal(c.valid, true);
    assert.ok(allOff(c));
  }
});

test("development: a local Supabase only", async () => {
  const ok = loadConfig({ MV_ENV: "development", MV_FEATURES: " participation ", SUPABASE_URL: LOCAL + "/", SUPABASE_KEY: DEV_KEY });
  assert.equal(ok.valid, true);
  assert.equal(featureEnabled(ok, "participation"), true);
  assert.equal(featureEnabled(ok, "contributions"), false);
  assert.equal(ok.supabase.url, LOCAL);
  // a hosted project, even one listed for production or staging: refused
  const m = await configWith({ production: [PROD_REF], staging: [STAGING_REF] });
  for (const url of [PROD, STAGING]) {
    const c = m.loadConfig({ MV_ENV: "development", MV_FEATURES: "participation", SUPABASE_URL: url, SUPABASE_KEY: DEV_KEY });
    assert.ok(c.problems.includes("supabase_hosted_from_development"), url);
    assert.ok(allOff(c));
  }
});

test("preview: only a staging project, never production, never local", async () => {
  const m = await configWith({ production: [PROD_REF], staging: [STAGING_REF] });
  const staging = m.loadConfig({ MV_ENV: "preview", MV_FEATURES: "participation", SUPABASE_URL: STAGING, SUPABASE_KEY: DEV_KEY });
  assert.equal(staging.valid, true);
  const prod = m.loadConfig({ MV_ENV: "preview", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY });
  assert.ok(prod.problems.includes("supabase_project_not_allowed"));
  assert.ok(prod.problems.includes("supabase_production_from_non_production"));
  assert.ok(allOff(prod));
  const local = m.loadConfig({ MV_ENV: "preview", SUPABASE_URL: LOCAL, SUPABASE_KEY: DEV_KEY });
  assert.ok(local.problems.includes("supabase_url_invalid"));
});

test("production: only a production project", async () => {
  const m = await configWith({ production: [PROD_REF], staging: [STAGING_REF] });
  const ok = m.loadConfig({ MV_ENV: "production", MV_FEATURES: "participation,research_analytics", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY });
  assert.equal(ok.valid, true);
  assert.deepEqual(FEATURES.filter((f) => featureEnabled(ok, f)), ["participation", "research_analytics"]);
  const staging = m.loadConfig({ MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: STAGING, SUPABASE_KEY: DEV_KEY });
  assert.ok(staging.problems.includes("supabase_project_not_allowed"));
  assert.ok(allOff(staging));
  assert.ok(m.loadConfig({ MV_ENV: "production", SUPABASE_URL: LOCAL, SUPABASE_KEY: DEV_KEY }).problems.includes("supabase_url_invalid"));
});

test("a project in both lists stops the module from loading", async () => {
  await assert.rejects(configWith({ production: [PROD_REF], staging: [PROD_REF] }), /both staging and production/);
});

test("incomplete or inconsistent configurations: everything off (fail-closed)", async () => {
  const m = await configWith({ production: [PROD_REF] });
  const cases = {
    "features without environment": { MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY },
    "unknown environment": { MV_ENV: "staging", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY },
    "environment in capitals": { MV_ENV: "Production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY },
    "unknown feature next to a known one": { MV_ENV: "production", MV_FEATURES: "participation,surveys", SUPABASE_URL: PROD, SUPABASE_KEY: DEV_KEY },
    "features without Supabase": { MV_ENV: "production", MV_FEATURES: "participation" },
    "URL without key": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD },
    "key without URL": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_KEY: DEV_KEY },
    "empty key": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: "" },
    "URL with a path": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD + "/rest/v1", SUPABASE_KEY: DEV_KEY },
    "lookalike host": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: `https://${PROD_REF}.supabase.co.evil.com`, SUPABASE_KEY: DEV_KEY },
    "plain http to a hosted project": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: `http://${PROD_REF}.supabase.co`, SUPABASE_KEY: DEV_KEY },
    "secret key": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: FAKE_SECRET("abcdefghijklmnop") },
    "service_role JWT": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: fakeJwt({ role: "service_role" }) },
    "other privileged JWT": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: fakeJwt({ role: "supabase_admin" }) },
    "unrecognized key": { MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: PROD, SUPABASE_KEY: "not-a-key" },
  };
  for (const [name, env] of Object.entries(cases)) {
    const c = m.loadConfig(env);
    assert.equal(c.valid, false, name);
    assert.equal(c.supabase, null, name);
    assert.ok(allOff(c), name);
  }
  // a legacy anon JWT is accepted where the project is allowed
  const anon = m.loadConfig({ MV_ENV: "production", SUPABASE_URL: PROD, SUPABASE_KEY: fakeJwt({ role: "anon" }) });
  assert.equal(anon.valid, true);
  assert.equal(anon.supabase.keyKind, "anon_jwt");
});

test("problems never contain the values", () => {
  const secret = FAKE_SECRET("THIS_MUST_NOT_LEAK");
  const c = loadConfig({ MV_ENV: "production", SUPABASE_URL: "https://leaky-host.example", SUPABASE_KEY: secret });
  const dump = JSON.stringify(c);
  assert.ok(!dump.includes("THIS_MUST_NOT_LEAK"));
  assert.ok(!dump.includes("leaky-host"));
});

test("the configuration is frozen", () => {
  const c = loadConfig({ MV_ENV: "development" });
  assert.throws(() => {
    c.features.participation = true;
  });
});
