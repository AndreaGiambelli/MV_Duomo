// The poll's tables and functions in the real local Supabase, through the
// real adapter logged in as mv_participation_backend (password checked).
// Every test uses polls of its own (mv-test-*), created and removed here:
// the article's poll (riaccendere-2026) is not touched.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { localStatus, sql, dockerAvailable, DB_CONTAINER } from "./helpers.js";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const MODULES = Object.keys(MODULE_DATABASE);
const PASSWORDS = Object.fromEntries(MODULES.map((m) => [m, randomBytes(18).toString("base64url")]));
const CHOICES = ["permanente", "occasioni", "no", "indeciso"];
const binding = (m) => ({
  connectionString: `postgresql://${MODULE_DATABASE[m].role}:${PASSWORDS[m]}@127.0.0.1:54322/postgres`,
  host: "127.0.0.1",
  user: MODULE_DATABASE[m].role,
  database: "postgres",
});
// the adapter as the backend uses it: the environment comes first. db()
// is a development deployment; dbAs("staging") another one
const dbAs = (env) => {
  const d = createModuleDatabase(binding("participation"), { module: "participation", allow: ["poll_state", "cast_vote"] });
  return { call: (fn, params, opts) => d.call(fn, [env, ...params], opts) };
};
const db = () => dbAs("development");
// the poll's environment marker, written as the module's owner (the
// administrative role); null removes it
function setMarker(environment, enabled = true) {
  sql(environment === null
    ? "set role mv_participation_owner; delete from participation.settings;"
    : `set role mv_participation_owner;
       insert into participation.settings (singleton, environment, operations_enabled) values (true, '${environment}', ${enabled})
       on conflict (singleton) do update set environment = excluded.environment, operations_enabled = excluded.operations_enabled;`);
}
const key = () => "\\x" + randomBytes(32).toString("hex");
const as = (m, q) => sql(q, { user: MODULE_DATABASE[m].role, password: PASSWORDS[m], allowError: true });

function newPoll(id, { cap = 10000, closed = false, opensIn = null, closesIn = null } = {}) {
  sql(`delete from participation.polls where id = '${id}';
       insert into participation.polls (id, choices, closed, max_votes_per_minute, opens_at, closes_at)
       values ('${id}', array['permanente','occasioni','no','indeciso'], ${closed}, ${cap},
               ${opensIn === null ? "null" : `now() + interval '${opensIn} seconds'`},
               ${closesIn === null ? "null" : `now() + interval '${closesIn} seconds'`});`);
  return id;
}
const rows = (id) => sql(`select count(*) from participation.votes where poll_id = '${id}';`).out;

before(() => {
  if (!status) return;
  for (const m of MODULES) sql(`alter role ${MODULE_DATABASE[m].role} password '${PASSWORDS[m]}';`);
  setMarker("development");
});
after(() => {
  if (status) {
    setMarker("development");
    sql("drop trigger if exists mv_test_fail on participation.daily_totals; drop function if exists participation.mv_test_fail();", { allowError: true });
    sql("delete from participation.polls where id like 'mv-test-%';", { allowError: true });
  }
});

// votes cast `daysAgo` days ago (UTC), inserted directly as for an old poll
function oldVotes(id, daysAgo, choices, { synthetic = false } = {}) {
  const values = choices
    .map((c) => `('${id}', '\\x${randomBytes(32).toString("hex")}', '${c}', ((now() at time zone 'utc')::date - ${daysAgo}), ${synthetic})`)
    .join(",");
  sql(`insert into participation.votes (poll_id, dedupe_key, choice, cast_on, synthetic) values ${values};`);
}
// the administrative operation, as the module's owner
const aggregate = (id, keep = "") =>
  sql(`set role mv_participation_owner; select participation.aggregate_expired('${id}'${keep ? `, ${keep}` : ""});`, { allowError: true });
const individual = (id) => Number(sql(`select count(*) from participation.votes where poll_id = '${id}';`).out);
const daily = (id) => sql(`select coalesce(string_agg(format('%s:%s:%s', (now() at time zone 'utc')::date - day, choice, votes), ',' order by day desc, choice), '') from participation.daily_totals where poll_id = '${id}';`).out;

test("P1. schema: tables owned by the module, RLS forced, nothing granted on them", { skip }, () => {
  const t = sql(`select string_agg(format('%s %s %s %s', c.relname, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity), ',' order by c.relname)
                 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'participation' and c.relkind = 'r';`).out;
  assert.equal(t, "daily_totals mv_participation_owner t t,polls mv_participation_owner t t,settings mv_participation_owner t t,vote_rate mv_participation_owner t t,votes mv_participation_owner t t");
  // what a vote row holds: nothing more
  const cols = sql(`select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'participation' and table_name = 'votes';`).out;
  assert.equal(cols, "poll_id,dedupe_key,choice,cast_on,synthetic");
  for (const role of [...MODULES.map((m) => MODULE_DATABASE[m].role), "anon", "authenticated", "service_role", "authenticator"]) {
    for (const table of ["polls", "votes", "vote_rate", "daily_totals", "settings"]) {
      const p = sql(`select has_table_privilege('${role}', 'participation.${table}', 'SELECT') or has_table_privilege('${role}', 'participation.${table}', 'INSERT') or has_table_privilege('${role}', 'participation.${table}', 'UPDATE') or has_table_privilege('${role}', 'participation.${table}', 'DELETE');`).out;
      assert.equal(p, "f", `${role} on ${table}`);
    }
  }
});

test("P2. functions: two for the poll's backend role, nothing for anyone else", { skip }, () => {
  const fns = {
    poll_state: "participation.poll_state(text, text, bytea, boolean)",
    cast_vote: "participation.cast_vote(text, text, text, bytea)",
    blocked: "participation.blocked(text)",
    results_of: "participation.results_of(text, text[])",
    state_of: "participation.state_of(participation.polls)",
    counts_of: "participation.counts_of(text)",
    aggregate_expired: "participation.aggregate_expired(text, integer)",
  };
  for (const role of [...MODULES.map((m) => MODULE_DATABASE[m].role), "anon", "authenticated", "service_role", "authenticator", "public"]) {
    for (const [name, sig] of Object.entries(fns)) {
      const can = role === "public"
        ? sql(`select count(*) > 0 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = '${sig}'::regprocedure and a.grantee = 0;`).out
        : sql(`select has_function_privilege('${role}', '${sig}', 'EXECUTE');`).out;
      const expected = role === "mv_participation_backend" && ["poll_state", "cast_vote"].includes(name);
      assert.equal(can, expected ? "t" : "f", `${role} -> ${name}`);
    }
  }
  // definer functions: owned by the module's owner, pinned search_path
  const defs = sql(`select string_agg(format('%s %s %s', p.proname, pg_get_userbyid(p.proowner), array_to_string(p.proconfig, ';')), ',' order by p.proname)
                    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'participation' and p.prosecdef;`).out;
  assert.equal(defs, 'cast_vote mv_participation_owner search_path="",classify_synthetic mv_participation_owner search_path="",poll_state mv_participation_owner search_path=""');
});

test("P3. the backend role: functions only; no table, no other module, no escalation", { skip }, () => {
  const id = newPoll("mv-test-priv");
  for (const q of [
    "select * from participation.votes;",
    "select * from participation.polls;",
    "insert into participation.votes values ('mv-test-priv', '\\x00', 'no', current_date, false);",
    "update participation.polls set closed = false;",
    "delete from participation.vote_rate;",
    "select participation.results_of('mv-test-priv', array['no']);",
    "set role mv_participation_owner;",
    "select contributions.ping();",
    "select research_analytics.ping();",
    "create table participation.mine (id int);",
  ]) {
    const r = as("participation", q);
    assert.equal(r.ok, false, q);
  }
  // the other modules' roles can't call the poll
  for (const m of ["contributions", "research_analytics"]) {
    const r = as(m, `select participation.poll_state('development', '${id}', null, true);`);
    assert.equal(r.ok, false, m);
    assert.match(r.err, /permission denied/);
  }
  assert.equal(as("participation", `select participation.poll_state('development', '${id}', null, true)->>'state';`).out, "open");
});

test("P4. a valid vote for every answer; invalid answers, keys and polls refused", { skip }, async () => {
  const id = newPoll("mv-test-basic");
  for (const choice of CHOICES) {
    const r = await db().call("cast_vote", [id, choice, key()]);
    assert.equal(r.status, "accepted", choice);
    assert.equal(r.vote, choice);
  }
  assert.equal(rows(id), "4");
  for (const choice of ["maybe", "", "NO", "no ", "no'; drop table participation.votes; --", null]) {
    assert.equal((await db().call("cast_vote", [id, choice, key()])).status, "invalid_choice", String(choice));
  }
  assert.equal((await db().call("cast_vote", [id, "no", "\\x00"])).status, "invalid_key");
  assert.equal((await db().call("cast_vote", [id, "no", null])).status, "invalid_key");
  assert.equal((await db().call("cast_vote", ["mv-test-none", "no", key()])).status, "not_found");
  assert.deepEqual(await db().call("poll_state", ["mv-test-none", null, true]), { status: "ok", found: false });
  assert.equal(rows(id), "4", "nothing else was written");
  // the table survived the injection attempt
  assert.equal(sql("select count(*) > 0 from participation.polls;").out, "t");
});

test("P5. closed, not yet open, closing time passed", { skip }, async () => {
  for (const [id, opts, state] of [
    ["mv-test-closed", { closed: true }, "closed"],
    ["mv-test-later", { opensIn: 3600 }, "not_open"],
    ["mv-test-past", { closesIn: -1 }, "closed"],
  ]) {
    if (opts.closesIn === -1) {
      newPoll(id);
      sql(`update participation.polls set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = '${id}';`);
    } else newPoll(id, opts);
    assert.equal((await db().call("cast_vote", [id, "no", key()])).status, state, id);
    assert.equal((await db().call("poll_state", [id, null, false])).state, state);
    assert.equal(rows(id), "0");
  }
});

test("P6. same key: one vote, the original answer stands", { skip }, async () => {
  const id = newPoll("mv-test-dup");
  const k = key();
  assert.equal((await db().call("cast_vote", [id, "no", k])).status, "accepted");
  const again = await db().call("cast_vote", [id, "permanente", k]);
  assert.deepEqual([again.status, again.vote], ["duplicate", "no"]);
  // an existing key is recognised even with an invalid answer
  assert.equal((await db().call("cast_vote", [id, "maybe", k])).status, "duplicate");
  const st = await db().call("poll_state", [id, k, false]);
  assert.equal(st.vote, "no");
  assert.ok(st.results, "results for a key that has voted");
  assert.equal((await db().call("poll_state", [id, key(), false])).results, null, "no results for a key that hasn't");
  assert.equal(rows(id), "1");
});

// at most `limit` calls at a time, like Hyperdrive's pool in front of the
// role's CONNECTION LIMIT (locally there is no pool: each call connects)
async function pooled(tasks, limit) {
  const out = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]().then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
      }
    })
  );
  return out;
}

test("P7. concurrency: same key -> one row; 400 distinct keys -> 400 rows, consistent counts", { skip, timeout: 180000 }, async () => {
  const id = newPoll("mv-test-race");
  // a burst of 40 at once with one key (beyond the connection limit of 6:
  // some are refused, cleanly, and write nothing)
  const k = key();
  const burst = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => db().call("cast_vote", [id, CHOICES[i % 4], k])));
  const answered = burst.filter((b) => b.status === "fulfilled").map((b) => b.value);
  assert.equal(answered.filter((r) => r.status === "accepted").length, 1);
  const winner = answered.find((r) => r.status === "accepted").vote;
  assert.ok(answered.every((r) => r.vote === winner), "every answer reports the one vote recorded");
  assert.ok(burst.filter((b) => b.status === "rejected").every((b) => b.reason.status === 503), "refusals are clean 503s");
  assert.equal(rows(id), "1");

  // 400 voters, 6 at a time (the pool), plus 40 retries of earlier keys mixed in
  const started = Date.now();
  const expected = { permanente: 0, occasioni: 0, no: 0, indeciso: 0 };
  expected[winner] += 1;
  const keys = Array.from({ length: 400 }, () => key());
  const tasks = keys.map((kk, i) => () => db().call("cast_vote", [id, CHOICES[i % 4], kk]));
  for (let i = 0; i < 40; i++) tasks.push(() => db().call("cast_vote", [id, "indeciso", keys[i * 10]]));
  const done = await pooled(tasks, 6);
  const ms = Date.now() - started;
  assert.ok(done.every((d) => d.status === "fulfilled"), "no refusal within the pool's size");
  const accepted = done.slice(0, 400).filter((d) => d.value.status === "accepted").length;
  assert.equal(accepted, 400);
  assert.ok(done.slice(400).every((d) => d.value.status === "duplicate"), "retries count nothing");
  keys.forEach((_, i) => (expected[CHOICES[i % 4]] += 1));
  const res = await db().call("poll_state", [id, null, true]);
  assert.equal(res.results.total, 401);
  assert.deepEqual(res.results.counts, expected);
  assert.equal(rows(id), "401");
  console.log(`# concurrency: burst of 40 -> ${answered.length} answered, ${burst.length - answered.length} refused by the connection limit; 440 calls 6 at a time in ${ms} ms (${Math.round(ms / 440)} ms each, a new connection per call locally)`);
});

test("P8. threshold: below 20 nothing but 'not yet'; from 20 counts and total", { skip }, async () => {
  const id = newPoll("mv-test-threshold");
  for (let i = 0; i < 19; i++) await db().call("cast_vote", [id, CHOICES[i % 4], key()]);
  const below = await db().call("poll_state", [id, null, true]);
  assert.deepEqual(below.results, { available: false, threshold: 20 });
  const twentieth = await db().call("cast_vote", [id, "no", key()]);
  assert.deepEqual(twentieth.results, { available: true, threshold: 20, total: 20, counts: { permanente: 5, occasioni: 5, no: 6, indeciso: 4 } });
  // aggregates only: no row, key, date or flag in any answer
  const text = JSON.stringify([below, twentieth, await db().call("poll_state", [id, key(), true])]);
  for (const leak of ["dedupe", "cast_on", "synthetic", "\\\\x", "poll_id"]) assert.ok(!text.includes(leak), leak);
});

test("P9. write cap: beyond max_votes_per_minute, rate_limited and nothing written", { skip }, async () => {
  const id = newPoll("mv-test-cap", { cap: 5 });
  const results = [];
  for (let i = 0; i < 8; i++) results.push((await db().call("cast_vote", [id, "no", key()])).status);
  assert.deepEqual(results, ["accepted", "accepted", "accepted", "accepted", "accepted", "rate_limited", "rate_limited", "rate_limited"]);
  assert.equal(rows(id), "5");
  // a retry of an accepted vote still answers (it writes nothing)
  const k = key();
  sql(`update participation.polls set max_votes_per_minute = 6 where id = '${id}';`);
  assert.equal((await db().call("cast_vote", [id, "no", k])).status, "accepted");
  assert.equal((await db().call("cast_vote", [id, "no", k])).status, "duplicate");
});

test("P10. the Data API and GraphQL can't reach the poll, with any key", { skip }, async () => {
  for (const key of [status.PUBLISHABLE_KEY, status.ANON_KEY, status.SERVICE_ROLE_KEY, status.SECRET_KEY]) {
    const headers = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) };
    for (const [path, method] of [["/rest/v1/votes", "GET"], ["/rest/v1/polls", "GET"], ["/rest/v1/settings", "GET"], ["/rest/v1/settings", "PATCH"], ["/rest/v1/rpc/cast_vote", "POST"], ["/rest/v1/rpc/poll_state", "POST"], ["/rest/v1/rpc/blocked", "POST"]]) {
      const r = await fetch(`${status.API_URL}${path}`, { method, headers: { ...headers, "Accept-Profile": "participation", "Content-Profile": "participation", "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      const text = await r.text();
      assert.ok([401, 403, 404, 406].includes(r.status), `${path}: ${r.status}`);
      assert.ok(!/permanente|occasioni|riaccendere/.test(text), path);
    }
  }
  const gql = await (await fetch(`${status.API_URL}/graphql/v1`, { method: "POST", headers: { apikey: status.PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ query: "{ __schema { types { name } } }" }) })).text();
  assert.ok(!/votes|polls|settings|cast_vote|poll_state|operations_enabled/i.test(gql));
});

test("P11. the article's poll exists, open, with the four answers", { skip }, async () => {
  const r = await db().call("poll_state", ["riaccendere-2026", null, false]);
  assert.deepEqual([r.found, r.state, r.choices], [true, "open", CHOICES]);
});

test("R1. aggregation: only keys past the cookie's life go; results identical; recent + aggregated both counted", { skip }, async () => {
  const id = newPoll("mv-test-retention");
  oldVotes(id, 200, ["no", "no", "permanente"]);
  oldVotes(id, 93, ["occasioni"]);
  oldVotes(id, 92, ["indeciso", "indeciso"]); // on the cutoff day: goes
  oldVotes(id, 91, ["no"]); // the cookie may still be alive: stays
  oldVotes(id, 3, ["permanente", "occasioni"]);
  for (let i = 0; i < 12; i++) await db().call("cast_vote", [id, CHOICES[i % 4], key()]);
  const before = await db().call("poll_state", [id, null, true]);
  assert.equal(before.results.total, 21);

  const r = aggregate(id);
  assert.ok(r.ok, r.err);
  const report = JSON.parse(r.out);
  assert.equal(report.votes_aggregated, 6);
  assert.equal(report.days_touched, 3);
  assert.equal(report.results_unchanged, true);
  assert.equal(individual(id), 15, "91 days ago, 3 days ago and today stay individual");
  assert.equal(daily(id), "92:indeciso:2,93:occasioni:1,200:no:2,200:permanente:1");
  const after = await db().call("poll_state", [id, null, true]);
  assert.deepEqual(after.results, before.results, "the same results, from recent rows + daily totals");
  // a key of 91 days ago still answers "already voted"; an aggregated one can't
  assert.equal(sql(`select count(*) from participation.votes where poll_id = '${id}' and cast_on = (now() at time zone 'utc')::date - 91;`).out, "1");
});

test("R2. the operation refuses to drop keys too early, and unknown polls", { skip }, () => {
  const id = newPoll("mv-test-retention-early");
  oldVotes(id, 91, ["no"]);
  for (const keep of ["90", "0", "-5", "null"]) {
    const r = aggregate(id, keep);
    assert.equal(r.ok, false, keep);
    assert.match(r.err, /at least 91/);
  }
  assert.equal(individual(id), 1);
  // 91 is the strict minimum (no margin): the 91-day-old vote goes then
  assert.ok(aggregate(id, "91").ok);
  assert.equal(individual(id), 0);
  assert.match(aggregate("mv-test-nope").err, /no such poll/);
});

test("R3. idempotent: running it again changes nothing", { skip }, async () => {
  const id = newPoll("mv-test-retention-again");
  oldVotes(id, 120, ["no", "occasioni", "occasioni"]);
  const first = JSON.parse(aggregate(id).out);
  const snapshot = [daily(id), individual(id)];
  for (let i = 0; i < 3; i++) {
    const again = JSON.parse(aggregate(id).out);
    assert.equal(again.votes_aggregated, 0);
    assert.deepEqual(again.counts, first.counts);
  }
  assert.deepEqual([daily(id), individual(id)], snapshot);
  // later votes of the same old day merge into the same row
  oldVotes(id, 120, ["occasioni"]);
  assert.equal(JSON.parse(aggregate(id).out).votes_aggregated, 1);
  assert.equal(daily(id), "120:no:1,120:occasioni:3");
});

test("R4. synthetic and real votes are aggregated apart, never mixed", { skip }, async () => {
  const id = newPoll("mv-test-retention-synthetic");
  oldVotes(id, 150, ["no", "no"]); // development: classified synthetic by the database
  aggregate(id);
  assert.equal(sql(`select string_agg(format('%s:%s:%s', choice, synthetic, votes), ',' order by choice) from participation.daily_totals where poll_id = '${id}';`).out, "no:t:2");
  // the same operation in production: real votes, real aggregates
  setMarker("production");
  try {
    oldVotes(id, 140, ["permanente"]);
    const r = JSON.parse(aggregate(id).out);
    assert.equal(r.environment, "production");
    assert.equal(sql(`select string_agg(format('%s:%s:%s', choice, synthetic, votes), ',' order by choice) from participation.daily_totals where poll_id = '${id}';`).out, "no:t:2,permanente:f:1");
  } finally {
    setMarker("development");
  }
});

// ------------------------------------------------ environment marker

const counters = (id) => sql(`select (select count(*) from participation.votes where poll_id = '${id}') || '/' || (select coalesce(sum(votes), 0) from participation.vote_rate where poll_id = '${id}') || '/' || (select coalesce(sum(votes), 0) from participation.daily_totals where poll_id = '${id}');`).out;

test("E1. the marker: only the owner writes it; no default; one row; three values; SET can't touch it", { skip }, () => {
  // the backend and the platform roles: no access at all
  for (const q of ["select * from participation.settings;", "update participation.settings set operations_enabled = true;", "insert into participation.settings values (true, 'production', true);", "delete from participation.settings;"]) {
    const r = as("participation", q);
    assert.equal(r.ok, false, q);
    assert.match(r.err, /permission denied/);
  }
  for (const role of ["anon", "authenticated", "service_role", "mv_contributions_backend", "mv_research_analytics_backend"]) {
    assert.equal(sql(`select has_table_privilege('${role}', 'participation.settings', 'SELECT') or has_table_privilege('${role}', 'participation.settings', 'UPDATE');`).out, "f", role);
  }
  // no default can enable a database, no second row, no other value
  const owner = (q) => sql(`set role mv_participation_owner; ${q}`, { allowError: true });
  assert.equal(owner("begin; delete from participation.settings; insert into participation.settings (singleton) values (true); rollback;").ok, false);
  assert.equal(owner("begin; delete from participation.settings; insert into participation.settings (singleton, environment) values (true, 'development'); rollback;").ok, false);
  assert.equal(owner("insert into participation.settings values (false, 'development', true);").ok, false);
  assert.equal(owner("update participation.settings set environment = 'preview';").ok, false);
  assert.equal(owner("update participation.settings set environment = 'Production';").ok, false);
  // a session setting changes nothing: the function reads the table
  const r = as("participation", "select set_config('participation.environment', 'production', false), participation.poll_state('production', 'riaccendere-2026', null, false)->>'status';");
  assert.match(r.out, /environment_mismatch$/);
  // the backend can't reach the check function itself either
  assert.equal(as("participation", "select participation.blocked('development');").ok, false);
});

test("E2. no marker: nothing read, nothing written, nothing counted", { skip }, async () => {
  const id = newPoll("mv-test-env-missing");
  await db().call("cast_vote", [id, "no", key()]);
  const before = counters(id);
  setMarker(null);
  try {
    for (const env of ["development", "staging", "production"]) {
      assert.deepEqual(await dbAs(env).call("cast_vote", [id, "no", key()]), { status: "environment_missing" });
      assert.deepEqual(await dbAs(env).call("poll_state", [id, null, true]), { status: "environment_missing" });
    }
    assert.equal(counters(id), before);
    // nor can anyone insert a vote directly: the classification needs the marker
    const direct = sql(`insert into participation.votes (poll_id, dedupe_key, choice) values ('${id}', '\\x${"00".repeat(32)}', 'no');`, { allowError: true });
    assert.equal(direct.ok, false);
    assert.match(direct.err, /no environment declared/);
  } finally {
    setMarker("development");
  }
});

test("E3. wrong environment, both directions: blocked before any read or write", { skip }, async () => {
  const id = newPoll("mv-test-env-mismatch");
  for (let i = 0; i < 21; i++) await db().call("cast_vote", [id, CHOICES[i % 4], key()]);
  const k = key();
  await db().call("cast_vote", [id, "no", k]);
  const before = counters(id);
  for (const [marker, callers] of [["staging", ["development", "production", "preview", ""]], ["production", ["staging", "development"]], ["development", ["staging", "production"]]]) {
    setMarker(marker);
    try {
      for (const env of callers) {
        const vote = await dbAs(env).call("cast_vote", [id, "permanente", key()]);
        assert.deepEqual(vote, { status: "environment_mismatch" }, `${env} -> ${marker}`);
        // even for a key that has voted, or a poll that doesn't exist: no
        // vote, no results, no state
        assert.deepEqual(await dbAs(env).call("poll_state", [id, k, true]), { status: "environment_mismatch" });
        assert.deepEqual(await dbAs(env).call("poll_state", ["mv-test-none", null, true]), { status: "environment_mismatch" });
        assert.deepEqual(await dbAs(env).call("cast_vote", [id, "no", "\\x00"]), { status: "environment_mismatch" });
      }
      assert.equal(counters(id), before, "no vote, no rate counter, no aggregate");
      // the right one still works
      assert.equal((await dbAs(marker).call("poll_state", [id, null, true])).status, "ok");
    } finally {
      setMarker("development");
    }
  }
});

test("E4. administrative switch: blocks every deployment, the backend can't undo it, not the editorial closing", { skip }, async () => {
  const id = newPoll("mv-test-switch");
  const before = counters(id);
  setMarker("development", false);
  try {
    assert.deepEqual(await db().call("cast_vote", [id, "no", key()]), { status: "suspended" });
    assert.deepEqual(await db().call("poll_state", [id, null, true]), { status: "suspended" });
    assert.equal(counters(id), before);
    assert.equal(as("participation", "update participation.settings set operations_enabled = true;").ok, false, "the backend can't switch it back on");
    // the poll itself is still open: the switch is not polls.closed
    assert.equal(sql(`select closed from participation.polls where id = '${id}';`).out, "f");
  } finally {
    setMarker("development");
  }
  assert.equal((await db().call("cast_vote", [id, "no", key()])).status, "accepted");
  // with existing connections: the check runs at every call, so a
  // connection opened before the switch is blocked too
  const open = createModuleDatabase(binding("participation"), { module: "participation", allow: ["poll_state"] });
  setMarker("development", false);
  try {
    assert.deepEqual(await open.call("poll_state", ["development", id, null, false]), { status: "suspended" });
  } finally {
    setMarker("development");
  }
});

test("E5. synthetic data: always in development and staging, refused in production", { skip }, async () => {
  const id = newPoll("mv-test-synthetic");
  const flag = (k) => sql(`select synthetic from participation.votes where poll_id = '${id}' and dedupe_key = '${k}';`).out;
  // development: the request can't say otherwise, and neither can postgres
  const k1 = key();
  await db().call("cast_vote", [id, "no", k1]);
  assert.equal(flag(k1), "t");
  const k2 = key();
  sql(`insert into participation.votes (poll_id, dedupe_key, choice, synthetic) values ('${id}', '${k2}', 'no', false);`);
  assert.equal(flag(k2), "t", "forced synthetic");
  sql(`update participation.votes set synthetic = false where poll_id = '${id}';`);
  assert.equal(flag(k1), "t", "can't be turned real by an update either");
  // staging: the same
  setMarker("staging");
  try {
    const k3 = key();
    await dbAs("staging").call("cast_vote", [id, "occasioni", k3]);
    assert.equal(flag(k3), "t");
  } finally {
    setMarker("development");
  }
  // production: real votes; any synthetic row refused
  setMarker("production");
  try {
    const k4 = key();
    await dbAs("production").call("cast_vote", [id, "permanente", k4]);
    assert.equal(flag(k4), "f");
    for (const q of [
      `insert into participation.votes (poll_id, dedupe_key, choice, synthetic) values ('${id}', '${key()}', 'no', true);`,
      `update participation.votes set synthetic = true where poll_id = '${id}' and dedupe_key = '${k4}';`,
      `insert into participation.daily_totals (poll_id, day, choice, synthetic, votes) values ('${id}', current_date - 200, 'no', true, 1);`,
    ]) {
      const r = sql(q, { allowError: true });
      assert.equal(r.ok, false, q);
      assert.match(r.err, /synthetic data is refused in production/);
    }
  } finally {
    setMarker("development");
  }
});

test("E6. the old functions without the environment are gone", { skip }, () => {
  for (const sig of ["participation.poll_state(text, bytea, boolean)", "participation.cast_vote(text, text, bytea)"]) {
    assert.equal(sql(`select to_regprocedure('${sig}') is null;`).out, "t", sig);
  }
  const r = as("participation", "select participation.cast_vote('riaccendere-2026', 'no', '\\x00');");
  assert.equal(r.ok, false);
});

// the same operation without blocking Node's event loop (sql() is
// synchronous), so that votes really run at the same time; pg_sleep inside
// the transaction keeps the tables locked for a while, to make the overlap
// certain
function aggregateAsync(id, holdSeconds = 0) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["exec", "-i", DB_CONTAINER, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ ok: code === 0, out: out.trim(), err: err.trim() }));
    child.stdin.end(`begin; set local role mv_participation_owner;
      select participation.aggregate_expired('${id}');
      select pg_sleep(${holdSeconds}); commit;`);
  });
}

test("R5. votes arriving while it runs: none lost, none doubled", { skip, timeout: 120000 }, async () => {
  const id = newPoll("mv-test-retention-race");
  oldVotes(id, 100, Array.from({ length: 300 }, (_, i) => CHOICES[i % 4]));
  const voting = (async () => {
    const out = [];
    for (let wave = 0; wave < 20; wave++) {
      out.push(...(await Promise.all(Array.from({ length: 5 }, (_, i) => db().call("cast_vote", [id, CHOICES[(wave + i) % 4], key()]).then((r) => r.status, () => "refused")))));
    }
    return out;
  })();
  // five runs at once while the votes come in; the first holds its lock
  // for 1.5 s: votes wait (the backend's statement_timeout is 5 s), then go
  const started = Date.now();
  const runs = await Promise.all([aggregateAsync(id, 1.5), ...Array.from({ length: 4 }, () => aggregateAsync(id))]);
  const statuses = await voting;
  const ms = Date.now() - started;
  assert.ok(runs.every((r) => r.ok), runs.map((r) => r.err).join(" | "));
  const accepted = statuses.filter((s) => s === "accepted").length;
  assert.ok(accepted > 0);
  const res = await db().call("poll_state", [id, null, true]);
  assert.equal(res.results.total, 300 + accepted);
  assert.equal(individual(id), accepted, "only today's votes are individual");
  assert.equal(Number(sql(`select sum(votes) from participation.daily_totals where poll_id = '${id}';`).out), 300);
  const moved = runs.map((r) => JSON.parse(r.out.split("\n")[0]).votes_aggregated);
  assert.deepEqual(moved.sort((a, b) => b - a), [300, 0, 0, 0, 0], "one run moves everything, the others nothing");
  assert.ok(ms >= 1500, "the votes overlapped with a held lock");
  console.log(`# retention under load: ${accepted} votes accepted while 5 runs overlapped (${ms} ms), ${statuses.length - accepted} refused by the connection limit`);
});

test("R6. a failure halfway leaves everything as it was; the next run completes", { skip }, () => {
  const id = newPoll("mv-test-retention-fail");
  oldVotes(id, 130, ["no", "permanente", "permanente"]);
  oldVotes(id, 131, ["indeciso"]);
  // make the write of the aggregates fail, as a crash or a constraint would
  sql(`create function participation.mv_test_fail() returns trigger language plpgsql as $$ begin raise exception 'simulated failure'; end $$;
       create trigger mv_test_fail before insert or update on participation.daily_totals for each row execute function participation.mv_test_fail();`);
  try {
    const r = aggregate(id);
    assert.equal(r.ok, false);
    assert.match(r.err, /simulated failure/);
    assert.equal(individual(id), 4, "no row deleted");
    assert.equal(daily(id), "", "no aggregate written");
  } finally {
    sql("drop trigger mv_test_fail on participation.daily_totals; drop function participation.mv_test_fail();");
  }
  const ok = JSON.parse(aggregate(id).out);
  assert.equal(ok.votes_aggregated, 4);
  assert.equal(individual(id), 0);
  assert.equal(daily(id), "130:no:1,130:permanente:2,131:indeciso:1");
});

test("R7. only the owner may aggregate: not the backend, not the platform roles", { skip }, () => {
  const id = newPoll("mv-test-retention-priv");
  oldVotes(id, 100, ["no"]);
  const r = as("participation", `select participation.aggregate_expired('${id}');`);
  assert.equal(r.ok, false);
  assert.match(r.err, /permission denied/);
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(sql(`set role ${role}; select participation.aggregate_expired('${id}');`, { allowError: true }).ok, false, role);
  }
  assert.equal(individual(id), 1);
});


// ------------------------------------------- the login, checked by PostgreSQL
// (migration 20261204150000_participation_identity): every application entry
// point answers only to a session logged in as mv_participation_backend,
// before the marker and the switch. session_user, never current_user.
const counts = () => sql("select (select count(*) from participation.votes) || ',' || (select count(*) from participation.vote_rate) || ',' || (select count(*) from participation.daily_totals);").out;
const K = "'\\x" + "ab".repeat(32) + "'::bytea";
const APP_CALLS = [
  `select participation.poll_state('development', 'mv-test-identity', ${K}, true);`,
  `select participation.cast_vote('development', 'mv-test-identity', 'no', ${K});`,
];

test("I1. the backend's own login: ping ok; switch off -> suspended; switch on -> the poll", { skip }, async () => {
  newPoll("mv-test-identity");
  const ping = createModuleDatabase(binding("participation"), { module: "participation", allow: ["ping"] });
  assert.equal(await ping.call("ping", []), "ok");
  setMarker("development", false);
  try {
    assert.equal((await db().call("poll_state", ["mv-test-identity", null, false])).status, "suspended");
    assert.equal((await db().call("cast_vote", ["mv-test-identity", "no", key()])).status, "suspended");
  } finally {
    setMarker("development");
  }
  assert.equal((await db().call("poll_state", ["mv-test-identity", null, false])).status, "ok");
});

test("I2. postgres (the platform's admin login): every entry point refuses, switch on or off, nothing written", { skip }, () => {
  newPoll("mv-test-identity");
  const before = counts();
  for (const enabled of [true, false]) {
    setMarker("development", enabled);
    for (const q of APP_CALLS) assert.match(sql(q).out, /"status": "wrong_identity"/, `${q} (switch ${enabled})`);
    assert.equal(sql("select participation.ping();").out, "wrong_identity");
  }
  setMarker("development");
  assert.equal(counts(), before, "nothing written or counted");
});

test("I3. SET ROLE doesn't get around it: session_user stays the login", { skip }, () => {
  newPoll("mv-test-identity");
  const before = counts();
  // postgres may not SET ROLE to the backend (member with ADMIN, without SET)
  const direct = sql("set role mv_participation_backend; select 1;", { allowError: true });
  assert.equal(direct.ok, false, "SET ROLE to the backend is not allowed for postgres");
  // even granting itself SET (it holds ADMIN) inside a transaction that is
  // rolled back: current_user becomes the backend, the check still refuses
  const r = sql(`begin;
    grant mv_participation_backend to postgres with set true;
    set local role mv_participation_backend;
    select current_user || '|' || session_user;
    ${APP_CALLS.join("\n")}
    select participation.ping();
    rollback;`, { allowError: true });
  assert.ok(r.ok, r.err);
  const lines = r.out.split("\n");
  assert.equal(lines[0], "mv_participation_backend|postgres");
  assert.match(lines[1], /wrong_identity/);
  assert.match(lines[2], /wrong_identity/);
  assert.equal(lines[3], "wrong_identity");
  // as the module's owner (postgres has SET on it): refused as well
  const owner = sql(`set role mv_participation_owner; ${APP_CALLS[0]} select participation.ping();`).out.split("\n");
  assert.match(owner[0], /wrong_identity/);
  assert.equal(owner[1], "wrong_identity");
  // SET SESSION AUTHORIZATION (which would change session_user) needs a superuser
  assert.equal(sql("set session authorization mv_participation_backend; select 1;", { allowError: true }).ok, false);
  // the grant really was rolled back
  assert.equal(sql("select count(*) from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member where r.rolname = 'mv_participation_backend' and m.rolname = 'postgres' and a.set_option;").out, "0");
  assert.equal(counts(), before);
});

test("I4. other logins: no privilege at all (permission denied), nothing written", { skip }, () => {
  newPoll("mv-test-identity");
  const before = counts();
  for (const q of [...APP_CALLS, "select participation.ping();"]) {
    const r = as("contributions", q);
    assert.equal(r.ok, false, q);
    assert.match(r.err, /permission denied/);
  }
  for (const role of ["anon", "authenticated", "service_role"]) {
    const r = sql(`set role ${role}; ${APP_CALLS[1]}`, { allowError: true });
    assert.equal(r.ok, false, role);
  }
  assert.equal(counts(), before);
});

test("I5. the identity comes first: a wrong login with the switch off is told wrong_identity, never suspended", { skip }, () => {
  newPoll("mv-test-identity");
  setMarker("development", false);
  try {
    for (const q of APP_CALLS) {
      const out = sql(q).out;
      assert.match(out, /wrong_identity/);
      assert.ok(!/suspended/.test(out));
    }
  } finally {
    setMarker("development");
  }
});

test("I6. a binding with Hyperdrive-like opaque proxy credentials: the adapter connects, the database sees the real login", { skip }, async () => {
  newPoll("mv-test-identity");
  // what a deployed Worker gets: the binding's user and host are the
  // proxy's; only the connection string leads to the real login
  const proxyLike = { ...binding("participation"), user: "a1b2c3d4e5f6a7b8", host: "0123456789abcdef.hyperdrive.local" };
  const d = createModuleDatabase(proxyLike, { module: "participation", allow: ["ping", "poll_state"] });
  assert.equal(await d.call("ping", []), "ok");
  setMarker("development", false);
  try {
    assert.equal((await d.call("poll_state", ["development", "mv-test-identity", null, false])).status, "suspended");
  } finally {
    setMarker("development");
  }
  // and the other way round: a binding that looks right but logs in as
  // another role is refused by the database (here: no privilege at all)
  const wrongLogin = { ...binding("contributions"), user: "a1b2c3d4e5f6a7b8", host: "0123456789abcdef.hyperdrive.local" };
  const w = createModuleDatabase(wrongLogin, { module: "participation", allow: ["poll_state"] });
  await assert.rejects(w.call("poll_state", ["development", "mv-test-identity", null, false]));
});

test("I7. the migration: privileges, owners, definer flags and search_path unchanged; admin paths untouched", { skip }, () => {
  const fns = sql(`select p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), '')
                     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'participation' and p.proname in ('blocked', 'ping', 'poll_state', 'cast_vote', 'aggregate_expired') order by 1;`).out.split("\n");
  assert.deepEqual(fns, [
    'aggregate_expired:mv_participation_owner:false:search_path=""',
    'blocked:mv_participation_owner:false:search_path=""',
    'cast_vote:mv_participation_owner:true:search_path=""',
    'ping:mv_participation_owner:false:search_path=""',
    'poll_state:mv_participation_owner:true:search_path=""',
  ]);
  // what the backend may execute: exactly ping, poll_state, cast_vote
  const exec = sql(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'participation' and has_function_privilege('mv_participation_backend', p.oid, 'execute');`).out;
  assert.equal(exec, "cast_vote,ping,poll_state");
  // retention stays the owner's, with no identity check
  newPoll("mv-test-identity");
  const r = sql("set role mv_participation_owner; select participation.aggregate_expired('mv-test-identity');");
  assert.match(r.out, /"results_unchanged": true/);
  // applied once, tracked
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations where version = '20261204150000';").out, "1");
});

// ------------------------------------------- the write cap under concurrency
// (migration 20261204180000_participation_rate_atomic). Found in staging on
// 4 December: ten parallel votes with max_votes_per_minute = 5 let 7 through,
// because the count was read, then the vote written, then the counter
// raised, in three steps. The cap must hold with the pool's full parallelism.
const capBuckets = (id) =>
  sql(`select coalesce(string_agg(votes::text, ',' order by minute), '') from participation.vote_rate where poll_id = '${id}';`).out.split(",").filter(Boolean).map(Number);

test("C1. write cap under concurrency: never more than max_votes_per_minute per minute, nothing written beyond it", { skip, timeout: 240000 }, async () => {
  for (let round = 0; round < 5; round++) {
    const id = newPoll(`mv-test-cap-race-${round}`, { cap: 5 });
    const tasks = Array.from({ length: 30 }, (_, i) => () => db().call("cast_vote", [id, CHOICES[i % 4], key()]));
    const done = await pooled(tasks, 6);
    assert.ok(done.every((d) => d.status === "fulfilled"), "no refusal within the pool's size");
    const statuses = done.map((d) => d.value.status);
    const accepted = statuses.filter((s) => s === "accepted").length;
    assert.ok(statuses.every((s) => s === "accepted" || s === "rate_limited"), statuses.join(","));
    const buckets = capBuckets(id);
    // a round may straddle a minute: each minute on its own respects the cap
    assert.ok(buckets.every((n) => n <= 5), `round ${round}: per-minute counts ${buckets} exceed the cap`);
    assert.equal(Number(rows(id)), accepted, `round ${round}: rows = accepted`);
    assert.equal(buckets.reduce((a, b) => a + b, 0), accepted, `round ${round}: counter = accepted`);
    assert.ok(accepted >= 5 && accepted <= 5 * buckets.length, `round ${round}: ${accepted} accepted in ${buckets.length} minute(s)`);
  }
});

test("C2. same key in parallel under a cap: one vote, the others duplicates, the counter raised once", { skip, timeout: 120000 }, async () => {
  const id = newPoll("mv-test-cap-samekey", { cap: 5 });
  const k = key();
  const done = await pooled(Array.from({ length: 12 }, (_, i) => () => db().call("cast_vote", [id, CHOICES[i % 4], k])), 6);
  const statuses = done.map((d) => d.value.status);
  assert.equal(statuses.filter((s) => s === "accepted").length, 1, statuses.join(","));
  assert.equal(statuses.filter((s) => s === "duplicate").length, 11, statuses.join(","));
  assert.equal(rows(id), "1");
  assert.deepEqual(capBuckets(id), [1]);
});

test("C3. at the cap: a new voter is refused and leaves no row; a voter already counted still gets their answer", { skip }, async () => {
  const id = newPoll("mv-test-cap-full", { cap: 3 });
  const keys = [key(), key(), key()];
  for (const k of keys) assert.equal((await db().call("cast_vote", [id, "no", k])).status, "accepted");
  const refused = await db().call("cast_vote", [id, "occasioni", key()]);
  assert.equal(refused.status, "rate_limited");
  assert.equal(rows(id), "3");
  assert.deepEqual(capBuckets(id), [3]);
  // a retry of a counted vote is answered, writes nothing, is never rate limited
  const again = await db().call("cast_vote", [id, "indeciso", keys[0]]);
  assert.equal(again.status, "duplicate");
  assert.equal(again.vote, "no");
  assert.equal(rows(id), "3");
});
