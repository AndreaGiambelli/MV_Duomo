// Against the real local Supabase (Colima + Supabase CLI 3.4.0):
//
//   source scripts/local-env/env.sh && supabase start   (once)
//   npm run test:local
//
// 1. migrations from a clean database, twice, same result
// 2. the module roles and schemas in the catalogs
// 3. each backend role logged in for real (password checked, as on the
//    hosted database): its own ping, nothing else
// 4. the adapter (backend/shared/postgres.js) from Node against the
//    database: parameters, SQL injection, wrong role, wrong password,
//    unreachable database
// 5. the Data API: no module schema exposed, no way to become a module role
// Every test skips if the local stack isn't running. Passwords: random per
// run, set in the local container only, never printed.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ROOT, localStatus, supabaseCli, sql, dockerAvailable, DB_CONTAINER } from "./helpers.js";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (source scripts/local-env/env.sh && supabase start)";
const MODULES = Object.keys(MODULE_DATABASE); // participation, contributions, research_analytics
const SCHEMAS = MODULES.map((m) => MODULE_DATABASE[m].schema);
const PLATFORM_ROLES = ["anon", "authenticated", "service_role", "authenticator"];
void ROOT;

// one random password per backend role, for this run
const PASSWORDS = Object.fromEntries(MODULES.map((m) => [m, randomBytes(18).toString("base64url")]));
function provision() {
  for (const m of MODULES) sql(`alter role ${MODULE_DATABASE[m].role} password '${PASSWORDS[m]}';`);
}
const as = (module, query) => sql(query, { user: MODULE_DATABASE[module].role, password: PASSWORDS[module], allowError: true });
const binding = (module, { user = MODULE_DATABASE[module].role, password = PASSWORDS[module], port = 54322 } = {}) => ({
  connectionString: `postgresql://${user}:${password}@127.0.0.1:${port}/postgres`,
  host: "127.0.0.1",
  port,
  user,
  database: "postgres",
});

function fingerprint() {
  const dump = spawnSync("docker", ["exec", DB_CONTAINER, "pg_dump", "-U", "postgres", "--schema-only", ...SCHEMAS.map((s) => `--schema=${s}`)], { encoding: "utf8" })
    .stdout // pg_dump 17 adds \restrict / \unrestrict lines with a random token
    .split("\n")
    .filter((line) => !/^\\(un)?restrict /.test(line))
    .join("\n");
  const roles = sql(`
    select string_agg(format('%s %s %s %s %s %s %s', rolname, rolcanlogin, rolinherit, rolbypassrls, rolcreaterole, rolconnlimit, rolconfig), E'\n' order by rolname)
    from pg_roles where rolname like 'mv\\_%';`).out;
  const acl = sql(`select coalesce(string_agg(format('%s %s %s %s', defaclrole::regrole, defaclnamespace::regnamespace, defaclobjtype, defaclacl::text), E'\n' order by 1), '') from pg_default_acl;`).out;
  return createHash("sha256").update(dump + roles + acl).digest("hex");
}

// a probe in the participation schema: a private table and an echo
// function, created as the owner, removed afterwards
const PROBE = `
  set role mv_participation_owner;
  create table participation.mv_probe_secret (value text);
  insert into participation.mv_probe_secret values ('probe-private-value');
  create function participation.mv_probe_echo(input text) returns text
    language sql stable security invoker set search_path = '' as $$ select input $$;
  revoke all on function participation.mv_probe_echo(text) from public;
  grant execute on function participation.mv_probe_echo(text) to mv_participation_backend;
  reset role;`;
const DROP_PROBE = `drop table if exists participation.mv_probe_secret; drop function if exists participation.mv_probe_echo(text);`;
after(() => {
  if (status) sql(DROP_PROBE, { allowError: true });
});

test("1. migrations apply to a clean database, reproducibly", { skip, timeout: 300000 }, () => {
  supabaseCli(["db", "reset"]);
  const first = fingerprint();
  supabaseCli(["db", "reset"]);
  assert.equal(fingerprint(), first, "two clean resets give different schemas, roles or default privileges");
  // as postgres: the modules without the identity check yet answer "ok";
  // participation answers only to its backend login (migration
  // 20261204150000_participation_identity)
  // as postgres: every module's ping has the identity check and refuses
  // (participation, contributions, research_analytics: migration 20261207090000)
  for (const s of SCHEMAS) assert.equal(sql(`select ${s}.ping();`).out, "wrong_identity", s);
  // no module schema or ping in "public", no old "api" schema
  assert.equal(sql(`select count(*) from pg_namespace where nspname = 'api';`).out, "0");
});

test("2a. module roles: attributes, limits, settings", { skip }, () => {
  const rows = sql(`
    select rolname, rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolconnlimit,
           array_to_string(rolconfig, ';')
    from pg_roles where rolname like 'mv\\_%' order by rolname;`).out.split("\n");
  assert.deepEqual(rows, [
    "mv_contributions_backend|t|f|f|f|f|f|f|6|search_path=\"\";statement_timeout=5s;idle_in_transaction_session_timeout=10s",
    "mv_contributions_owner|f|f|f|f|f|f|f|-1|",
    "mv_participation_backend|t|f|f|f|f|f|f|6|search_path=\"\";statement_timeout=5s;idle_in_transaction_session_timeout=10s",
    "mv_participation_owner|f|f|f|f|f|f|f|-1|",
    "mv_research_analytics_backend|t|f|f|f|f|f|f|6|search_path=\"\";statement_timeout=3s;idle_in_transaction_session_timeout=10s",
    "mv_research_analytics_owner|f|f|f|f|f|f|f|-1|",
  ]);
});

test("2b. role memberships: no backend is a member of anything, no platform role of a module role", { skip }, () => {
  // what each backend role belongs to (directly or not): nothing
  for (const m of MODULES) {
    const role = MODULE_DATABASE[m].role;
    assert.equal(sql(`select count(*) from pg_auth_members where member = '${role}'::regrole;`).out, "0", role);
    // its members: only postgres, which created it, with the ADMIN option
    // PostgreSQL 16 gives the creator (to manage it: password, limits),
    // without INHERIT or SET (it can't use the role's privileges)
    assert.equal(
      sql(`select string_agg(format('%s %s %s %s', member::regrole, admin_option, inherit_option, set_option), ',') from pg_auth_members where roleid = '${role}'::regrole;`).out,
      "postgres t f f",
      `members of ${role}`,
    );
  }
  // the platform roles can't become a module role (the Data API switches
  // role from authenticator: it must not reach ours)
  for (const r of PLATFORM_ROLES) {
    const reach = sql(`select coalesce(string_agg(rolname, ','), '') from pg_roles where rolname like 'mv\\_%' and pg_has_role('${r}', oid, 'MEMBER');`).out;
    assert.equal(reach, "", r);
  }
  // owners: only postgres (which runs the migrations) is a member
  const owners = sql(`select string_agg(distinct format('%s<-%s', roleid::regrole, member::regrole), ',') from pg_auth_members where roleid::regrole::text like 'mv\\_%\\_owner';`).out;
  assert.equal(owners, "mv_contributions_owner<-postgres,mv_participation_owner<-postgres,mv_research_analytics_owner<-postgres");
});

test("2c. schemas: owned by their owner, USAGE for their backend only, nothing for anyone else", { skip }, () => {
  for (const m of MODULES) {
    const { schema, role } = MODULE_DATABASE[m];
    assert.equal(sql(`select nspowner::regrole from pg_namespace where nspname = '${schema}';`).out, `mv_${m}_owner`);
    for (const other of [...MODULES.map((o) => MODULE_DATABASE[o].role), ...PLATFORM_ROLES]) {
      const usage = sql(`select has_schema_privilege('${other}', '${schema}', 'USAGE'), has_schema_privilege('${other}', '${schema}', 'CREATE');`).out;
      assert.equal(usage, other === role ? "t|f" : "f|f", `${other} on ${schema}`);
    }
    // PUBLIC: nothing on the schema
    assert.equal(sql(`select count(*) from pg_namespace n, aclexplode(n.nspacl) a where n.nspname = '${schema}' and a.grantee = 0;`).out, "0");
  }
});

test("2d. functions: each ping executable by its own backend only; pinned search_path; definers listed", { skip }, () => {
  for (const m of MODULES) {
    const { schema } = MODULE_DATABASE[m];
    for (const other of [...MODULES, ...PLATFORM_ROLES]) {
      const role = MODULE_DATABASE[other]?.role ?? other;
      assert.equal(sql(`select has_function_privilege('${role}', '${schema}.ping()', 'EXECUTE');`).out, other === m ? "t" : "f", `${role} -> ${schema}.ping`);
    }
  }
  // every function pins its search_path; SECURITY DEFINER only where a
  // module needs it (application functions and synthetic triggers), owned
  // by the module's owner
  const loose = sql(`
    select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in (${SCHEMAS.map((s) => `'${s}'`).join(",")})
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""');`).out;
  assert.equal(loose, "0", "a function without an empty search_path");
  const definers = sql(`
    select coalesce(string_agg(format('%s.%s %s', n.nspname, p.proname, pg_get_userbyid(p.proowner)), ',' order by n.nspname, p.proname), '')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in (${SCHEMAS.map((s) => `'${s}'`).join(",")}) and p.prosecdef;`).out;
  assert.equal(definers, "contributions.classify_synthetic mv_contributions_owner,contributions.confirm_file mv_contributions_owner,contributions.register_file mv_contributions_owner,contributions.submit mv_contributions_owner,participation.cast_vote mv_participation_owner,participation.classify_synthetic mv_participation_owner,participation.poll_state mv_participation_owner,research_analytics.record mv_research_analytics_owner");
});

test("2e. default privileges: what the owners and postgres create later is closed", { skip }, () => {
  const out = sql(`
    begin;
    set local role mv_contributions_owner;
    create function contributions.mv_later() returns int language sql as 'select 1';
    create table contributions.mv_later (id int);
    reset role;
    create function public.mv_later() returns int language sql as 'select 1';
    create table public.mv_later (id int);
    select has_function_privilege('mv_contributions_backend', 'contributions.mv_later()', 'EXECUTE'),
           has_table_privilege('mv_contributions_backend', 'contributions.mv_later', 'SELECT'),
           has_function_privilege('anon', 'public.mv_later()', 'EXECUTE'),
           has_table_privilege('authenticated', 'public.mv_later', 'SELECT'),
           has_function_privilege('mv_participation_backend', 'public.mv_later()', 'EXECUTE'),
           (select count(*) from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'mv_later' and a.grantee = 0);
    rollback;`).out;
  assert.equal(out, "f|f|f|f|f|0");
});

test("3a. before provisioning nobody can log in as a backend role", { skip }, () => {
  // the migration sets no password: after a reset the roles have none
  assert.equal(sql(`select count(*) from pg_authid where rolname like 'mv\\_%' and rolpassword is not null;`).out, "0");
  for (const m of MODULES) assert.equal(as(m, "select 1;").ok, false, m);
  for (const m of MODULES) assert.equal(sql("select 1;", { user: `mv_${m}_owner`, password: "anything", allowError: true }).ok, false, `${m} owner`);
});

test("3b. each backend role: its own ping, nothing of the other modules", { skip }, () => {
  provision();
  for (const m of MODULES) {
    assert.deepEqual(as(m, `select ${MODULE_DATABASE[m].schema}.ping();`), { ok: true, out: "ok", err: "" }, m);
    for (const other of MODULES.filter((o) => o !== m)) {
      const r = as(m, `select ${MODULE_DATABASE[other].schema}.ping();`);
      assert.equal(r.ok, false, `${m} -> ${other}`);
      assert.match(r.err, /permission denied/);
    }
  }
  // a wrong password gets nowhere (network connection, scram-sha-256)
  assert.equal(sql("select 1;", { user: "mv_participation_backend", password: "wrong-password", allowError: true }).ok, false);
});

test("3c. backend roles: no direct table access, no escalation, no platform data", { skip }, () => {
  provision();
  sql(DROP_PROBE);
  sql(PROBE);
  try {
    // the function granted to it works...
    assert.equal(as("participation", "select participation.mv_probe_echo('x');").out, "x");
    // ...everything else is refused
    const forbidden = {
      participation: [
        "select * from participation.mv_probe_secret;",
        "insert into participation.mv_probe_secret values ('x');",
        "create table participation.mine (id int);",
        "create function participation.mine() returns int language sql as 'select 1';",
        "alter function participation.ping() owner to mv_participation_backend;",
        "set role mv_participation_owner;",
        "set role postgres;",
        "set role service_role;",
        "set role authenticator;",
        "set session authorization postgres;",
        "create role mv_evil login;",
        "create schema mv_evil;",
        "select * from auth.users;",
        "select * from storage.objects;",
        "select * from vault.decrypted_secrets;",
        "copy participation.mv_probe_secret to stdout;",
        "select pg_read_file('/etc/passwd');",
      ],
      contributions: ["select participation.mv_probe_echo('x');", "select * from participation.mv_probe_secret;"],
      research_analytics: ["select participation.mv_probe_echo('x');", "set role mv_participation_backend;"],
    };
    for (const [m, queries] of Object.entries(forbidden)) {
      for (const q of queries) {
        const r = as(m, q);
        assert.equal(r.ok, false, `${m}: ${q}`);
        assert.match(r.err, /permission denied|must be member|must be owner|must be able to SET ROLE|does not exist|not allowed/, `${m}: ${q} -> ${r.err}`);
        assert.ok(!r.out.includes("probe-private-value"), q);
      }
    }
    // a GRANT without the grant option: PostgreSQL only warns, and grants nothing
    const passOn = as("participation", "grant execute on function participation.ping() to anon;");
    assert.match(passOn.err, /no privileges were granted/);
    assert.equal(sql("select has_function_privilege('anon', 'participation.ping()', 'EXECUTE');").out, "f");
    // empty search_path: an unqualified name is not found, even its own
    const unqualified = as("participation", "select ping();");
    assert.equal(unqualified.ok, false);
    assert.match(unqualified.err, /does not exist/);
    // and the platform roles see nothing of it either
    for (const r of PLATFORM_ROLES) {
      const q = sql(`set role ${r}; select participation.mv_probe_echo('x');`, { allowError: true });
      assert.equal(q.ok, false, r);
    }
  } finally {
    sql(DROP_PROBE);
  }
});

test("4a. adapter against the database: parameters only, SQL injection is just text", { skip }, async () => {
  provision();
  sql(DROP_PROBE);
  sql(PROBE);
  try {
    const db = createModuleDatabase(binding("participation"), { module: "participation", allow: ["ping", "mv_probe_echo"] });
    assert.equal(await db.call("ping"), "ok");
    for (const evil of [
      "'); drop table participation.mv_probe_secret; --",
      "x' or '1'='1",
      "$1); select pg_sleep(10); --",
      "\\'; select * from participation.mv_probe_secret; --",
      "ok\u0000",
    ].filter((v) => !v.includes("\u0000"))) {
      assert.equal(await db.call("mv_probe_echo", [evil]), evil);
    }
    // the table survived, untouched
    assert.equal(sql("select count(*) from participation.mv_probe_secret;").out, "1");
    // a function of the schema not declared by the module: refused before
    // reaching the database
    await assert.rejects(db.call("mv_probe_secret"), /function not allowed/);
  } finally {
    sql(DROP_PROBE);
  }
});

test("4b. adapter: wrong password, other module's function, unreachable database", { skip }, async (t) => {
  provision();
  t.mock.method(console, "error", () => {}); // the adapter's log lines (codes only)
  const bad = createModuleDatabase(binding("participation", { password: "wrong-password" }), { module: "participation", allow: ["ping"] });
  await assert.rejects(bad.call("ping"), (e) => e.status === 503 && e.code === "upstream_unavailable");
  // contributions' binding asked to call a function that exists in its
  // schema only by name: the database refuses (42883 / 42501 -> 502)
  const contributions = createModuleDatabase(binding("contributions"), { module: "contributions", allow: ["ping", "mv_probe_echo"] });
  assert.equal(await contributions.call("ping"), "ok");
  await assert.rejects(contributions.call("mv_probe_echo", ["x"]), (e) => e.status === 502);
  // nothing listening
  const down = createModuleDatabase(binding("participation", { port: 59999 }), { module: "participation", allow: ["ping"], timeoutMs: 2000 });
  await assert.rejects(down.call("ping"), (e) => e.status === 503);
});

// --- the Data API (what a visitor could reach by calling Supabase directly)

const api = (path, { key = status?.PUBLISHABLE_KEY, bearer, method = "GET", headers = {}, body } = {}) =>
  fetch(`${status.API_URL}${path}`, {
    method,
    headers: {
      apikey: key,
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : key?.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}),
      ...headers,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

// an HS256 token signed with the local stack's JWT secret: what someone
// holding the project's secret could forge
function localJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase-demo", exp: Math.floor(Date.now() / 1000) + 300, ...payload })}`;
  return `${head}.${createHmac("sha256", status.JWT_SECRET).update(head).digest("base64url")}`;
}

test("5a. Data API: no module schema exposed, with any key", { skip }, async () => {
  for (const key of [status.PUBLISHABLE_KEY, status.ANON_KEY, status.SERVICE_ROLE_KEY, status.SECRET_KEY]) {
    for (const schema of [...SCHEMAS, "api", "public", "auth", "storage"]) {
      const rpc = await api("/rest/v1/rpc/ping", { key, method: "POST", body: {}, headers: { "Content-Profile": schema } });
      assert.ok([401, 403, 404, 406].includes(rpc.status), `${schema}: ${rpc.status}`);
      assert.ok(!(await rpc.text()).includes('"ok"'), schema);
    }
  }
  // the OpenAPI description and GraphQL mention none of them
  const spec = await (await api("/rest/v1/")).text();
  const graphql = await (await api("/graphql/v1", { method: "POST", body: { query: "{ __schema { queryType { fields { name } } } }" } })).text();
  for (const name of [...SCHEMAS, "mv_probe", "ping"]) {
    assert.ok(!spec.includes(name), `OpenAPI mentions ${name}`);
    assert.ok(!graphql.includes(name), `GraphQL mentions ${name}`);
  }
});

test("5b. Data API: a forged JWT can't become a module role", { skip }, async () => {
  // control: a token signed the same way with role anon is accepted, so a
  // refusal below is about the role, not the signature
  const control = await api("/rest/v1/", { bearer: localJwt({ role: "anon" }) });
  assert.equal(control.status, 200, "the local JWT secret doesn't sign valid tokens: the test would prove nothing");
  await control.body?.cancel();
  for (const role of [...MODULES.map((m) => MODULE_DATABASE[m].role), ...MODULES.map((m) => `mv_${m}_owner`), "postgres"]) {
    const r = await api("/rest/v1/rpc/ping", { bearer: localJwt({ role }), method: "POST", body: {}, headers: { "Content-Profile": "participation" } });
    const text = await r.text();
    assert.ok(r.status >= 400, `${role}: ${r.status}`);
    assert.ok(!text.includes('"ok"'), role);
    // with the default schema too: the role switch itself fails
    const root = await api("/rest/v1/", { bearer: localJwt({ role }) });
    assert.ok(root.status >= 400, `${role} root: ${root.status}`);
    await root.body?.cancel();
  }
});

test("5c. Auth: no sign-up and no anonymous sign-in with the public key", { skip }, async () => {
  const signup = await api("/auth/v1/signup", { method: "POST", body: { email: "visitor@example.com", password: "a-long-test-password-123" } });
  assert.ok(signup.status >= 400 && signup.status < 500, `signup ${signup.status}`);
  await signup.body?.cancel();
  const anon = await api("/auth/v1/signup", { method: "POST", body: {} });
  assert.ok(anon.status >= 400 && anon.status < 500, `anonymous ${anon.status}`);
  await anon.body?.cancel();
});

test("5d. Storage: no bucket to see, none to create with the public key", { skip }, async () => {
  const list = await api("/storage/v1/bucket");
  const buckets = list.ok ? await list.json() : [];
  if (!list.ok) await list.body?.cancel();
  assert.deepEqual(buckets, []);
  const create = await api("/storage/v1/bucket", { method: "POST", body: { name: "probe", public: true } });
  assert.ok(create.status >= 400, `create ${create.status}`);
  await create.body?.cancel();
});
