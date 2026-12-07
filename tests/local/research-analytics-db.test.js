// Research Analytics V1 in the real local Supabase, through the real adapter
// logged in as mv_research_analytics_backend (password checked): migration
// 20261207090000_research_analytics_core. Every test leaves the counters
// empty.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const PASSWORD = randomBytes(18).toString("base64url");
const OTHER_PASSWORD = randomBytes(18).toString("base64url");
const binding = () => ({
  connectionString: `postgresql://${MODULE_DATABASE.research_analytics.role}:${PASSWORD}@127.0.0.1:54322/postgres`,
  host: "127.0.0.1",
  user: MODULE_DATABASE.research_analytics.role,
  database: "postgres",
});
const database = () => createModuleDatabase(binding(), { module: "research_analytics", allow: ["ping", "record"] });
const record = (rows, { env = "development", v = "1.0", d = database() } = {}) => d.call("record", [env, v, JSON.stringify(rows)]);
const row = (name, key, n = 1, seconds = 0) => ({ name, key, n, seconds });
const counts = () =>
  sql("set role mv_research_analytics_owner; select coalesce(string_agg(name || '|' || key || '|' || n || '|' || seconds, ' ' order by name, key, v), '') from research_analytics.daily_counts; reset role;").out;
const clear = () => sql("set role mv_research_analytics_owner; delete from research_analytics.daily_counts; reset role;");
const marker = (environment, enabled = true) =>
  sql(environment === null
    ? "set role mv_research_analytics_owner; delete from research_analytics.settings; reset role;"
    : `set role mv_research_analytics_owner;
       insert into research_analytics.settings (singleton, environment, operations_enabled) values (true, '${environment}', ${enabled})
       on conflict (singleton) do update set environment = excluded.environment, operations_enabled = excluded.operations_enabled;
       reset role;`);
const budget = (n) => sql(`set role mv_research_analytics_owner; update research_analytics.settings set max_keys_per_day = ${n}; reset role;`);

before(() => {
  if (!status) return;
  sql(`alter role mv_research_analytics_backend password '${PASSWORD}';`);
  sql(`alter role mv_participation_backend password '${OTHER_PASSWORD}';`);
  marker("development");
  budget(3000);
  clear();
});
after(() => {
  if (!status) return;
  marker("development");
  budget(3000);
  clear();
});

test("A1. schema: tables owned by the module, RLS forced, nothing granted; the backend executes ping and record only", { skip }, () => {
  const tables = sql(`select c.relname || ':' || pg_get_userbyid(c.relowner) || ':' || c.relrowsecurity || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '')
                        from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'research_analytics' and c.relkind in ('r', 'v') order by 1;`).out.split("\n");
  assert.deepEqual(tables.map((t) => t.split(":").slice(0, 2).join(":")), [
    "daily_counts:mv_research_analytics_owner",
    "export:mv_research_analytics_owner",
    "settings:mv_research_analytics_owner",
  ]);
  for (const t of tables.filter((t) => !t.startsWith("export:"))) assert.equal(t.split(":")[2], "truetrue", t);
  for (const t of tables) {
    const acl = t.split(":").slice(3).join(":").replace(/^\{|\}$/g, "");
    for (const entry of acl.split(",").filter(Boolean)) assert.match(entry, /^mv_research_analytics_owner=/, t);
  }
  const exec = sql(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'research_analytics' and has_function_privilege('mv_research_analytics_backend', p.oid, 'execute');`).out;
  assert.equal(exec, "ping,record");
  for (const role of ["anon", "authenticated", "service_role", "mv_participation_backend", "mv_contributions_backend"]) {
    assert.equal(sql(`select has_schema_privilege('${role}', 'research_analytics', 'usage');`).out, "f", role);
  }
  assert.equal(sql("select has_table_privilege('mv_research_analytics_backend', 'research_analytics.export', 'select') or has_table_privilege('mv_research_analytics_backend', 'research_analytics.daily_counts', 'select');").out, "f");
  const definers = sql(`select string_agg(p.proname || ':' || coalesce(array_to_string(p.proconfig, ','), ''), ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'research_analytics' and p.prosecdef;`).out;
  assert.equal(definers, 'record:search_path=""');
  assert.equal(sql("select rolconnlimit from pg_roles where rolname = 'mv_research_analytics_backend';").out, "6");
});

test("A2. the login first: postgres, SET ROLE and other logins never reach the counters", { skip }, async () => {
  const rows = JSON.stringify([row("poll_submit", "")]);
  assert.match(sql(`select research_analytics.record('development', '1.0', '${rows}'::jsonb);`).out, /wrong_identity/);
  assert.equal(sql("select research_analytics.ping();").out, "wrong_identity");
  const r = sql(`begin; grant mv_research_analytics_backend to postgres with set true; set local role mv_research_analytics_backend;
    select current_user || '|' || session_user; select research_analytics.record('development', '1.0', '${rows}'::jsonb); rollback;`, { allowError: true });
  assert.ok(r.ok, r.err);
  assert.equal(r.out.split("\n")[0], "mv_research_analytics_backend|postgres");
  assert.match(r.out.split("\n")[1], /wrong_identity/);
  marker("development", false);
  try {
    assert.match(sql(`select research_analytics.record('development', '1.0', '${rows}'::jsonb);`).out, /wrong_identity/, "identity before the switch");
  } finally {
    marker("development");
  }
  const x = sql(`select research_analytics.record('development', '1.0', '${rows}'::jsonb);`, { user: "mv_participation_backend", password: OTHER_PASSWORD, allowError: true });
  assert.equal(x.ok, false);
  assert.match(x.err, /permission denied/);
  assert.equal(counts(), "", "nothing written");
  assert.equal(await database().call("ping", []), "ok");
});

test("A3. marker and switch: missing, other environment, off -> refused, nothing written", { skip }, async () => {
  const rows = [row("poll_submit", "")];
  assert.equal((await record(rows, { env: "staging" })).status, "environment_mismatch");
  assert.equal((await record(rows, { env: null })).status, "environment_mismatch");
  marker("development", false);
  try {
    assert.equal((await record(rows)).status, "suspended");
  } finally {
    marker("development");
  }
  marker(null);
  try {
    assert.equal((await record(rows)).status, "environment_missing");
  } finally {
    marker("development");
  }
  assert.equal(counts(), "");
});

test("A4. record adds up: counts and seconds summed per day, version, event and key; the day is Rome's", { skip }, async () => {
  try {
    assert.deepEqual(await record([row("section_view", "section=poesia", 2), row("section_time", "section=poesia", 2, 42), row("page_view", "")]), { status: "recorded", rows: 3 });
    assert.deepEqual(await record([row("section_view", "section=poesia"), row("section_time", "section=poesia", 1, 8)]), { status: "recorded", rows: 2 });
    await record([row("section_view", "section=poesia")], { v: "1.1" });
    assert.equal(counts(), "page_view||1|0 section_time|section=poesia|3|50 section_view|section=poesia|3|0 section_view|section=poesia|1|0");
    assert.equal(
      sql("set role mv_research_analytics_owner; select bool_and(day = (now() at time zone 'Europe/Rome')::date) from research_analytics.daily_counts; reset role;").out,
      "t"
    );
    // the export view: what the CSV gives, owner only
    assert.equal(
      sql("set role mv_research_analytics_owner; select string_agg(taxonomy_version || '|' || event || '|' || key || '|' || count || '|' || active_seconds, ' ') from research_analytics.export; reset role;").out,
      "1.0|page_view||1|0 1.0|section_time|section=poesia|3|50 1.0|section_view|section=poesia|3|0 1.1|section_view|section=poesia|1|0"
    );
  } finally {
    clear();
  }
});

test("A5. a malformed batch changes nothing: 'invalid'", { skip }, async () => {
  const d = database();
  for (const rows of [
    [],
    [row("Section_view", "x")],
    [row("section_view", "section=Poesia")],
    [row("section_view", "section=a b")],
    [row("section_view", "x".repeat(201))],
    [row("section_view", "k", 0)],
    [row("section_view", "k", 1001)],
    [row("section_view", "k", 1.5)],
    [row("section_view", "k", -1)],
    [row("section_view", "k", 1, -1)],
    [row("section_view", "k", 1, 10000000)],
    [{ name: "section_view", key: "k", n: "1", seconds: 0 }],
    [{ name: "section_view", key: "k", n: 1 }],
    [{ name: "section_view", n: 1, seconds: 0 }],
    [5],
    [row("poll_submit", ""), row("bad name", "")],
    Array.from({ length: 301 }, (_, i) => row("section_view", `section=s${i}`)),
  ]) {
    assert.equal((await record(rows, { d })).status, "invalid", JSON.stringify(rows).slice(0, 80));
  }
  assert.equal((await d.call("record", ["development", "1.0", JSON.stringify({ a: 1 })])).status, "invalid");
  assert.equal((await record([row("poll_submit", "")], { v: "one" })).status, "invalid");
  assert.equal(counts(), "", "nothing written, not even the valid rows of a bad batch");
});

test("A6. concurrency: many batches at once, same keys in different orders, on 6 connections -> exact totals, no error", { skip, timeout: 120000 }, async () => {
  const keys = Array.from({ length: 12 }, (_, i) => `section=s${i}`);
  const batches = Array.from({ length: 120 }, (_, b) => {
    const order = b % 2 ? [...keys].reverse() : keys;
    return order.map((k) => row("section_view", k, 1, 0)).concat(row("section_time", "section=s0", 1, 5));
  });
  const dbs = Array.from({ length: 6 }, () => database());
  try {
    let next = 0;
    const results = [];
    await Promise.all(dbs.map(async (d) => {
      while (next < batches.length) {
        const b = batches[next++];
        results.push(await record(b, { d }));
      }
    }));
    assert.equal(results.length, 120);
    assert.ok(results.every((r) => r.status === "recorded"), JSON.stringify(results.find((r) => r.status !== "recorded")));
    const totals = sql("set role mv_research_analytics_owner; select string_agg(distinct n::text, ',') || '|' || count(*) || '|' || (select seconds from research_analytics.daily_counts where name = 'section_time') from research_analytics.daily_counts where name = 'section_view'; reset role;").out;
    assert.equal(totals, "120|12|600", "every key counted exactly 120 times; 120 x 5 seconds");
  } finally {
    clear();
  }
});

test("A7. the day's key budget: past it, new keys go to 'overflow'; keys already there keep counting", { skip }, async () => {
  budget(10);
  try {
    await record(Array.from({ length: 10 }, (_, i) => row("sign_inspect", `sign=s${i};view=catalog`)));
    await record([row("sign_inspect", "sign=s0;view=catalog"), row("sign_inspect", "sign=new1;view=catalog"), row("sign_inspect", "sign=new2;view=catalog"), row("outbound_click", "host=x.example")]);
    const c = counts().split(" ");
    assert.equal(c.length, 12, c.join(" "));
    assert.ok(c.includes("sign_inspect|sign=s0;view=catalog|2|0"));
    assert.ok(c.includes("sign_inspect|overflow|2|0"), "two new keys of the same event folded into one row");
    assert.ok(c.includes("outbound_click|overflow|1|0"));
    assert.ok(!c.some((x) => x.includes("new1")));
  } finally {
    budget(3000);
    clear();
  }
});

// The key budget is read before the insert, on purpose without a lock
// (docs/research-analytics.md § 2): concurrent batches can each see the
// day below the budget and add their new keys. The overshoot is bounded by
// what the batches running at the same time carry; nothing is lost (every
// count lands, in its key or in 'overflow').
test("A8. the key budget under concurrency: bounded overshoot, every count kept", { skip, timeout: 120000 }, async () => {
  const BUDGET = 50;
  const CONNECTIONS = 6;
  const PER_BATCH = 5;
  budget(BUDGET);
  const dbs = Array.from({ length: CONNECTIONS }, () => database());
  try {
    // 60 batches of 5 keys never seen: 300 distinct keys offered
    const batches = Array.from({ length: 60 }, (_, b) => Array.from({ length: PER_BATCH }, (_, i) => row("sign_inspect", `sign=k${b}-${i};view=catalog`)));
    let next = 0;
    const results = [];
    await Promise.all(dbs.map(async (d) => {
      while (next < batches.length) results.push(await record(batches[next++], { d }));
    }));
    assert.ok(results.every((r) => r.status === "recorded"));
    const [keys, overflow, total] = sql(`set role mv_research_analytics_owner;
      select count(*) filter (where key <> 'overflow') || '|' || coalesce(sum(n) filter (where key = 'overflow'), 0) || '|' || sum(n) from research_analytics.daily_counts;
      reset role;`).out.split("|").map(Number);
    assert.equal(total, 300, "every event counted");
    assert.ok(keys >= BUDGET, `the budget is reached (${keys})`);
    assert.ok(keys <= BUDGET + (CONNECTIONS - 1) * PER_BATCH, `overshoot bounded by the concurrent batches: ${keys} keys for a budget of ${BUDGET}`);
    assert.equal(overflow, 300 - keys);
  } finally {
    budget(3000);
    clear();
  }
});
