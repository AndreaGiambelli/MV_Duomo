import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, featureEnabled, FEATURES } from "../../backend/shared/config.js";
import { fakeJwt, DEV_KEY } from "./helpers.js";

const HOSTED = "https://abcdefghijklmnopqrst.supabase.co";

test("nothing configured: unconfigured, every feature off", () => {
  const c = loadConfig({});
  assert.equal(c.environment, "unconfigured");
  assert.equal(c.valid, false);
  assert.equal(c.supabase, null);
  for (const f of FEATURES) assert.equal(featureEnabled(c, f), false);
});

test("an environment alone is valid, with every feature off", () => {
  for (const env of ["development", "preview", "production"]) {
    const c = loadConfig({ MV_ENV: env });
    assert.equal(c.valid, true);
    assert.deepEqual(Object.values(c.features), [false, false, false]);
  }
});

test("unknown environment or feature: invalid, everything off", () => {
  assert.equal(loadConfig({ MV_ENV: "staging" }).valid, false);
  const c = loadConfig({ MV_ENV: "development", MV_FEATURES: "participation,surveys", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_KEY: DEV_KEY });
  assert.equal(c.valid, false);
  assert.equal(featureEnabled(c, "participation"), false);
});

test("a feature needs Supabase settings", () => {
  const c = loadConfig({ MV_ENV: "production", MV_FEATURES: "participation" });
  assert.deepEqual(c.problems, ["supabase_missing_for_features"]);
  assert.equal(featureEnabled(c, "participation"), false);
});

test("a complete development configuration turns on what it lists, nothing else", () => {
  const c = loadConfig({ MV_ENV: "development", MV_FEATURES: " participation ", SUPABASE_URL: "http://127.0.0.1:54321/", SUPABASE_KEY: DEV_KEY });
  assert.equal(c.valid, true);
  assert.equal(featureEnabled(c, "participation"), true);
  assert.equal(featureEnabled(c, "contributions"), false);
  assert.equal(c.supabase.url, "http://127.0.0.1:54321");
  assert.equal(c.supabase.keyKind, "publishable");
});

test("keys that bypass row level security are refused", () => {
  for (const key of ["sb_secret_abcdefghijklmnop", fakeJwt({ role: "service_role" }), fakeJwt({ role: "supabase_admin" })]) {
    const c = loadConfig({ MV_ENV: "production", MV_FEATURES: "participation", SUPABASE_URL: HOSTED, SUPABASE_KEY: key });
    assert.ok(c.problems.includes("supabase_key_privileged"));
    assert.equal(c.supabase, null);
    assert.equal(featureEnabled(c, "participation"), false);
  }
  const anon = loadConfig({ MV_ENV: "production", SUPABASE_URL: HOSTED, SUPABASE_KEY: fakeJwt({ role: "anon" }) });
  assert.equal(anon.valid, true);
  assert.equal(anon.supabase.keyKind, "anon_jwt");
  assert.ok(loadConfig({ MV_ENV: "production", SUPABASE_URL: HOSTED, SUPABASE_KEY: "not-a-key" }).problems.includes("supabase_key_unrecognized"));
});

test("plain http and non-Supabase hosts only for a local database in development", () => {
  for (const env of ["preview", "production"]) {
    const c = loadConfig({ MV_ENV: env, SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_KEY: DEV_KEY });
    assert.ok(c.problems.includes("supabase_url_invalid"));
  }
  assert.ok(loadConfig({ MV_ENV: "production", SUPABASE_URL: "https://evil.example.com", SUPABASE_KEY: DEV_KEY }).problems.includes("supabase_url_invalid"));
  assert.ok(loadConfig({ MV_ENV: "production", SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co.evil.com", SUPABASE_KEY: DEV_KEY }).problems.includes("supabase_url_invalid"));
});

test("development and preview may not reach a production project", async () => {
  // PRODUCTION_SUPABASE_REFS is frozen and empty in the repository: check the rule
  // through a module copy with one ref in the list
  const src = (await import("node:fs")).readFileSync(new URL("../../backend/shared/config.js", import.meta.url), "utf8");
  const patched = src.replace("Object.freeze([])", 'Object.freeze(["abcdefghijklmnopqrst"])');
  const mod = await import("data:text/javascript," + encodeURIComponent(patched));
  for (const env of ["development", "preview"]) {
    const c = mod.loadConfig({ MV_ENV: env, SUPABASE_URL: HOSTED, SUPABASE_KEY: DEV_KEY });
    assert.ok(c.problems.includes("supabase_production_from_non_production"));
    assert.equal(c.supabase, null);
  }
  assert.equal(mod.loadConfig({ MV_ENV: "production", SUPABASE_URL: HOSTED, SUPABASE_KEY: DEV_KEY }).valid, true);
});

test("problems never contain the values", () => {
  const secret = "sb_secret_THIS_MUST_NOT_LEAK";
  const c = loadConfig({ MV_ENV: "production", SUPABASE_URL: "https://leaky-host.example", SUPABASE_KEY: secret });
  const dump = JSON.stringify(c);
  assert.ok(!dump.includes("THIS_MUST_NOT_LEAK"));
  assert.ok(!dump.includes("leaky-host"));
});

test("the configuration is frozen", () => {
  const c = loadConfig({ MV_ENV: "development" });
  assert.throws(() => {
    "use strict";
    c.features.participation = true;
  });
});
