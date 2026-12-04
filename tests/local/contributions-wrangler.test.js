// Contributions V1 over real HTTP: wrangler pages dev (workerd), the local
// Hyperdrive binding to the real database as mv_contributions_backend, and
// the KV namespace Wrangler simulates on disk (wrangler.toml [[kv_namespaces]]).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";
import { startWrangler, connectionEnv, cleanup } from "./wrangler-run.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const PASSWORDS = Object.fromEntries(Object.keys(MODULE_DATABASE).map((m) => [m, randomBytes(18).toString("base64url")]));
const VARS = { MV_ENV: "development", MV_FEATURES: "contributions" };
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...randomBytes(4000)]);
const WEBP = new TextEncoder().encode("RIFF\x10\0\0\0WEBPVP8 " + "x".repeat(100));
const CONSENT = { privacy: true, version: "bozza-2026-11-30" };
const sub = () => randomBytes(16).toString("base64url");
let w;

before(async () => {
  if (!status) return;
  for (const [m, { role }] of Object.entries(MODULE_DATABASE)) sql(`alter role ${role} password '${PASSWORDS[m]}';`);
  sql(`set role mv_contributions_owner;
       insert into contributions.settings (singleton, environment, operations_enabled) values (true, 'development', true)
       on conflict (singleton) do update set environment = 'development', operations_enabled = true;
       update contributions.settings set max_files_per_submission = 3, max_upload_bytes_per_hour = 104857600, max_total_bytes = 100000000, max_submissions_per_minute = 10;
       delete from contributions.usage;
       reset role;`);
  w = await startWrangler(VARS, connectionEnv(PASSWORDS));
});
after(async () => {
  if (w) await w.stop();
  if (status) sql("set role mv_contributions_owner; delete from contributions.submissions; delete from contributions.files; delete from contributions.usage; reset role;", { allowError: true });
  cleanup();
});

const upload = (bytes, submission, type = "image/jpeg") =>
  fetch(`${w.base}/api/contributions/files?submission=${submission}`, { method: "POST", headers: { "Content-Type": type }, body: bytes }).then(async (r) => ({ status: r.status, json: await r.json() }));
const send = (body) =>
  fetch(`${w.base}/api/contributions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));

test("WC1. upload to KV, confirmed, then sent: the database attaches confirmed files only; a retry is the same contribution", { skip, timeout: 120000 }, async () => {
  const s = sub();
  const up = await upload(JPEG, s);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  const id = up.json.data.id;
  assert.equal(sql(`select content_type || '|' || byte_size || '|' || (submission_id is null) || '|' || synthetic || '|' || stored from contributions.files where id = '${id}';`).out, `image/jpeg|${JPEG.byteLength}|true|true|true`);
  const body = { submission: s, kind: "materiale", mode: "caricamento", rights: "autore", name: null, email: "prova@example.org", period: "1965", author: null, text: "Insegna Campari", link: null, attachments: [id], consent: CONSENT };
  const first = await send(body);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.data.outcome, "created");
  const again = await send(body);
  assert.equal(again.json.data.outcome, "duplicate");
  assert.equal(again.json.data.id, first.json.data.id);
  assert.equal(sql(`select count(*) from contributions.files where submission_id = '${first.json.data.id}';`).out, "1");
  // after sending, no more files for that page
  assert.equal((await upload(JPEG, s)).status, 400);
});

test("WC2. refusals: unsupported format, an attachment never stored, a memory with files", { skip, timeout: 120000 }, async () => {
  const s = sub();
  const webp = await upload(WEBP, s, "image/jpeg");
  assert.equal(webp.status, 415);
  assert.equal(webp.json.error.code, "unsupported_file");
  const missing = await send({ submission: sub(), kind: "materiale", mode: "caricamento", rights: "autore", email: "a@b.it", attachments: [randomUUID()], consent: CONSENT });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.field, "attachments");
  const up = await upload(JPEG, s);
  const memory = await send({ submission: s, kind: "ricordo", text: "Ricordo", attachments: [up.json.data.id], consent: CONSENT });
  assert.equal(memory.status, 400);
  assert.equal(sql(`select count(*) from contributions.submissions where submission = '${s}';`).out, "0");
});

test("WC3. at most 3 files per contribution; too large refused before anything is read into the database", { skip, timeout: 120000 }, async () => {
  const s = sub();
  for (let i = 0; i < 3; i++) assert.equal((await upload(JPEG, s)).status, 200);
  const fourth = await upload(JPEG, s);
  assert.equal(fourth.status, 400);
  assert.equal(fourth.json.error.field, "files");
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  big.set([0xff, 0xd8, 0xff]);
  const tooBig = await upload(big, sub());
  assert.equal(tooBig.status, 413);
  assert.equal(sql(`select count(*) from contributions.files where byte_size > 10485760;`).out, "0");
});

test("WC4. switched off: every route refused, nothing written; the log has codes, never values", { skip, timeout: 120000 }, async () => {
  const before = sql("select (select count(*) from contributions.submissions) || ',' || (select count(*) from contributions.files);").out;
  sql("set role mv_contributions_owner; update contributions.settings set operations_enabled = false; reset role;");
  try {
    const s = sub();
    assert.equal((await upload(JPEG, s)).status, 503);
    assert.equal((await send({ submission: s, kind: "ricordo", text: "Ricordo", consent: CONSENT })).status, 503);
  } finally {
    sql("set role mv_contributions_owner; update contributions.settings set operations_enabled = true; reset role;");
  }
  assert.equal(sql("select (select count(*) from contributions.submissions) || ',' || (select count(*) from contributions.files);").out, before);
  // workerd writes its log asynchronously: wait for the line
  for (let i = 0; i < 40 && !/"event":"contributions_blocked"/.test(w.output()); i++) await new Promise((r) => setTimeout(r, 100));
  const log = w.output();
  assert.match(log, /"event":"contributions_blocked"[^\n]*"code":"suspended"/);
  assert.ok(!/prova@example\.org|Insegna Campari|mv_contributions_backend:/.test(log), "no value in the log");
});

test("WC5. a deleted contribution: its text is gone, its file discarded and tracked; no route can fetch the file back", { skip, timeout: 120000 }, async () => {
  const s = sub();
  const up = await upload(JPEG, s);
  const sent = await send({ submission: s, kind: "materiale", mode: "caricamento", rights: "autore", email: "a@b.it", attachments: [up.json.data.id], consent: CONSENT });
  assert.equal(sent.json.data.outcome, "created");
  const ids = sql(`set role mv_contributions_owner; select contributions.delete_submission('${sent.json.data.id}'); reset role;`).out;
  assert.equal(ids, `{${up.json.data.id}}`, "the ids to delete from KV");
  assert.equal(sql(`select count(*) from contributions.submissions where id = '${sent.json.data.id}';`).out, "0", "text and contacts gone at once");
  assert.equal(sql(`select discarded || '|' || (submission_id is null) from contributions.files where id = '${up.json.data.id}';`).out, "true|true", "the file still tracked, waiting for KV");
  // whatever KV still holds (or caches), the application has no way to serve it
  for (const [path, method] of [[`/api/contributions/files/${up.json.data.id}`, "GET"], [`/api/contributions/files?submission=${s}`, "GET"], ["/api/contributions", "GET"]]) {
    const r = await fetch(w.base + path, { method });
    assert.ok([404, 405].includes(r.status), `${method} ${path}: ${r.status}`);
    const body = await r.text();
    assert.ok(!body.includes("JFIF") && body.length < 500, "no file content");
  }
});
