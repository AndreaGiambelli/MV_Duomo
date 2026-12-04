// scripts/remote/migrate.sh, exercised against the local container (M*):
// atomic and idempotent application, refusals, the identity checks; and its
// remote path against a stand-in for the Docker CLI (R*): what reaches
// docker and psql, in which order, with which arguments. No test here
// connects to anything remote.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ROOT, localStatus, sql, dockerAvailable } from "./helpers.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const SCRIPT = join(ROOT, "scripts/remote/migrate.sh");
let dir;

const run = (args, { env = {}, input = "" } = {}) => {
  const base = { ...process.env };
  delete base.PGPASSWORD;
  const r = spawnSync(SCRIPT, args, { env: { ...base, ...env }, input, encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
const marker = (environment) =>
  sql(`set role mv_participation_owner; update participation.settings set environment = '${environment}';`);

before(() => {
  dir = mkdtempSync(join(tmpdir(), "mv-migrate-"));
});
after(() => {
  if (status) {
    marker("development");
    sql("drop schema if exists mv_test_apply cascade; delete from supabase_migrations.schema_migrations where version like '2999%';", { allowError: true });
  }
  rmSync(dir, { recursive: true, force: true });
});

test("M1. local check: identity, marker, nothing pending", { skip }, () => {
  const r = run(["local", "--check"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /environment marker: development/);
  assert.match(r.out, /migrations pending: none/);
});

test("M2. a pending migration is applied with its tracking row, once", { skip }, () => {
  const m = join(dir, "ok");
  spawnSync("mkdir", ["-p", m]);
  writeFileSync(join(m, "29990101000000_mv_test_apply.sql"), "begin;\ncreate schema mv_test_apply;\ncreate table mv_test_apply.t (id int);\ncommit;\n");
  const first = run(["local", "--apply"], { env: { MV_MIGRATIONS_DIR: m } });
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /applied: 29990101000000_mv_test_apply/);
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations where version = '29990101000000';").out, "1");
  const again = run(["local", "--apply"], { env: { MV_MIGRATIONS_DIR: m } });
  assert.equal(again.status, 0);
  assert.match(again.out, /migrations pending: none/);
});

test("M3. a failing migration leaves nothing behind, tracking row included", { skip }, () => {
  const m = join(dir, "fail");
  spawnSync("mkdir", ["-p", m]);
  writeFileSync(join(m, "29990101000001_mv_test_fail.sql"), "begin;\ncreate table mv_test_apply.t2 (id int);\nselect 1 / 0;\ncommit;\n");
  const r = run(["local", "--apply"], { env: { MV_MIGRATIONS_DIR: m } });
  assert.notEqual(r.status, 0);
  assert.match(r.out, /failed: nothing of it was applied/);
  assert.equal(sql("select to_regclass('mv_test_apply.t2') is null;").out, "t");
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations where version = '29990101000001';").out, "0");
  // a file without exactly one begin/commit is refused before running
  const odd = join(dir, "odd");
  spawnSync("mkdir", ["-p", odd]);
  writeFileSync(join(odd, "29990101000002_mv_test_odd.sql"), "create table mv_test_apply.t3 (id int);\n");
  const o = run(["local", "--apply"], { env: { MV_MIGRATIONS_DIR: odd } });
  assert.notEqual(o.status, 0);
  assert.match(o.out, /exactly one 'begin;'/);
  assert.equal(sql("select to_regclass('mv_test_apply.t3') is null;").out, "t");
});

test("M4. a database that declares another environment is refused before anything", { skip }, () => {
  marker("staging");
  try {
    for (const action of ["--check", "--apply", "--enable", "--disable"]) {
      const r = run(["local", action]);
      assert.notEqual(r.status, 0, action);
      assert.match(r.out, /declares 'staging', not 'development'/);
    }
  } finally {
    marker("development");
  }
});

test("M5. the switch from the script: off blocks, on restores", { skip }, () => {
  assert.equal(run(["local", "--disable"]).status, 0);
  assert.equal(sql("select operations_enabled from participation.settings;").out, "f");
  assert.equal(run(["local", "--enable"]).status, 0);
  assert.equal(sql("select operations_enabled from participation.settings;").out, "t");
});

test("M6. staging: refused without a refs file, with equal refs, bad values, no certificate, no password; production always", { skip }, () => {
  const pem = join(dir, "m6-ca.crt");
  writeFileSync(pem, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");
  const cfg = (text) => {
    const f = join(dir, `refs-${Math.random()}`);
    writeFileSync(f, text);
    return { MV_REMOTE_PROJECTS: f };
  };
  const good = `staging_pooler_host=aws-1-eu-central-1.pooler.supabase.com\nstaging_ca_cert=${pem}\n`;
  const cases = [
    [{ MV_REMOTE_PROJECTS: join(dir, "missing") }, /is missing/],
    [cfg(`staging_ref=abcdefghijklmnopqrst\nproduction_ref=abcdefghijklmnopqrst\n${good}`), /staging ref is the production ref/],
    [cfg(`staging_ref=short\nproduction_ref=abcdefghijklmnopqrst\n${good}`), /not a project ref/],
    [cfg(`staging_ref=abcdefghijklmnopqrst\nproduction_ref=tsrqponmlkjihgfedcba\nstaging_ca_cert=${pem}\n`), /not a Supabase pooler host/],
    [cfg(`staging_ref=abcdefghijklmnopqrst\nproduction_ref=tsrqponmlkjihgfedcba\nstaging_pooler_host=aws-1-eu-central-1.pooler.supabase.com\n`), /staging_ca_cert .* is missing/],
    // valid configuration, empty password typed: stops before any connection
    [cfg(`staging_ref=abcdefghijklmnopqrst\nproduction_ref=tsrqponmlkjihgfedcba\n${good}`), /empty password/],
  ];
  for (const [env, why] of cases) {
    const r = run(["staging", "--check"], { env, input: "\n" });
    assert.notEqual(r.status, 0);
    assert.match(r.out, why);
    assert.ok(!/connected as/.test(r.out), "no connection attempted");
  }
  assert.match(run(["production", "--apply"]).out, /production is not in this phase/);
});

test("M7. the password never travels as an argument nor in the docker CLI's environment", () => {
  const src = readFileSync(SCRIPT, "utf8").replace(/^\s*#.*$/gm, "");
  assert.match(src, /IFS= read -rs pw/);
  assert.ok(!/-e PGPASSWORD|export [^\n;]*\bpw\b|PGPASSWORD=\$|--password|postgresql:\/\//.test(src), "no password value, variable export or connection string on a command line");
  assert.match(src, /PGSSLMODE=verify-full/);
  assert.ok(!/sslmode=require|PGSSLMODE=require/i.test(src));
});

test("M8. --enable/--disable without a marker row fail, and change nothing", { skip }, () => {
  sql("set role mv_participation_owner; delete from participation.settings;");
  try {
    for (const action of ["--enable", "--disable"]) {
      const r = run(["local", action]);
      assert.notEqual(r.status, 0, action);
      assert.match(r.out, /no environment marker/);
      assert.ok(!/operations_enabled =/.test(r.out));
    }
    assert.equal(sql("select count(*) from participation.settings;").out, "0");
  } finally {
    sql("set role mv_participation_owner; insert into participation.settings (singleton, environment, operations_enabled) values (true, 'development', true);");
  }
});

// ------------------------------------------------ the remote path, simulated
// A stand-in for the Docker CLI: logs each call (arguments, the PG* variables
// it received, whether PGPASSWORD was among them, its standard input) and
// answers the script's queries from a state file, like psql would.
const FAKE_DOCKER = `#!/usr/bin/env node
const fs = require("fs");
const state = JSON.parse(fs.readFileSync(process.env.FAKE_DOCKER_STATE, "utf8"));
const argv = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PG")));
const interactive = argv.includes("-it");
const stdin = argv[0] === "run" && !interactive ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(process.env.FAKE_DOCKER_LOG, JSON.stringify({ argv, env, stdin }) + "\\n");
if (argv[0] === "inspect") { process.stdout.write("fake/supabase-postgres:17\\n"); process.exit(0); }
if (argv[0] !== "run" || interactive) process.exit(0);
const sql = stdin.slice(stdin.indexOf("\\n") + 1);
const answer = [
  ["current_user", "postgres.abcdefghijklmnopqrst @ postgres, PostgreSQL 17.6, TLS true"],
  ["to_regclass('participation.settings')", state.settings ? "t" : "f"],
  ["'undeclared')", state.marker ?? "undeclared"],
  ["to_regclass('supabase_migrations.schema_migrations')", state.history ? "t" : "f"],
  ["string_agg(version", state.applied ?? ""],
  ["with u as (update", String(state.updated ?? 1)],
  ["count(*) from participation.settings", String(state.markerRows ?? 0)],
].find(([k]) => sql.includes(k));
if (answer) process.stdout.write(answer[1] + "\\n");
`;
const REF = "abcdefghijklmnopqrst";
const PASSWORD = "Fake pässword; not real $HOME";
const IMAGE = "fake/supabase-postgres:17";
const MIGRATIONS = existsSync(join(ROOT, "supabase/migrations")) ? readdirSync(join(ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql")) : [];

function remote(action, { state = {}, input, host = "aws-1-eu-central-1.pooler.supabase.com", cert = true, env = {}, args = [] } = {}) {
  const d = mkdtempSync(join(dir, "fake-"));
  const docker = join(d, "docker");
  writeFileSync(docker, FAKE_DOCKER);
  chmodSync(docker, 0o755);
  const pem = join(d, "ca.crt");
  writeFileSync(pem, cert ? "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n" : "not a certificate\n");
  writeFileSync(join(d, "refs"), `staging_ref=${REF}\nproduction_ref=tsrqponmlkjihgfedcba\nstaging_pooler_host=${host}\nstaging_ca_cert=${pem}\n`);
  writeFileSync(join(d, "state.json"), JSON.stringify(state));
  const r = run(["staging", action, ...args], {
    input: input ?? `${PASSWORD}\n${REF}\n`,
    env: { MV_DOCKER: docker, MV_REMOTE_PROJECTS: join(d, "refs"), FAKE_DOCKER_STATE: join(d, "state.json"), FAKE_DOCKER_LOG: join(d, "log"), ...env },
  });
  const calls = existsSync(join(d, "log")) ? readFileSync(join(d, "log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const runs = calls.filter((c) => c.argv[0] === "run");
  const sqlOf = (c) => c.stdin.slice(c.stdin.indexOf("\n") + 1);
  return { ...r, runs, sqlOf, pem };
}
const DDL = /\b(create|insert|update|delete|drop|alter|grant|revoke|truncate)\b/i;

test("R1. --check on an empty database is read-only: no DDL, nothing created, every session read-only", () => {
  const r = remote("--check", { state: {} });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /migration history table: absent/);
  assert.match(r.out, /migrations applied: none/);
  for (const m of MIGRATIONS) assert.ok(r.out.includes(m), m);
  assert.ok(r.runs.length >= 3);
  for (const c of r.runs) {
    const sql = r.sqlOf(c);
    assert.match(sql, /^set session characteristics as transaction read only;/);
    assert.ok(!DDL.test(sql), sql);
  }
  assert.ok(!r.runs.some((c) => r.sqlOf(c).includes("string_agg")), "no read of a table that does not exist");
});

test("R2. docker gets docker's options, psql gets psql's: nothing of psql before the image", () => {
  const r = remote("--check", { state: { settings: true, marker: "staging (disabled)", history: true } });
  assert.equal(r.status, 0, r.out);
  for (const c of r.runs) {
    const i = c.argv.indexOf(IMAGE);
    assert.ok(i > 0, "image present");
    const before = c.argv.slice(0, i);
    const after = c.argv.slice(i + 1);
    for (const psqlOnly of ["-q", "-At", "-v", "-c", "-X", "ON_ERROR_STOP=1"]) assert.ok(!before.includes(psqlOnly), `${psqlOnly} given to docker`);
    assert.deepEqual(before.slice(0, 4), ["run", "-i", "--rm", "--pull"]);
    assert.equal(before[before.indexOf("--entrypoint") + 1], "sh");
    assert.ok(before.includes(`${r.pem}:/mv/ca.crt:ro`) && before[before.indexOf(`${r.pem}:/mv/ca.crt:ro`) - 1] === "--volume");
    assert.deepEqual(after.slice(0, 3), ["-c", after[1], "sh"]);
    assert.match(after[1], /read -r PGPASSWORD.*exec psql "\$@"/);
    assert.deepEqual(after.slice(3, 8), ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"]);
  }
});

test("R3. the password: first line of stdin only; never in arguments, in docker's environment or as -e", () => {
  const r = remote("--check", { state: { settings: true, marker: "staging (disabled)", history: true } });
  assert.equal(r.status, 0, r.out);
  assert.ok(!r.out.includes(PASSWORD), "not printed");
  for (const c of r.runs) {
    assert.equal(c.stdin.split("\n")[0], PASSWORD);
    assert.ok(!c.argv.some((a) => a.includes(PASSWORD)), "not an argument");
    assert.ok(!("PGPASSWORD" in c.env), "not in docker's environment");
    assert.ok(!c.argv.includes("PGPASSWORD"));
  }
  // a password already in the environment is refused, not used
  const pre = remote("--check", { env: { PGPASSWORD: "x" } });
  assert.notEqual(pre.status, 0);
  assert.match(pre.out, /PGPASSWORD is set/);
  assert.equal(pre.runs.length, 0);
});

test("R4. TLS verify-full with the project's certificate, the dashboard's host as given", () => {
  for (const host of ["aws-0-eu-central-1.pooler.supabase.com", "aws-1-eu-central-1.pooler.supabase.com", "gcp-0-europe-west3.pooler.supabase.com"]) {
    const r = remote("--check", { host, state: {} });
    assert.equal(r.status, 0, `${host}: ${r.out}`);
    for (const c of r.runs) {
      assert.equal(c.env.PGHOST, host);
      assert.equal(c.env.PGSSLMODE, "verify-full");
      assert.equal(c.env.PGSSLROOTCERT, "/mv/ca.crt");
      assert.equal(c.env.PGUSER, `postgres.${REF}`);
      assert.equal(c.env.PGPORT, "5432");
    }
  }
  for (const host of ["db.abcdefghijklmnopqrst.supabase.co", "aws-0-eu-central-1.pooler.supabase.com.example.org", "eu-central-1.pooler.supabase.com", "aws-0-eu-central-1.pooler.supabase.com:6543", "example.org"]) {
    const r = remote("--check", { host });
    assert.notEqual(r.status, 0, host);
    assert.match(r.out, /not a Supabase pooler host/);
    assert.equal(r.runs.length, 0);
  }
  const bad = remote("--check", { cert: false });
  assert.notEqual(bad.status, 0);
  assert.match(bad.out, /not a PEM certificate/);
  assert.equal(bad.runs.length, 0);
});

test("R5. --apply: a wrong ref typed stops with no DDL; the right one creates the history, then each migration in one transaction, then the marker OFF", () => {
  const wrong = remote("--apply", { state: {}, input: `${PASSWORD}\nzzzzzzzzzzzzzzzzzzzz\n` });
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.out, /does not match/);
  for (const c of wrong.runs) assert.ok(!DDL.test(wrong.sqlOf(c)), wrong.sqlOf(c));

  const ok = remote("--apply", { state: { settings: true, markerRows: 0 } });
  assert.equal(ok.status, 0, ok.out);
  const writes = ok.runs.map((c) => ok.sqlOf(c)).filter((s) => !s.startsWith("set session characteristics"));
  assert.match(writes[0], /create table if not exists supabase_migrations\.schema_migrations/);
  const migrations = writes.filter((s) => s.includes("insert into supabase_migrations.schema_migrations"));
  assert.equal(migrations.length, MIGRATIONS.length);
  for (const s of migrations) {
    assert.match(s, /^begin;\n/);
    assert.match(s, /\ncommit;\n$/);
    assert.equal(s.match(/^(begin|commit);$/gm).length, 2, "the file's own begin/commit removed");
  }
  assert.ok(writes.some((s) => /insert into participation\.settings .* values \(true, 'staging', false\)/.test(s)), "marker declared, switch off");
});

test("R6. --enable/--disable: refused without a marker; failing when no row is updated; ok on exactly one", () => {
  const none = remote("--enable", { state: { settings: true } });
  assert.notEqual(none.status, 0);
  assert.match(none.out, /no environment marker/);
  assert.ok(!none.runs.some((c) => /update/i.test(none.sqlOf(c))), "nothing sent");

  const zero = remote("--disable", { state: { settings: true, marker: "staging (enabled)", history: true, updated: 0 } });
  assert.notEqual(zero.status, 0);
  assert.match(zero.out, /no marker row .* \(0 rows\): nothing changed/);
  assert.ok(!/operations_enabled =/.test(zero.out));

  const one = remote("--disable", { state: { settings: true, marker: "staging (enabled)", history: true, updated: 1 } });
  assert.equal(one.status, 0, one.out);
  assert.match(one.out, /operations_enabled = false/);

  const other = remote("--enable", { state: { settings: true, marker: "production (enabled)" } });
  assert.notEqual(other.status, 0);
  assert.match(other.out, /declares 'production', not 'staging'/);
});

test("R7. --set-backend-password: an interactive psql, \\password given to psql, no password on stdin or in the environment", () => {
  const r = remote("--set-backend-password", { state: { settings: true, marker: "staging (disabled)", history: true } });
  assert.equal(r.status, 0, r.out);
  const tty = r.runs.filter((c) => c.argv.includes("-it"));
  assert.equal(tty.length, 1);
  const { argv, env, stdin } = tty[0];
  const i = argv.indexOf(IMAGE);
  assert.equal(argv[argv.indexOf("--entrypoint") + 1], "psql");
  assert.ok(argv.indexOf("-it") < i);
  assert.deepEqual(argv.slice(i + 1), ["-X", "-c", "\\password mv_participation_backend"]);
  assert.equal(env.PGSSLMODE, "verify-full");
  assert.ok(!("PGPASSWORD" in env));
  assert.equal(stdin, "");
});

// ---------------------------------------- one marker and switch per module
const switches = () =>
  sql("select (select operations_enabled from participation.settings) || ',' || (select operations_enabled from contributions.settings);").out;

test("M9. --module: each module's switch on its own; Participation and Contributions never move together", { skip }, () => {
  assert.equal(switches(), "true,true");
  try {
    const off = run(["local", "--disable", "--module", "contributions"]);
    assert.equal(off.status, 0, off.out);
    assert.match(off.out, /operations_enabled = false \(contributions only\)/);
    assert.equal(switches(), "true,false", "Participation untouched");
    assert.equal(run(["local", "--disable"]).status, 0, "without --module: Participation, as before");
    assert.equal(switches(), "false,false");
    assert.equal(run(["local", "--enable", "--module", "contributions"]).status, 0);
    assert.equal(switches(), "false,true", "Contributions back on, Participation still off");
  } finally {
    run(["local", "--enable"]);
    run(["local", "--enable", "--module", "contributions"]);
  }
  assert.equal(switches(), "true,true");
});

test("M10. --check shows every module's marker; another environment in any of them is refused", { skip }, () => {
  const r = run(["local", "--check"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /environment marker: development/);
  assert.match(r.out, /environment marker \[contributions\]: development/);
  sql("set role mv_contributions_owner; update contributions.settings set environment = 'staging'; reset role;");
  try {
    for (const action of [["--check"], ["--enable"], ["--disable", "--module", "contributions"]]) {
      const x = run(["local", ...action]);
      assert.notEqual(x.status, 0, action.join(" "));
      assert.match(x.out, /declares 'staging', not 'development'/);
    }
  } finally {
    sql("set role mv_contributions_owner; update contributions.settings set environment = 'development'; reset role;");
  }
});

test("M11. --module: only with the switch or the password, only known modules; a module without its marker refuses", { skip }, () => {
  for (const args of [["--check", "--module", "contributions"], ["--apply", "--module", "contributions"], ["--enable", "--module", "research_analytics"], ["--enable", "--module"], ["--enable", "contributions"]]) {
    const r = run(["local", ...args]);
    assert.notEqual(r.status, 0, args.join(" "));
  }
  sql("set role mv_contributions_owner; delete from contributions.settings; reset role;");
  try {
    const r = run(["local", "--enable", "--module", "contributions"]);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /no environment marker/);
    assert.equal(sql("select operations_enabled from participation.settings;").out, "t", "Participation untouched");
  } finally {
    sql("set role mv_contributions_owner; insert into contributions.settings (singleton, environment, operations_enabled) values (true, 'development', true); reset role;");
  }
});

test("R8. --set-backend-password --module contributions: psql's \\password for that role only", () => {
  const r = remote("--set-backend-password", { state: { settings: true, marker: "staging (disabled)", history: true } });
  assert.equal(r.status, 0, r.out);
  const c = remote("--set-backend-password", { state: { settings: true, marker: "staging (disabled)", history: true }, args: ["--module", "contributions"] });
  assert.equal(c.status, 0, c.out);
  const tty = c.runs.filter((x) => x.argv.includes("-it"));
  assert.equal(tty.length, 1);
  assert.deepEqual(tty[0].argv.slice(tty[0].argv.indexOf(IMAGE) + 1), ["-X", "-c", "\\password mv_contributions_backend"]);
});
