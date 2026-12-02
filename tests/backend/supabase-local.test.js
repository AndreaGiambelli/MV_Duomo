// The adapter against a real local Supabase (supabase start), with the
// development key it prints. Skipped unless both variables are set:
//
//   SUPABASE_LOCAL_URL=http://127.0.0.1:54321 \
//   SUPABASE_LOCAL_KEY=<local publishable/anon key> npm test
//
// Requires the migrations in supabase/migrations applied locally
// (api.ping). Refuses anything that isn't a local address, so it can never
// run against a hosted project.

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../backend/shared/config.js";
import { createSupabaseClient } from "../../backend/shared/supabase.js";

const url = process.env.SUPABASE_LOCAL_URL;
const key = process.env.SUPABASE_LOCAL_KEY;
const local = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url || "");

test("local Supabase: api.ping() answers 'ok' through the adapter", { skip: !url || !key ? "SUPABASE_LOCAL_URL/KEY not set (no local Supabase)" : !local ? "not a local address" : false }, async () => {
  const config = loadConfig({ MV_ENV: "development", SUPABASE_URL: url, SUPABASE_KEY: key });
  assert.equal(config.valid, true, config.problems.join(","));
  const db = createSupabaseClient(config.supabase, { allow: ["ping"] });
  assert.equal(await db.rpc("ping"), "ok");
});
