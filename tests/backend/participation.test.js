// The poll's API through the real middleware, with a stand-in for the
// database: validation, cookies, idempotency, errors, settings. The same
// routes against the real database: tests/local/participation-*.test.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequest as middleware } from "../../functions/api/_middleware.js";
import { handleParticipation } from "../../backend/modules/participation/routes.js";
import { readSettings } from "../../backend/modules/participation/settings.js";
import { verifyHuman } from "../../backend/modules/participation/botcheck.js";
import { tokenForSubmission, dedupeKey, cookieSeconds, readToken, MAX_COOKIE_SECONDS } from "../../backend/modules/participation/dedupe.js";
import { CHOICES, manifest } from "../../backend/modules/participation/manifest.js";
import { loadConfig, CONFIG_CODES } from "../../backend/shared/config.js";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { readFileSync } from "node:fs";
import { hyperdriveBinding } from "./helpers.js";

const PEPPER = "ab".repeat(32);
const HOST = "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local";
const BINDING = hyperdriveBinding({ connectionString: `postgresql://mv_participation_backend:dev-pw@${HOST}:5432/postgres`, host: HOST, user: "mv_participation_backend", database: "postgres" });
const ENV = { MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: BINDING, PARTICIPATION_PEPPER: PEPPER };
const SUB = "AAAAAAAAAAAAAAAAAAAAAA";
const SUB2 = "BBBBBBBBBBBBBBBBBBBBBB";
const BELOW = { available: false, threshold: 20 };

// a database that answers like participation.poll_state / cast_vote
function fakeDb({ state = "open", vote = null, castStatus = "accepted", results = BELOW, closesAt = null, found = true, marker = "development", enabled = true, identity = true } = {}) {
  const calls = [];
  const envs = [];
  return {
    calls,
    envs,
    open: () => ({
      async call(fn, all) {
        // like the SQL functions: the environment comes first and is checked
        // before anything else
        const [env, ...params] = all;
        envs.push(env);
        calls.push({ fn, params });
        // the login first (session_user), then the marker, then the switch
        if (!identity) return { status: "wrong_identity" };
        if (!marker) return { status: "environment_missing" };
        if (env !== marker) return { status: "environment_mismatch" };
        if (!enabled) return { status: "suspended" };
        if (fn === "poll_state") {
          if (!found) return { status: "ok", found: false };
          return { status: "ok", found: true, state, choices: [...CHOICES], closes_at: closesAt, vote, results: vote || params[2] || state === "closed" ? results : null };
        }
        if (fn === "cast_vote") return { status: castStatus, vote: castStatus === "duplicate" ? vote || params[1] : params[1], closes_at: closesAt, results };
        throw new Error("unexpected function");
      },
    }),
  };
}

async function api(path, { method = "GET", body, headers = {}, env = ENV, db = fakeDb(), url = "http://127.0.0.1:8788", fetchImpl } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers["Content-Type"] ??= "application/json";
  }
  const request = new Request(url + path, init);
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = () => handleParticipation(context, { openDatabase: db.open, fetchImpl });
  const response = await middleware(context);
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text ? JSON.parse(text) : null, text, db };
}
const vote = (body, opts = {}) => api("/api/participation/vote", { method: "POST", body, ...opts });

test("GET poll: state and choices; no cookie set; no key without a cookie", async () => {
  const r = await api("/api/participation/poll");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data, { poll: { state: "open", choices: CHOICES }, participation: { voted: false, vote: null }, results: null });
  assert.equal(r.headers.get("set-cookie"), null);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(r.db.calls, [{ fn: "poll_state", params: ["riaccendere-2026", null, false] }]);
});

test("GET poll with the cookie: the key is the HMAC of the token, never the token", async () => {
  const token = "Zm9vYmFyYmF6cXV4cXV1eA";
  const db = fakeDb({ vote: "no" });
  const r = await api("/api/participation/poll", { headers: { Cookie: `other=1; mv_poll=${token}` }, db });
  assert.equal(r.json.data.participation.vote, "no");
  const key = db.calls[0].params[1];
  assert.match(key, /^\\x[0-9a-f]{64}$/);
  assert.ok(!key.includes(Buffer.from(token).toString("hex")));
  const expected = Buffer.from(await dedupeKey(Buffer.from(PEPPER, "hex"), "riaccendere-2026", token)).toString("hex");
  assert.equal(key, "\\x" + expected);
  assert.equal(r.headers.get("set-cookie"), null);
});

test("malformed or tampered cookies count as no cookie", async () => {
  for (const cookie of ["mv_poll=short", "mv_poll=" + "A".repeat(23), "mv_poll=AAAAAAAAAAAAAAAAAAAA%3D%3D", "mv_poll=AAAAAAAAAAAAAAAAAAAAA!", "MV_POLL=AAAAAAAAAAAAAAAAAAAAAA"]) {
    const db = fakeDb();
    await api("/api/participation/poll", { headers: { Cookie: cookie }, db });
    assert.equal(db.calls[0].params[1], null, cookie);
  }
});

test("vote: every choice accepted, cookie set with the required attributes", async () => {
  for (const choice of CHOICES) {
    const r = await vote({ choice, submission: SUB });
    assert.equal(r.status, 200, choice);
    assert.equal(r.json.data.outcome, "accepted");
    assert.equal(r.json.data.participation.vote, choice);
    const cookie = r.headers.get("set-cookie");
    assert.match(cookie, /^mv_poll=[A-Za-z0-9_-]{22}; Path=\/api\/participation; Max-Age=7776000; HttpOnly; SameSite=Strict$/);
    assert.ok(!/domain=/i.test(cookie), "host-only");
  }
});

test("vote over HTTPS, or in production: Secure", async () => {
  const https = await vote({ choice: "no", submission: SUB }, { url: "https://anteprima.example" });
  assert.match(https.headers.get("set-cookie"), /; Secure$/);
  const prod = await vote({ choice: "no", submission: SUB }, { env: { ...ENV, MV_ENV: "production" }, db: fakeDb({ marker: "production" }) });
  assert.match(prod.headers.get("set-cookie"), /; Secure$/);
});

test("cookie lifetime: until the poll closes, at most 90 days", async () => {
  const now = Date.now();
  assert.equal(cookieSeconds(null, now), MAX_COOKIE_SECONDS);
  assert.equal(cookieSeconds(now / 1000 + 3600, now), 3600);
  assert.equal(cookieSeconds(now / 1000 + 400 * 86400, now), MAX_COOKIE_SECONDS);
  const r = await vote({ choice: "no", submission: SUB }, { db: fakeDb({ closesAt: Math.floor(now / 1000) + 7200 }) });
  const age = Number(/Max-Age=(\d+)/.exec(r.headers.get("set-cookie"))[1]);
  assert.ok(age <= 7200 && age > 7100, String(age));
});

test("first vote: same submission -> same token and key (double click, retry)", async () => {
  const a = await vote({ choice: "no", submission: SUB });
  const b = await vote({ choice: "permanente", submission: SUB }, { db: fakeDb({ castStatus: "duplicate", vote: "no" }) });
  assert.equal(a.db.calls[0].params[2], b.db.calls[0].params[2]);
  assert.equal(a.headers.get("set-cookie").split(";")[0], b.headers.get("set-cookie").split(";")[0]);
  // the replay is the same vote: "accepted", with the original choice
  assert.equal(b.json.data.outcome, "accepted");
  assert.equal(b.json.data.participation.vote, "no");
  const c = await vote({ choice: "no", submission: SUB2 });
  assert.notEqual(c.db.calls[0].params[2], a.db.calls[0].params[2]);
});

test("with a cookie: the cookie decides the key, no new cookie, already_voted on a duplicate", async () => {
  const token = await tokenForSubmission(Buffer.from(PEPPER, "hex"), "riaccendere-2026", SUB);
  const r = await vote({ choice: "permanente", submission: SUB2 }, { headers: { Cookie: `mv_poll=${token}` }, db: fakeDb({ castStatus: "duplicate", vote: "no" }) });
  assert.equal(r.json.data.outcome, "already_voted");
  assert.equal(r.json.data.participation.vote, "no");
  assert.equal(r.headers.get("set-cookie"), null);
  const first = await vote({ choice: "no", submission: SUB });
  assert.equal(r.db.calls[0].params[2], first.db.calls[0].params[2], "same token, same key, whatever the submission");
});

test("database outcomes -> fixed API errors", async () => {
  const cases = [
    ["not_found", 404, "not_found"],
    ["closed", 409, "poll_closed"],
    ["not_open", 409, "poll_not_open"],
    ["invalid_choice", 400, "bad_request"],
    ["rate_limited", 429, "rate_limited"],
    ["something_else", 502, "upstream_unavailable"],
  ];
  for (const [castStatus, status, code] of cases) {
    const r = await vote({ choice: "no", submission: SUB }, { db: fakeDb({ castStatus }) });
    assert.equal(r.status, status, castStatus);
    assert.equal(r.json.error.code, code);
    assert.equal(r.headers.get("set-cookie"), null, "no cookie without an accepted vote");
  }
  const limited = await vote({ choice: "no", submission: SUB }, { db: fakeDb({ castStatus: "rate_limited" }) });
  assert.equal(limited.headers.get("retry-after"), "60");
  const missing = await api("/api/participation/poll", { db: fakeDb({ found: false }) });
  assert.equal(missing.status, 404);
});

test("malformed, oversized and unexpected requests are refused before the database", async () => {
  const bad = [
    [{ choice: "maybe", submission: SUB }, 400],
    [{ choice: "no" }, 400],
    [{ choice: "no", submission: "short" }, 400],
    [{ choice: "no", submission: SUB, extra: 1 }, 400],
    [{ choice: ["no"], submission: SUB }, 400],
    [{ choice: "no'; drop table participation.votes; --", submission: SUB }, 400],
    [{ choice: "no", submission: SUB, verification: "x".repeat(3000) }, 400],
    ["{not json", 400],
    ["[]", 400],
    [JSON.stringify({ choice: "no", submission: SUB, pad: "x".repeat(5000) }), 413],
  ];
  for (const [body, status] of bad) {
    const r = await vote(body);
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 60));
    assert.equal(r.db.calls.length, 0);
  }
  const type = await vote(JSON.stringify({ choice: "no", submission: SUB }), { headers: { "Content-Type": "text/plain" } });
  assert.equal(type.status, 415);
  for (const [path, method] of [["/api/participation/vote", "GET"], ["/api/participation/poll", "POST"], ["/api/participation/results", "DELETE"]]) {
    const r = await api(path, { method, body: method === "GET" ? undefined : {} });
    assert.equal(r.status, 405, `${method} ${path}`);
  }
  for (const path of ["/api/participation", "/api/participation/", "/api/participation/votes", "/api/participation/poll/1"]) {
    assert.equal((await api(path)).status, 404, path);
  }
  const cross = await vote({ choice: "no", submission: SUB }, { headers: { Origin: "https://evil.example" } });
  assert.equal(cross.status, 403);
});

test("results: public aggregates, the same with or without a cookie", async () => {
  const results = { available: true, threshold: 20, total: 25, counts: { permanente: 5, occasioni: 10, no: 6, indeciso: 4 } };
  const db = fakeDb({ results });
  const r = await api("/api/participation/results", { db });
  assert.deepEqual(r.json.data, { poll: { state: "open" }, results });
  assert.deepEqual(db.calls[0].params, ["riaccendere-2026", null, true]);
  const withCookie = await api("/api/participation/results", { headers: { Cookie: "mv_poll=AAAAAAAAAAAAAAAAAAAAAA" }, db: fakeDb({ results }) });
  assert.equal(withCookie.text, r.text);
});

test("responses never carry keys, tokens or database details", async () => {
  const r = await vote({ choice: "no", submission: SUB });
  const token = /mv_poll=([^;]+)/.exec(r.headers.get("set-cookie"))[1];
  for (const leak of [token, "dedupe", "key", "\\x", "synthetic", "poll_id", PEPPER]) assert.ok(!r.text.includes(leak), leak);
});

test("feature off, or bad settings: 'disabled', and the database is never called", async () => {
  const cases = {
    "feature off": { ...ENV, MV_FEATURES: "" },
    "no binding": { ...ENV, HYPERDRIVE_PARTICIPATION: undefined },
    "binding of another module": { ...ENV, HYPERDRIVE_PARTICIPATION: { ...BINDING, user: "mv_contributions_backend" } },
    "no pepper": { ...ENV, PARTICIPATION_PEPPER: undefined },
    "short pepper": { ...ENV, PARTICIPATION_PEPPER: "ab".repeat(16) },
    "pepper not hex": { ...ENV, PARTICIPATION_PEPPER: "zz".repeat(32) },
    "bad poll id": { ...ENV, PARTICIPATION_POLL_ID: "Riaccendere 2026" },
    "unknown bot check": { ...ENV, PARTICIPATION_BOT_CHECK: "captcha" },
    "dev bot check in preview": { ...ENV, MV_ENV: "preview", HYPERDRIVE_PARTICIPATION: undefined, PARTICIPATION_BOT_CHECK: "dev" },
    "dev bot check in production": { ...ENV, MV_ENV: "production", PARTICIPATION_BOT_CHECK: "dev" },
    "turnstile without secret": { ...ENV, PARTICIPATION_BOT_CHECK: "turnstile" },
  };
  for (const [name, env] of Object.entries(cases)) {
    for (const [path, method, body] of [["/api/participation/poll", "GET"], ["/api/participation/vote", "POST", { choice: "no", submission: SUB }]]) {
      const r = await api(path, { method, body, env });
      assert.equal(r.status, 503, `${name} ${path}`);
      assert.equal(r.json.error.code, "disabled");
      assert.equal(r.db.calls.length, 0);
      assert.equal(r.headers.get("set-cookie"), null);
    }
  }
  // the settings never show the secrets
  const s = readSettings({ ...ENV, PARTICIPATION_BOT_CHECK: "turnstile", TURNSTILE_SECRET_KEY: "0x-secret-value" }, "production");
  assert.ok(!JSON.stringify(s).includes("0x-secret-value") && !JSON.stringify(s).includes(PEPPER));
});

test("bot check: dev stand-in (development only) and Turnstile (with a stand-in for fetch)", async () => {
  const dev = { ...ENV, PARTICIPATION_BOT_CHECK: "dev" };
  assert.equal((await vote({ choice: "no", submission: SUB, verification: "dev-pass" }, { env: dev })).status, 200);
  for (const verification of [undefined, "dev-fail", "anything"]) {
    const r = await vote({ choice: "no", submission: SUB, verification }, { env: dev });
    assert.equal(r.status, 403, String(verification));
    assert.equal(r.json.error.code, "verification_failed");
    assert.equal(r.db.calls.length, 0);
  }
  const sent = [];
  const stub = (answer, { fail = false } = {}) => async (url, init) => {
    sent.push({ url, form: Object.fromEntries(init.body.entries()) });
    if (fail) throw new Error("offline");
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  const ts = { ...ENV, PARTICIPATION_BOT_CHECK: "turnstile", TURNSTILE_SECRET_KEY: "test-secret" };
  assert.equal((await vote({ choice: "no", submission: SUB, verification: "tok" }, { env: ts, fetchImpl: stub({ success: true }) })).status, 200);
  assert.equal((await vote({ choice: "no", submission: SUB, verification: "tok" }, { env: ts, fetchImpl: stub({ success: false }) })).status, 403);
  assert.equal((await vote({ choice: "no", submission: SUB, verification: "tok" }, { env: ts, fetchImpl: stub(null, { fail: true }) })).status, 503);
  assert.equal(sent[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.deepEqual(Object.keys(sent[0].form).sort(), ["response", "secret"], "no remoteip: the IP is not sent");
  await assert.rejects(verifyHuman({ mode: "turnstile", secret: "s" }, "", {}), /verification_failed/);
});

test("logs: route and status only, never the choice, the cookie or the submission", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  t.mock.method(console, "error", (l) => lines.push(l));
  await vote({ choice: "indeciso", submission: SUB }, { headers: { Cookie: "mv_poll=ZZZZZZZZZZZZZZZZZZZZZZ" } });
  await api("/api/participation/poll", { env: { ...ENV, PARTICIPATION_PEPPER: "not-a-pepper" } });
  const all = lines.join("\n");
  for (const leak of ["indeciso", SUB, "ZZZZZZZZZZZZZZZZZZZZZZ", "not-a-pepper", PEPPER]) assert.ok(!all.includes(leak), leak);
  assert.match(all, /participation_misconfigured/);
  assert.match(all, /"code":"pepper_invalid"/);
});

test("the answers are the same in the frontend, the backend and the migration", () => {
  const front = readFileSync(new URL("../../js/participation-service.js", import.meta.url), "utf8");
  assert.match(front, /const CHOICES = \["permanente", "occasioni", "no", "indeciso"\];/);
  const sql = readFileSync(new URL("../../supabase/migrations/20261202160000_participation_poll.sql", import.meta.url), "utf8");
  assert.match(sql, /array\['permanente', 'occasioni', 'no', 'indeciso'\]/);
  assert.deepEqual([...CHOICES], ["permanente", "occasioni", "no", "indeciso"]);
  for (const choice of CHOICES) assert.match(readFileSync(new URL("../../articolo.html", import.meta.url), "utf8"), new RegExp(`value="${choice}"`));
});

test("readToken picks the first well-formed mv_poll", () => {
  const req = (c) => new Request("http://x/", { headers: { Cookie: c } });
  assert.equal(readToken(req("mv_poll=bad; mv_poll=AAAAAAAAAAAAAAAAAAAAAA")), "AAAAAAAAAAAAAAAAAAAAAA");
  assert.equal(readToken(req("")), null);
});

test("every database call carries the deployment's environment", async () => {
  const db = fakeDb();
  await api("/api/participation/poll", { db });
  await vote({ choice: "no", submission: SUB }, { db });
  await api("/api/participation/results", { db });
  assert.deepEqual(db.envs, ["development", "development", "development"]);
  const prod = fakeDb({ marker: "production" });
  await api("/api/participation/poll", { db: prod, env: { ...ENV, MV_ENV: "production" } });
  assert.deepEqual(prod.envs, ["production"]);
});

test("wrong, missing marker or switch off: 'disabled', no cookie, no results, logged as a code", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  for (const [opts, code] of [[{ marker: "staging" }, "environment_mismatch"], [{ marker: "production" }, "environment_mismatch"], [{ marker: null }, "environment_missing"], [{ enabled: false }, "suspended"]]) {
    for (const [path, method, body] of [["/api/participation/poll", "GET"], ["/api/participation/vote", "POST", { choice: "no", submission: SUB }], ["/api/participation/results", "GET"]]) {
      const r = await api(path, { method, body, db: fakeDb(opts) });
      assert.equal(r.status, 503, `${code} ${path}`);
      assert.equal(r.json.error.code, "disabled");
      assert.equal(r.headers.get("set-cookie"), null);
      assert.ok(!/results|counts|vote/.test(r.text.replace(/"code":"disabled"/, "")), r.text);
    }
    assert.ok(lines.some((l) => l.includes(`"code":"${code}"`)), code);
  }
});

const STAGING_HOST = "duomo-2026.mv-duomo.pages.dev";
const STAGING = { ...ENV, MV_ENV: "staging", MV_STAGING_HOST: STAGING_HOST };
const ALIAS = `https://${STAGING_HOST}`;

test("staging: a valid environment with its own bindings; preview still refuses any", async () => {
  const staging = await api("/api/participation/poll", { env: STAGING, url: ALIAS, db: fakeDb({ marker: "staging" }) });
  assert.equal(staging.status, 200);
  const preview = await api("/api/participation/poll", { env: { ...ENV, MV_ENV: "preview" }, db: fakeDb({ marker: "staging" }) });
  assert.equal(preview.status, 503);
  // a staging deployment against a production database: blocked by the marker
  const crossed = await api("/api/participation/poll", { env: STAGING, url: ALIAS, db: fakeDb({ marker: "production" }) });
  assert.equal(crossed.status, 503);
  // and the other way round
  const back = await api("/api/participation/poll", { env: { ...ENV, MV_ENV: "production" }, db: fakeDb({ marker: "staging" }) });
  assert.equal(back.status, 503);
});


// ------------------------------------------- staging: only on its own alias
// Every host a request for the staging configuration could arrive on. Only
// the exact alias reaches the database; the others stop at the
// configuration (no database opened, every module off) and log the code.
const HOSTS = [
  ["https://duomo-2026.mv-duomo.pages.dev", true, "the duomo-2026 alias"],
  ["https://3f9c2a1b.mv-duomo.pages.dev", false, "a deployment's hash URL"],
  ["https://lab-facciata.mv-duomo.pages.dev", false, "the lab-facciata alias"],
  ["https://duomo-2026-test.mv-duomo.pages.dev", false, "a branch made from duomo-2026"],
  ["https://feature-x.mv-duomo.pages.dev", false, "another branch with the same wrangler.toml"],
  ["https://mv-duomo.pages.dev", false, "the production pages.dev host"],
  ["https://milanovisibile.com", false, "the production domain"],
  ["https://duomo-2026.mv-duomo.pages.dev.example.org", false, "the alias as a prefix"],
  ["https://evil-duomo-2026.mv-duomo.pages.dev", false, "the alias as a suffix"],
  ["https://duomo-2026.mv-duomo.pages.dev.", false, "the alias with a trailing dot"],
  ["https://DUOMO-2026.MV-DUOMO.PAGES.DEV", true, "the alias in capitals (URL lowercases it: the same host)"],
  ["http://127.0.0.1:8788", false, "local wrangler pages dev"],
];

test("staging: only the exact alias reaches the database, on every route", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  for (const [url, allowed, what] of HOSTS) {
    for (const [path, method, body] of [["/api/participation/poll", "GET"], ["/api/participation/vote", "POST", { choice: "no", submission: SUB }], ["/api/participation/results", "GET"]]) {
      const db = fakeDb({ marker: "staging" });
      lines.length = 0;
      // a same-site Origin, as the page itself would send it
      const headers = method === "POST" ? { Origin: new URL(url).origin } : {};
      const r = await api(path, { method, body, headers, env: STAGING, url, db });
      if (allowed) {
        assert.notEqual(r.status, 503, `${what} ${path}: ${r.text}`);
        assert.ok(db.calls.length > 0, `${what}: the database is used`);
      } else {
        assert.equal(r.status, 503, `${what} ${path}`);
        assert.equal(r.json.error.code, "disabled");
        assert.equal(db.calls.length, 0, `${what} ${path}: no database call`);
        assert.ok(lines.some((l) => l.includes('"event":"config_invalid"') && l.includes('"code":"staging_host_mismatch"')), `${what}: logged`);
      }
    }
  }
});

test("staging: X-Forwarded-Host, Forwarded, Origin and Referer don't move the check", async () => {
  for (const headers of [
    { "X-Forwarded-Host": STAGING_HOST },
    { "X-Original-Host": STAGING_HOST, Forwarded: `host=${STAGING_HOST}` },
    { "X-Forwarded-Host": STAGING_HOST, Referer: `${ALIAS}/le-luci-in-duomo/` },
  ]) {
    const db = fakeDb({ marker: "staging" });
    const r = await api("/api/participation/poll", { env: STAGING, url: "https://lab-facciata.mv-duomo.pages.dev", headers, db });
    assert.equal(r.status, 503, JSON.stringify(headers));
    assert.equal(db.calls.length, 0);
  }
  // the right host with a misleading header still works
  const db = fakeDb({ marker: "staging" });
  const ok = await api("/api/participation/poll", { env: STAGING, url: ALIAS, headers: { "X-Forwarded-Host": "evil.example" }, db });
  assert.equal(ok.status, 200);
});

test("staging: incomplete or inconsistent settings fail closed", async () => {
  for (const [env, code] of [
    [{ ...STAGING, MV_STAGING_HOST: undefined }, "staging_host_missing"],
    [{ ...STAGING, MV_STAGING_HOST: "" }, "staging_host_missing"],
    [{ ...STAGING, MV_STAGING_HOST: "https://duomo-2026.mv-duomo.pages.dev" }, "staging_host_invalid"],
    [{ ...STAGING, MV_STAGING_HOST: "DUOMO-2026.mv-duomo.pages.dev" }, "staging_host_invalid"],
    [{ ...STAGING, MV_STAGING_HOST: "duomo-2026.mv-duomo.pages.dev:443" }, "staging_host_invalid"],
    [{ ...STAGING, MV_STAGING_HOST: "duomo-2026.mv-duomo.pages.dev." }, "staging_host_invalid"],
    [{ ...ENV, MV_ENV: "production", MV_STAGING_HOST: STAGING_HOST }, "staging_host_unexpected"],
    [{ ...ENV, MV_ENV: "preview", HYPERDRIVE_PARTICIPATION: undefined, MV_STAGING_HOST: STAGING_HOST }, "staging_host_unexpected"],
    [{ ...STAGING, HYPERDRIVE_PARTICIPATION: undefined }, "participation_binding_missing"],
    [{ ...STAGING, PARTICIPATION_PEPPER: undefined }, null],
  ]) {
    const db = fakeDb({ marker: "staging" });
    const r = await api("/api/participation/poll", { env, url: ALIAS, db });
    assert.equal(r.status, 503, JSON.stringify(env));
    assert.equal(db.calls.length, 0);
    if (code) {
      const c = loadConfig(env, { host: STAGING_HOST });
      assert.ok(c.problems.includes(code), `${code}: ${c.problems}`);
    }
  }
});

test("development (local): no host check, any local address works", async () => {
  for (const url of ["http://127.0.0.1:8788", "http://localhost:8788", "http://[::1]:8788"]) {
    const r = await api("/api/participation/poll", { url });
    assert.equal(r.status, 200, url);
  }
});

test("diagnostics: config_invalid carries only codes from the closed list, never a value", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  t.mock.method(console, "log", (l) => lines.push(l));
  const leaky = {
    ...STAGING,
    MV_FEATURES: "participation,unknown-feature-XYZ",
    MV_STAGING_HOST: "secret-host-VALUE.example",
    SUPABASE_URL: "https://legacy-VALUE.supabase.co",
    HYPERDRIVE_PARTICIPATION: { ...BINDING, user: "postgres", connectionString: "postgresql://postgres:PASSWORD-VALUE@db.example:5432/x" },
  };
  await api("/api/participation/poll?token=QUERY-VALUE", {
    env: leaky,
    url: "https://lab-facciata.mv-duomo.pages.dev",
    headers: { Cookie: "mv_poll=COOKIE-VALUE", "X-Forwarded-For": "203.0.113.9" },
  });
  const logged = lines.join("\n");
  const entry = JSON.parse(lines.find((l) => l.includes('"event":"config_invalid"')));
  assert.deepEqual(Object.keys(entry).sort(), ["code", "event", "level", "requestId", "route"]);
  for (const code of entry.code.split(",")) assert.ok(CONFIG_CODES.includes(code), code);
  assert.match(entry.code, /mv_features_unknown/);
  assert.match(entry.code, /legacy_supabase_settings/);
  assert.match(entry.code, /staging_host_invalid/);
  assert.match(entry.code, /participation_binding_wrong_role/);
  for (const value of ["VALUE", "PASSWORD", "203.0.113.9", "lab-facciata", "postgres:", "db.example", "QUERY", "COOKIE", "XYZ"]) assert.ok(!logged.includes(value), value);
});

test("diagnostics: a valid configuration logs no config_invalid", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  await api("/api/participation/poll", { env: STAGING, url: ALIAS, db: fakeDb({ marker: "staging" }) });
  await api("/api/participation/poll", { env: { MV_ENV: "preview" }, url: "https://lab-facciata.mv-duomo.pages.dev" });
  assert.ok(!lines.some((l) => l.includes("config_invalid")));
});

test("diagnostics: 'suspended' only from an answer of the database, never from a failure", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  // the real adapter with a stand-in pg Client: the status comes from the
  // query's result row, so a failed connection or query can't produce it
  const client = (behaviour) =>
    class {
      on() {}
      async connect() {
        if (behaviour === "connect") throw Object.assign(new Error("refused"), { code: "08006" });
      }
      async query() {
        if (behaviour === "query") throw Object.assign(new Error("timeout"), { code: "57014" });
        return { rows: [{ result: { status: "suspended" } }] };
      }
      async end() {}
    };
  const run = async (behaviour) => {
    lines.length = 0;
    const r = await api("/api/participation/poll", {
      env: STAGING,
      url: ALIAS,
      db: { open: () => createModuleDatabase(BINDING, { module: "participation", allow: manifest.functions, Client: client(behaviour) }), calls: [] },
    });
    return { r, blocked: lines.filter((l) => l.includes('"event":"participation_blocked"')) };
  };
  const answered = await run("answer");
  assert.equal(answered.r.json.error.code, "disabled");
  assert.equal(answered.blocked.length, 1);
  assert.match(answered.blocked[0], /"code":"suspended"/);
  for (const failure of ["connect", "query"]) {
    const failed = await run(failure);
    assert.equal(failed.r.status, 503);
    assert.equal(failed.r.json.error.code, "upstream_unavailable", failure);
    assert.equal(failed.blocked.length, 0, `${failure}: no participation_blocked`);
  }
});

// ------------------------------------------ the login, checked by PostgreSQL
test("wrong_identity from the database: 'disabled', nothing else, logged as a code; before 'suspended'", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  for (const [path, method, body] of [["/api/participation/poll", "GET"], ["/api/participation/vote", "POST", { choice: "no", submission: SUB }], ["/api/participation/results", "GET"]]) {
    lines.length = 0;
    // switch off too: the identity is what the database reports first
    const r = await api(path, { method, body, env: STAGING, url: ALIAS, db: fakeDb({ marker: "staging", enabled: false, identity: false }) });
    assert.equal(r.status, 503, path);
    assert.equal(r.json.error.code, "disabled");
    assert.equal(r.headers.get("set-cookie"), null);
    const blocked = lines.filter((l) => l.includes('"event":"participation_blocked"'));
    assert.equal(blocked.length, 1);
    assert.match(blocked[0], /"code":"wrong_identity"/);
  }
});

test("staging with Hyperdrive's opaque proxy credentials: valid, the database decides", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  t.mock.method(console, "error", (l) => lines.push(l));
  const proxy = hyperdriveBinding({ connectionString: "postgresql://a1b2c3d4e5f6:dev-proxy-PROXYVALUE@0123456789abcdef.hyperdrive.local:5432/postgres", host: "0123456789abcdef.hyperdrive.local", user: "a1b2c3d4e5f6", password: "dev-proxy-PROXYVALUE", database: "postgres" });
  const db = fakeDb({ marker: "staging", enabled: false });
  const r = await api("/api/participation/poll", { env: { ...STAGING, HYPERDRIVE_PARTICIPATION: proxy }, url: ALIAS, db });
  assert.equal(r.status, 503);
  assert.equal(db.calls.length, 1, "the database was asked");
  assert.ok(lines.some((l) => /"event":"participation_blocked".*"code":"suspended"/.test(l)));
  assert.ok(!lines.some((l) => l.includes("config_invalid")));
  // the shape of the binding, in categories only
  const shape = JSON.parse(lines.find((l) => l.includes('"event":"binding_shape"')));
  assert.deepEqual(shape, { level: "info", event: "binding_shape", requestId: shape.requestId, feature: "participation", userShape: "opaque", hostShape: "hyperdrive_local_other" });
  for (const value of ["a1b2c3d4e5f6", "PROXYVALUE", "0123456789abcdef", "hyperdrive.local", "postgresql"]) assert.ok(!lines.join("\n").includes(value), value);
});

test("binding_shape: logged on staging and on an invalid configuration, not on a valid production or preview", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  t.mock.method(console, "error", (l) => lines.push(l));
  const shapes = () => lines.filter((l) => l.includes('"event":"binding_shape"'));
  await api("/api/participation/poll", { env: { ...ENV, MV_ENV: "production" }, db: fakeDb({ marker: "production" }) });
  await api("/api/participation/poll", { env: { MV_ENV: "preview" }, url: "https://lab-facciata.mv-duomo.pages.dev" });
  assert.equal(shapes().length, 0);
  await api("/api/participation/poll", { env: { ...ENV, MV_ENV: "production", HYPERDRIVE_PARTICIPATION: { ...BINDING, user: "postgres" } } });
  assert.equal(shapes().length, 1);
  assert.match(shapes()[0], /"userShape":"platform_role"/);
});

test("binding_shape with a host of no known form: hostForm in closed tokens, the host's name never logged", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  t.mock.method(console, "error", (l) => lines.push(l));
  const proxy = hyperdriveBinding({ connectionString: "postgresql://a1b2c3d4e5f6:dev-proxy-PROXYVALUE@qzx7.hdrvnew.example:5432/postgres", host: "qzx7.hdrvnew.example", ip: "240.1.2.3", user: "a1b2c3d4e5f6", password: "dev-proxy-PROXYVALUE", database: "postgres" });
  const db = fakeDb({ marker: "staging", enabled: false });
  const r = await api("/api/participation/poll", { env: { ...STAGING, HYPERDRIVE_PARTICIPATION: proxy }, url: ALIAS, db });
  assert.equal(r.status, 503);
  assert.equal(db.calls.length, 1, "valid: the database was asked, and refused (suspended)");
  const shape = JSON.parse(lines.find((l) => l.includes('"event":"binding_shape"')));
  assert.equal(shape.hostShape, "other");
  assert.equal(shape.hostForm, "labels=3;local=n;internal=n;hyperdrive=n;hex32=n;ip240=y");
  for (const value of ["qzx7", "hdrvnew", "240.1.2.3", "a1b2c3d4e5f6", "PROXYVALUE", "postgresql"]) assert.ok(!lines.join("\n").includes(value), value);
});
