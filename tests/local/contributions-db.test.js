// Contributions V1 in the real local Supabase, through the real adapter
// logged in as mv_contributions_backend (password checked): migration
// 20261204200000_contributions_core. Every test uses its own page ids
// (submission) and removes what it wrote.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const PASSWORD = randomBytes(18).toString("base64url");
const OTHER_PASSWORD = randomBytes(18).toString("base64url");
const binding = (role = MODULE_DATABASE.contributions.role, password = PASSWORD) => ({
  connectionString: `postgresql://${role}:${password}@127.0.0.1:54322/postgres`,
  host: "127.0.0.1",
  user: role,
  database: "postgres",
});
const db = (env = "development") => {
  const d = createModuleDatabase(binding(), { module: "contributions", allow: ["ping", "register_file", "submit"] });
  return {
    ping: () => d.call("ping", []),
    file: (sub, type = "image/jpeg", size = 1000) => d.call("register_file", [env, sub, type, size]),
    submit: (sub, p) => d.call("submit", [env, sub, JSON.stringify(p)]),
  };
};
const sub = () => randomBytes(16).toString("base64url");
const CONSENT = { privacy: true, version: "bozza-2026-11-30" };
const ricordo = (extra = {}) => ({ kind: "ricordo", type: "ricordo", text: "Ricordo le insegne accese nel 1960.", period: "1960", name: null, email: null, consent: CONSENT, ...extra });
const materiale = (extra = {}) => ({
  kind: "materiale", mode: "caricamento", rights: "possesso", name: "Prova", email: "prova@example.org",
  period: null, author: null, text: null, link: null, attachments: [], consent: CONSENT, ...extra,
});
const subs = [];
const track = (s) => (subs.push(s), s);
const counts = () => sql("select (select count(*) from contributions.submissions) || ',' || (select count(*) from contributions.files);").out;
const settings = (assignments) => sql(`set role mv_contributions_owner; update contributions.settings set ${assignments}; reset role;`);
const marker = (environment, enabled = true) =>
  sql(environment === null
    ? "set role mv_contributions_owner; delete from contributions.settings; reset role;"
    : `set role mv_contributions_owner;
       insert into contributions.settings (singleton, environment, operations_enabled) values (true, '${environment}', ${enabled})
       on conflict (singleton) do update set environment = excluded.environment, operations_enabled = excluded.operations_enabled;
       reset role;`);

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

before(() => {
  if (!status) return;
  sql(`alter role mv_contributions_backend password '${PASSWORD}';`);
  sql(`alter role mv_participation_backend password '${OTHER_PASSWORD}';`);
  marker("development");
  settings("max_submissions_per_minute = 10, max_upload_bytes_per_hour = 500000000, max_files_per_submission = 10");
});
after(() => {
  if (!status) return;
  marker("development");
  settings("max_submissions_per_minute = 10, max_upload_bytes_per_hour = 500000000, max_files_per_submission = 10");
  sql("set role mv_contributions_owner; delete from contributions.submissions; delete from contributions.files; delete from contributions.usage; reset role;", { allowError: true });
});

test("K1. schema: tables owned by the module, RLS forced, nothing granted; the backend executes ping, register_file, submit only", { skip }, () => {
  const tables = sql(`select c.relname || ':' || pg_get_userbyid(c.relowner) || ':' || c.relrowsecurity || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '')
                        from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'contributions' and c.relkind = 'r' order by 1;`).out.split("\n");
  assert.deepEqual(tables.map((t) => t.split(":").slice(0, 3).join(":")), [
    "files:mv_contributions_owner:truetrue",
    "settings:mv_contributions_owner:truetrue",
    "submissions:mv_contributions_owner:truetrue",
    "usage:mv_contributions_owner:truetrue",
  ]);
  // privileges: the owner's own entry only, nobody else's
  for (const t of tables) {
    const acl = t.split(":").slice(3).join(":").replace(/^\{|\}$/g, "");
    for (const entry of acl.split(",").filter(Boolean)) assert.match(entry, /^mv_contributions_owner=/, t);
  }
  const exec = sql(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'contributions' and has_function_privilege('mv_contributions_backend', p.oid, 'execute');`).out;
  assert.equal(exec, "ping,register_file,submit");
  for (const role of ["anon", "authenticated", "service_role", "mv_participation_backend"]) {
    assert.equal(sql(`select has_schema_privilege('${role}', 'contributions', 'usage');`).out, "f", role);
  }
  const definers = sql(`select string_agg(p.proname || ':' || coalesce(array_to_string(p.proconfig, ','), ''), ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'contributions' and p.prosecdef;`).out;
  assert.equal(definers, 'classify_synthetic:search_path="" register_file:search_path="" submit:search_path=""');
});

test("K2. the login first: postgres, SET ROLE and other logins never reach the data", { skip }, async () => {
  const before = counts();
  const s = track(sub());
  const p = JSON.stringify(ricordo()).replace(/'/g, "''");
  assert.match(sql(`select contributions.submit('development', '${s}', '${p}'::jsonb);`).out, /wrong_identity/);
  assert.match(sql(`select contributions.register_file('development', '${s}', 'image/jpeg', 10);`).out, /wrong_identity/);
  assert.equal(sql("select contributions.ping();").out, "wrong_identity");
  // even granting itself SET on the backend role, inside a rolled-back transaction
  const r = sql(`begin; grant mv_contributions_backend to postgres with set true; set local role mv_contributions_backend;
    select current_user || '|' || session_user; select contributions.submit('development', '${s}', '${p}'::jsonb); rollback;`, { allowError: true });
  assert.ok(r.ok, r.err);
  assert.equal(r.out.split("\n")[0], "mv_contributions_backend|postgres");
  assert.match(r.out.split("\n")[1], /wrong_identity/);
  // the switch off does not change the answer: identity comes first
  marker("development", false);
  try {
    assert.match(sql(`select contributions.submit('development', '${s}', '${p}'::jsonb);`).out, /wrong_identity/);
  } finally {
    marker("development");
  }
  // another module's backend: no privilege at all
  for (const q of ["select contributions.ping();", `select contributions.submit('development', '${s}', '${p}'::jsonb);`]) {
    const x = sql(q, { user: "mv_participation_backend", password: OTHER_PASSWORD, allowError: true });
    assert.equal(x.ok, false, q);
    assert.match(x.err, /permission denied/);
  }
  assert.equal(counts(), before, "nothing written");
  assert.equal(await db().ping(), "ok");
});

test("K3. marker and switch: missing, mismatched, off -> refused before any read or write", { skip }, async () => {
  const before = counts();
  for (const [env, setup, expected] of [
    ["staging", () => marker("development"), "environment_mismatch"],
    ["production", () => marker("development"), "environment_mismatch"],
    ["development", () => marker(null), "environment_missing"],
    ["development", () => marker("development", false), "suspended"],
  ]) {
    setup();
    try {
      const s = track(sub());
      assert.equal((await db(env).submit(s, ricordo())).status, expected, `${env} ${expected}`);
      assert.equal((await db(env).file(s)).status, expected, `${env} ${expected} (file)`);
    } finally {
      marker("development");
    }
  }
  assert.equal(counts(), before);
});

test("K4. a memory and a material: created once, idempotent per page, synthetic, only the day kept", { skip }, async () => {
  const s1 = track(sub());
  const first = await db().submit(s1, ricordo());
  assert.equal(first.status, "created");
  const again = await db().submit(s1, ricordo({ text: "un altro testo" }));
  assert.equal(again.status, "duplicate");
  assert.equal(again.id, first.id);
  const row = sql(`select kind || '|' || text || '|' || synthetic || '|' || (received_on = (now() at time zone 'utc')::date) || '|' || consent_version || '|' || coalesce(reviewed_on::text, '-') from contributions.submissions where submission = '${s1}';`).out;
  assert.equal(row, "ricordo|Ricordo le insegne accese nel 1960.|true|true|bozza-2026-11-30|-");
  // a report (segnalazione): description required, no files, a link allowed
  const s2 = track(sub());
  assert.equal((await db().submit(s2, materiale({ mode: "segnalazione", text: "Album di famiglia, via Torino", link: "https://example.org/x" }))).status, "created");
  // no column for anything the form does not send: no IP, agent, time of day
  const cols = sql("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'contributions' and table_name = 'submissions';").out;
  assert.ok(!/ip|agent|time|created_at|token/.test(cols), cols);
});

test("K5. validation: what the form refuses, the database refuses too; nothing written", { skip }, async () => {
  const before = counts();
  const cases = [
    ["no consent", ricordo({ consent: { privacy: false, version: "bozza-2026-11-30" } })],
    ["no consent at all", { ...ricordo(), consent: undefined }],
    ["consent version malformed", ricordo({ consent: { privacy: true, version: "Bozza 1" } })],
    ["unknown kind", ricordo({ kind: "foto" })],
    ["memory without text", ricordo({ text: "   " })],
    ["memory with a link", ricordo({ link: "https://example.org" })],
    ["memory with rights", ricordo({ rights: "autore" })],
    ["unknown memory type", ricordo({ type: "poesia" })],
    ["material without email", materiale({ email: null, link: "https://example.org" })],
    ["material with a bad email", materiale({ email: "non-una-email", link: "https://example.org" })],
    ["material without rights", materiale({ rights: null, link: "https://example.org" })],
    ["material with unknown rights", materiale({ rights: "tutti", link: "https://example.org" })],
    ["upload with neither file nor link", materiale()],
    ["report without description", materiale({ mode: "segnalazione" })],
    ["unknown mode", materiale({ mode: "posta", link: "https://example.org" })],
    ["link not http(s)", materiale({ link: "javascript:alert(1)" })],
    ["text too long", ricordo({ text: "x".repeat(5001) })],
    ["name too long", ricordo({ name: "x".repeat(201) })],
    ["attachments not a list", materiale({ attachments: "abc" })],
    ["attachment not an id", materiale({ attachments: ["not-a-uuid"] })],
    ["attachment that does not exist", materiale({ attachments: [randomUUID()] })],
  ];
  for (const [what, p] of cases) {
    const r = await db().submit(track(sub()), p);
    assert.equal(r.status, "invalid", what);
  }
  for (const bad of ["short", "x".repeat(22) + "!", null]) {
    assert.equal((await db().submit(bad, ricordo())).status, "invalid", String(bad));
  }
  assert.equal(counts(), before, "nothing written");
  // and the places of the minute were given back (a valid one still goes)
  assert.equal((await db().submit(track(sub()), ricordo())).status, "created");
});

test("K6. files: only this page's, at most 10, not after sending, never another page's", { skip }, async () => {
  const s = track(sub());
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const r = await db().file(s, i % 2 ? "application/pdf" : "image/jpeg", 1000 + i);
    assert.equal(r.status, "registered");
    ids.push(r.id);
  }
  assert.equal((await db().file(s)).status, "too_many_files");
  for (const [type, size] of [["image/gif", 10], ["text/html", 10], ["image/jpeg", 0], ["image/jpeg", 26214401]]) {
    assert.equal((await db().file(track(sub()), type, size)).status, "invalid", `${type} ${size}`);
  }
  // another page can't use these files
  const thief = track(sub());
  assert.equal((await db().submit(thief, materiale({ attachments: [ids[0]] }))).status, "invalid");
  // files only with an upload, not with a memory or a report
  assert.equal((await db().submit(track(sub()), ricordo({ attachments: [ids[0]] }))).status, "invalid");
  // the page sends with its files
  const sent = await db().submit(s, materiale({ attachments: ids }));
  assert.equal(sent.status, "created");
  assert.equal(sql(`select count(*) from contributions.files where submission_id = '${sent.id}';`).out, "10");
  // after sending, no more files for that page
  assert.equal((await db().file(s)).status, "already_sent");
  // the same files can't be attached twice
  assert.equal((await db().submit(track(sub()), materiale({ attachments: [ids[1]] }))).status, "invalid");
});

test("K7. limits under concurrency: never more contributions per minute nor bytes per hour than allowed", { skip, timeout: 180000 }, async () => {
  settings("max_submissions_per_minute = 5, max_upload_bytes_per_hour = 30000");
  sql("set role mv_contributions_owner; delete from contributions.usage; reset role;");
  try {
    // 20 contributions, 4 at a time (the role's connection limit)
    const done = await pooled(Array.from({ length: 20 }, () => () => db().submit(track(sub()), ricordo())), 4);
    assert.ok(done.every((d) => d.status === "fulfilled"));
    const statuses = done.map((d) => d.value.status);
    assert.ok(statuses.every((x) => x === "created" || x === "rate_limited"), statuses.join(","));
    const buckets = sql("select coalesce(string_agg(n::text, ',' order by window_start), '') from contributions.usage where kind = 'submit';").out.split(",").map(Number);
    assert.ok(buckets.every((n) => n <= 5), `per-minute ${buckets}`);
    assert.equal(statuses.filter((x) => x === "created").length, buckets.reduce((a, b) => a + b, 0));
    // bytes: 20 files of 2,000 bytes against 30,000 an hour -> at most 15
    const files = await pooled(Array.from({ length: 20 }, () => () => db().file(track(sub()), "image/png", 2000)), 4);
    const registered = files.filter((d) => d.value.status === "registered").length;
    const bytes = Number(sql("select coalesce(sum(n), 0) from contributions.usage where kind = 'bytes';").out);
    assert.ok(bytes <= 30000, `bytes ${bytes}`);
    assert.equal(bytes, registered * 2000);
    assert.equal(registered, 15);
    assert.ok(files.filter((d) => d.value.status === "rate_limited").length === 5);
  } finally {
    settings("max_submissions_per_minute = 10, max_upload_bytes_per_hour = 500000000");
    sql("set role mv_contributions_owner; delete from contributions.usage; reset role;");
  }
});

test("K8. administration (owner only): reviewed, contacts cleared with the material kept, deletion, orphans", { skip }, async () => {
  const s = track(sub());
  const f = await db().file(s, "image/jpeg", 500);
  const sent = await db().submit(s, materiale({ attachments: [f.id], text: "Cartolina" }));
  const orphanPage = track(sub());
  const orphan = await db().file(orphanPage, "application/pdf", 700);
  const owner = (q) => sql(`set role mv_contributions_owner; ${q} reset role;`).out;
  assert.equal(owner(`select contributions.mark_reviewed('${sent.id}');`), "t");
  assert.equal(owner(`select contributions.clear_contacts('${sent.id}');`), "t");
  assert.equal(sql(`select coalesce(name, '-') || '|' || coalesce(email, '-') || '|' || text || '|' || (reviewed_on is not null) from contributions.submissions where id = '${sent.id}';`).out, "-|-|Cartolina|true");
  // orphans: registered but never sent (backdated a day for the test)
  owner(`update contributions.files set uploaded_on = uploaded_on - 1 where id = '${orphan.id}';`);
  assert.match(owner("select string_agg(id::text, ',') from contributions.orphan_files(1);"), new RegExp(orphan.id));
  assert.equal(owner(`select contributions.delete_files(array['${orphan.id}', '${f.id}']::uuid[]);`), "1", "an attached file is never deleted this way");
  // deleting a contribution returns its files' ids for the storage
  assert.equal(owner(`select contributions.delete_submission('${sent.id}');`), `{${f.id}}`);
  assert.equal(sql(`select count(*) from contributions.files where id = '${f.id}';`).out, "0");
  // the backend can do none of this
  for (const q of [`select contributions.mark_reviewed('${randomUUID()}');`, "select contributions.orphan_files(1);"]) {
    const r = sql(q, { user: "mv_contributions_backend", password: PASSWORD, allowError: true });
    assert.equal(r.ok, false, q);
    assert.match(r.err, /permission denied/);
  }
});

test("K9. production: a synthetic row is refused; staging and development force it", { skip }, async () => {
  marker("production");
  try {
    const r = await db("production").submit(track(sub()), ricordo());
    assert.equal(r.status, "created");
    assert.equal(sql(`select synthetic from contributions.submissions where id = '${r.id}';`).out, "f");
    const forced = sql(`set role mv_contributions_owner; update contributions.submissions set synthetic = true where id = '${r.id}'; reset role;`, { allowError: true });
    assert.equal(forced.ok, false);
    assert.match(forced.err, /synthetic data is refused in production/);
  } finally {
    marker("development");
  }
  const d = await db().submit(track(sub()), ricordo());
  assert.equal(sql(`select synthetic from contributions.submissions where id = '${d.id}';`).out, "t");
});
