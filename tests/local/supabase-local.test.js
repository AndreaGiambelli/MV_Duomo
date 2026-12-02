// Against the real local Supabase (Colima + Supabase CLI 3.4.0):
//
//   source scripts/local-env/env.sh && supabase start   (once)
//   npm run test:local
//
// 1. migrations from a clean database, twice, same result
// 2. privileges of anon, authenticated and PUBLIC in the catalogs
// 3. the Data API with the public credentials (publishable key, anon JWT):
//    what a visitor could reach by calling Supabase directly
// 4. privilege separation with a dedicated backend role (test fixture)
// Every test skips if the local stack isn't running.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { ROOT, localStatus, supabaseCli, sql, dockerAvailable, DB_CONTAINER } from "./helpers.js";
import { spawnSync } from "node:child_process";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (source scripts/local-env/env.sh && supabase start)";
const FIXTURE = readFileSync(join(ROOT, "tests/local/fixtures/privilege-separation.sql"), "utf8");
const DROP = readFileSync(join(ROOT, "tests/local/fixtures/privilege-separation-drop.sql"), "utf8");
const BACKEND_PASSWORD = randomBytes(18).toString("base64url");

const api = (path, { key = status?.PUBLISHABLE_KEY, method = "GET", headers = {}, body } = {}) =>
  fetch(`${status.API_URL}${path}`, {
    method,
    headers: { apikey: key, ...(key?.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}), ...headers, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

function schemaFingerprint() {
  const dump = spawnSync("docker", ["exec", DB_CONTAINER, "pg_dump", "-U", "postgres", "--schema-only", "--no-owner", "--schema=api"], { encoding: "utf8" })
    .stdout // pg_dump 17 adds \restrict / \unrestrict lines with a random token
    .split("\n")
    .filter((line) => !/^\\(un)?restrict /.test(line))
    .join("\n");
  const acl = sql(`select coalesce(string_agg(format('%s %s %s', defaclrole::regrole, defaclobjtype, defaclacl::text), E'\n' order by 1), '') from pg_default_acl;`).out;
  return createHash("sha256").update(dump + acl).digest("hex");
}

test("1. migrations apply to a clean database, reproducibly", { skip }, () => {
  supabaseCli(["db", "reset"]);
  const first = schemaFingerprint();
  supabaseCli(["db", "reset"]);
  assert.equal(schemaFingerprint(), first, "two clean resets give different schemas");
  assert.equal(sql("select api.ping();").out, "ok");
});

test("2a. anon, authenticated, PUBLIC: no privilege on any table, view or sequence of ours", { skip }, () => {
  const grants = sql(`
    select count(*) from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated', 'PUBLIC') and table_schema in ('api', 'public');`).out;
  assert.equal(grants, "0");
  const seq = sql(`
    select count(*) from information_schema.usage_privileges
    where grantee in ('anon', 'authenticated', 'PUBLIC') and object_schema in ('api', 'public');`).out;
  assert.equal(seq, "0");
});

test("2b. schemas: nobody may create in api or public; only anon may use api", { skip }, () => {
  const rows = sql(`
    select r, s, has_schema_privilege(r, s, 'CREATE'), has_schema_privilege(r, s, 'USAGE')
    from unnest(array['anon', 'authenticated']) r, unnest(array['api', 'public']) s order by 1, 2;`).out;
  assert.equal(rows, ["anon|api|f|t", "anon|public|f|t", "authenticated|api|f|f", "authenticated|public|f|t"].join("\n"));
  // PUBLIC: no CREATE on public (PostgreSQL 15+) and nothing on api
  assert.equal(sql(`select count(*) from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where n.nspname in ('api', 'public') and a.grantee = 0 and a.privilege_type = 'CREATE';`).out, "0");
  assert.equal(sql(`select count(*) from pg_namespace n, aclexplode(n.nspacl) a where n.nspname = 'api' and a.grantee = 0;`).out, "0");
});

test("2c. functions in api: anon may execute only api.ping(); authenticated and PUBLIC nothing", { skip }, () => {
  const exec = (role) =>
    sql(`select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and has_function_privilege('${role}', p.oid, 'EXECUTE');`).out;
  assert.equal(exec("anon"), "ping");
  assert.equal(exec("authenticated"), "");
  assert.equal(sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where n.nspname = 'api' and a.grantee = 0;`).out, "0");
});

test("2d. default privileges: what postgres creates later is closed to anon, authenticated and PUBLIC", { skip }, () => {
  const out = sql(`
    begin;
    create function api.mv_probe() returns int language sql as 'select 1';
    create function public.mv_probe() returns int language sql as 'select 1';
    create table public.mv_probe (id int);
    create sequence public.mv_probe_seq;
    select has_function_privilege('anon', 'api.mv_probe()', 'EXECUTE'),
           has_function_privilege('authenticated', 'api.mv_probe()', 'EXECUTE'),
           has_function_privilege('anon', 'public.mv_probe()', 'EXECUTE'),
           has_table_privilege('anon', 'public.mv_probe', 'SELECT'),
           has_table_privilege('authenticated', 'public.mv_probe', 'INSERT'),
           has_sequence_privilege('anon', 'public.mv_probe_seq', 'USAGE'),
           (select count(*) from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'mv_probe' and a.grantee = 0);
    rollback;`).out;
  assert.equal(out, "f|f|f|f|f|f|0");
});

test("2e. no SECURITY DEFINER function in api without a fixed search_path", { skip }, () => {
  const loose = sql(`
    select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'api' and (p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));`).out;
  assert.equal(loose, "0");
  // and every function in api pins its search_path
  assert.equal(sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');`).out, "0");
});

test("3a. Data API with public credentials: only api.ping() is reachable (the finding)", { skip }, async () => {
  for (const key of [status.PUBLISHABLE_KEY, status.ANON_KEY]) {
    const ping = await api("/rest/v1/rpc/ping", { key, method: "POST", body: {}, headers: { "Content-Profile": "api" } });
    // reachable by design of the current foundations: anyone with the
    // publishable key can call what anon may execute
    assert.equal(ping.status, 200);
    assert.equal(await ping.json(), "ok");
  }
  // the OpenAPI description lists nothing but that one function
  const spec = await (await api("/rest/v1/", { headers: { "Accept-Profile": "api" } })).text();
  assert.ok(!/records|mv_fixture|participation|contributions/.test(spec));
});

test("3b. Data API: schemas not exposed are refused", { skip }, async () => {
  for (const schema of ["public", "auth", "storage", "mv_fixture_private", "pg_catalog"]) {
    const r = await api("/rest/v1/anything", { headers: { "Accept-Profile": schema } });
    assert.ok([404, 406].includes(r.status), `${schema}: ${r.status}`);
    await r.body?.cancel();
  }
});

test("3c. Auth: no sign-up and no anonymous sign-in with the public key", { skip }, async () => {
  const signup = await api("/auth/v1/signup", { method: "POST", body: { email: "visitor@example.com", password: "a-long-test-password-123" } });
  assert.ok(signup.status >= 400 && signup.status < 500, `signup ${signup.status}`);
  await signup.body?.cancel();
  const anon = await api("/auth/v1/signup", { method: "POST", body: {} });
  assert.ok(anon.status >= 400 && anon.status < 500, `anonymous ${anon.status}`);
  await anon.body?.cancel();
});

test("3d. Storage: no bucket to see, none to create with the public key", { skip }, async () => {
  const list = await api("/storage/v1/bucket");
  const buckets = list.ok ? await list.json() : [];
  if (!list.ok) await list.body?.cancel();
  assert.deepEqual(buckets, []);
  const create = await api("/storage/v1/bucket", { method: "POST", body: { name: "probe", public: true } });
  assert.ok(create.status >= 400, `create ${create.status}`);
  await create.body?.cancel();
});

test("3e. GraphQL with the public key reveals no table", { skip }, async () => {
  const r = await api("/graphql/v1", { method: "POST", body: { query: "{ __schema { queryType { fields { name } } } }" } });
  const text = await r.text();
  assert.ok(!/records|mv_fixture|participation|contributions/.test(text));
});

test("4. privilege separation: a dedicated backend role, nothing for the public key", { skip }, async () => {
  sql(DROP);
  sql(FIXTURE);
  sql(`alter role mv_fixture_backend password '${BACKEND_PASSWORD}';`);
  try {
    const as = (query) => sql(query, { user: "mv_fixture_backend", password: BACKEND_PASSWORD, allowError: true });
    // the backend role: its one function, nothing else
    assert.deepEqual(as("select mv_fixture_module.read_first();"), { ok: true, out: "fixture-private-value", err: "" });
    for (const forbidden of [
      "select * from mv_fixture_module.records;",
      "insert into mv_fixture_module.records (value) values ('x');",
      "select api.ping();",
      "create table mv_fixture_module.mine (id int);",
      "create function mv_fixture_module.mine() returns int language sql as 'select 1';",
      "set role mv_fixture_owner;",
      "set role anon;",
      "set role postgres;",
      "select * from auth.users;",
      "select * from storage.objects;",
    ]) {
      const r = as(forbidden);
      assert.equal(r.ok, false, forbidden);
      assert.match(r.err, /permission denied|must be member/, forbidden);
    }
    // the owner role: forced RLS applies to it too, and it cannot log in
    assert.equal(sql("select 1;", { user: "mv_fixture_owner", password: "x", allowError: true }).ok, false);
    // anon (what the public key maps to): neither the data nor the function
    assert.equal(sql("set role anon; select mv_fixture_module.read_first();", { allowError: true }).ok, false);
    assert.equal(sql("set role anon; select count(*) from mv_fixture_module.records;", { allowError: true }).ok, false);
    assert.equal(sql("set role authenticated; select mv_fixture_module.read_first();", { allowError: true }).ok, false);
    for (const key of [status.PUBLISHABLE_KEY, status.ANON_KEY]) {
      for (const profile of ["mv_fixture_module", "api"]) {
        const call = await api("/rest/v1/rpc/read_first", { key, method: "POST", body: {}, headers: { "Content-Profile": profile } });
        assert.ok([401, 403, 404, 406].includes(call.status), `rpc via ${profile}: ${call.status}`);
        assert.ok(!(await call.text()).includes("fixture-private-value"));
      }
      const table = await api("/rest/v1/records", { key, headers: { "Accept-Profile": "mv_fixture_module" } });
      assert.ok([401, 403, 404, 406].includes(table.status), `table ${table.status}`);
      assert.ok(!(await table.text()).includes("fixture-private-value"));
    }
    // a wrong password for the backend role gets nowhere (network
    // connection: password checked, as on the hosted database)
    assert.equal(sql("select 1;", { user: "mv_fixture_backend", password: "wrong", allowError: true }).ok, false);
  } finally {
    sql(DROP);
  }
  assert.equal(sql("select count(*) from pg_roles where rolname like 'mv_fixture%';").out, "0");
});
