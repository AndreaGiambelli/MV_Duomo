// The poll's tables and functions in the real local Supabase, through the
// real adapter logged in as mv_participation_backend (password checked).
// Every test uses polls of its own (mv-test-*), created and removed here:
// the article's poll (riaccendere-2026) is not touched.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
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
const db = () => createModuleDatabase(binding("participation"), { module: "participation", allow: ["poll_state", "cast_vote"] });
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
});
after(() => {
  if (status) sql("delete from participation.polls where id like 'mv-test-%';", { allowError: true });
});

test("P1. schema: tables owned by the module, RLS forced, nothing granted on them", { skip }, () => {
  const t = sql(`select string_agg(format('%s %s %s %s', c.relname, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity), ',' order by c.relname)
                 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'participation' and c.relkind = 'r';`).out;
  assert.equal(t, "polls mv_participation_owner t t,vote_rate mv_participation_owner t t,votes mv_participation_owner t t");
  // what a vote row holds: nothing more
  const cols = sql(`select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'participation' and table_name = 'votes';`).out;
  assert.equal(cols, "poll_id,dedupe_key,choice,cast_on,synthetic");
  for (const role of [...MODULES.map((m) => MODULE_DATABASE[m].role), "anon", "authenticated", "service_role", "authenticator"]) {
    for (const table of ["polls", "votes", "vote_rate"]) {
      const p = sql(`select has_table_privilege('${role}', 'participation.${table}', 'SELECT') or has_table_privilege('${role}', 'participation.${table}', 'INSERT') or has_table_privilege('${role}', 'participation.${table}', 'UPDATE') or has_table_privilege('${role}', 'participation.${table}', 'DELETE');`).out;
      assert.equal(p, "f", `${role} on ${table}`);
    }
  }
});

test("P2. functions: two for the poll's backend role, nothing for anyone else", { skip }, () => {
  const fns = { poll_state: "participation.poll_state(text, bytea, boolean)", cast_vote: "participation.cast_vote(text, text, bytea)", results_of: "participation.results_of(text, text[])", state_of: "participation.state_of(participation.polls)" };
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
  assert.equal(defs, 'cast_vote mv_participation_owner search_path="",poll_state mv_participation_owner search_path=""');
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
    const r = as(m, `select participation.poll_state('${id}', null, true);`);
    assert.equal(r.ok, false, m);
    assert.match(r.err, /permission denied/);
  }
  assert.equal(as("participation", `select participation.poll_state('${id}', null, true)->>'state';`).out, "open");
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
  assert.deepEqual(await db().call("poll_state", ["mv-test-none", null, true]), { found: false });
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
    for (const [path, method] of [["/rest/v1/votes", "GET"], ["/rest/v1/polls", "GET"], ["/rest/v1/rpc/cast_vote", "POST"], ["/rest/v1/rpc/poll_state", "POST"]]) {
      const r = await fetch(`${status.API_URL}${path}`, { method, headers: { ...headers, "Accept-Profile": "participation", "Content-Profile": "participation", "Content-Type": "application/json" }, body: method === "POST" ? "{}" : undefined });
      const text = await r.text();
      assert.ok([401, 403, 404, 406].includes(r.status), `${path}: ${r.status}`);
      assert.ok(!/permanente|occasioni|riaccendere/.test(text), path);
    }
  }
  const gql = await (await fetch(`${status.API_URL}/graphql/v1`, { method: "POST", headers: { apikey: status.PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ query: "{ __schema { types { name } } }" }) })).text();
  assert.ok(!/votes|polls|cast_vote|poll_state/i.test(gql));
});

test("P11. the article's poll exists, open, with the four answers", { skip }, async () => {
  const r = await db().call("poll_state", ["riaccendere-2026", null, false]);
  assert.deepEqual([r.found, r.state, r.choices], [true, "open", CHOICES]);
});
