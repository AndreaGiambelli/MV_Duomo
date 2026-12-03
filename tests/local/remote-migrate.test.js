// scripts/remote/migrate.sh, exercised against the local container only:
// atomic and idempotent application, refusals, the identity checks. No
// test here connects to anything remote: the staging cases stop before.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ROOT, localStatus, sql, dockerAvailable } from "./helpers.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const SCRIPT = join(ROOT, "scripts/remote/migrate.sh");
let dir;

const run = (args, { env = {}, input = "" } = {}) => {
  const r = spawnSync(SCRIPT, args, { env: { ...process.env, PGPASSWORD: "", ...env }, input, encoding: "utf8" });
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

test("M6. staging: refused without a refs file, with equal refs, with bad values, with no password; production always", { skip }, () => {
  const cfg = (text) => {
    const f = join(dir, `refs-${Math.random()}`);
    writeFileSync(f, text);
    return { MV_REMOTE_PROJECTS: f };
  };
  const cases = [
    [{ MV_REMOTE_PROJECTS: join(dir, "missing") }, /is missing/],
    [cfg("staging_ref=abcdefghijklmnopqrst\nstaging_region=eu-central-1\nproduction_ref=abcdefghijklmnopqrst\n"), /staging ref is the production ref/],
    [cfg("staging_ref=short\nstaging_region=eu-central-1\nproduction_ref=abcdefghijklmnopqrst\n"), /not a project ref/],
    [cfg("staging_ref=abcdefghijklmnopqrst\nstaging_region=moon\nproduction_ref=tsrqponmlkjihgfedcba\n"), /not a region/],
    // valid refs, empty password typed: stops before any connection
    [cfg("staging_ref=abcdefghijklmnopqrst\nstaging_region=eu-central-1\nproduction_ref=tsrqponmlkjihgfedcba\n"), /empty password/],
  ];
  for (const [env, why] of cases) {
    const r = run(["staging", "--check"], { env, input: "\n" });
    assert.notEqual(r.status, 0);
    assert.match(r.out, why);
    assert.ok(!/connected as/.test(r.out), "no connection attempted");
  }
  assert.match(run(["production", "--apply"]).out, /production is not in this phase/);
});

test("M7. the password never travels as an argument", () => {
  const src = readFileSync(SCRIPT, "utf8");
  assert.match(src, /IFS= read -rs PGPASSWORD/);
  assert.match(src, /-e PGPASSWORD /, "passed to docker by name only");
  assert.ok(!/PGPASSWORD=\$|--password|postgresql:\/\//.test(src.replace(/^#.*$/gm, "")), "no password value or connection string on a command line");
});
