// The poll over real HTTP: wrangler pages dev (workerd), the Hyperdrive
// binding simulated locally, the real database as mv_participation_backend.
// A poll of its own (mv-test-wrangler), created and removed here.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";
import { startWrangler, connectionEnv, cleanup } from "./wrangler-run.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const POLL = "mv-test-wrangler";
const PEPPER = randomBytes(32).toString("hex");
const PASSWORDS = Object.fromEntries(Object.keys(MODULE_DATABASE).map((m) => [m, randomBytes(18).toString("base64url")]));
const VARS = { MV_ENV: "development", MV_FEATURES: "participation", PARTICIPATION_PEPPER: PEPPER, PARTICIPATION_POLL_ID: POLL };
const sub = () => randomBytes(16).toString("base64url");
const rows = () => sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out;
let w;

before(async () => {
  if (!status) return;
  for (const [m, { role }] of Object.entries(MODULE_DATABASE)) sql(`alter role ${role} password '${PASSWORDS[m]}';`);
  sql(`delete from participation.polls where id = '${POLL}';
       insert into participation.polls (id, choices) values ('${POLL}', array['permanente','occasioni','no','indeciso']);`);
  setMarker("development");
  w = await startWrangler(VARS, connectionEnv(PASSWORDS));
});
after(async () => {
  if (w) await w.stop();
  if (status) sql(`delete from participation.polls where id = '${POLL}';`, { allowError: true });
  cleanup();
});

const get = async (path, cookie) => {
  const r = await fetch(w.base + path, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: r.status, cookie: r.headers.get("set-cookie"), cache: r.headers.get("cache-control"), json: await r.json().catch(() => null) };
};
const post = async (body, cookie, extra = {}) => {
  const r = await fetch(w.base + "/api/participation/vote", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
    ...extra,
  });
  return { status: r.status, cookie: r.headers.get("set-cookie"), json: await r.json().catch(() => null) };
};
const pair = (setCookie) => setCookie.split(";")[0];
function setMarker(environment, enabled = true) {
  sql(`set role mv_participation_owner;
       insert into participation.settings (singleton, environment, operations_enabled) values (true, '${environment}', ${enabled})
       on conflict (singleton) do update set environment = excluded.environment, operations_enabled = excluded.operations_enabled;`);
}

test("W1. read, vote, come back: cookie only after the vote, then 'already voted'", { skip, timeout: 60000 }, async () => {
  const before = await get("/api/participation/poll");
  assert.equal(before.status, 200);
  assert.equal(before.cookie, null, "no cookie for looking at the poll");
  assert.equal(before.cache, "no-store");
  assert.deepEqual(before.json.data.participation, { voted: false, vote: null });
  for (const path of ["/api/participation/results", "/api/health", "/"]) assert.equal((await get(path)).cookie, null, path);

  const v = await post({ choice: "occasioni", submission: sub() });
  assert.equal(v.status, 200);
  assert.equal(v.json.data.outcome, "accepted");
  assert.match(v.cookie, /^mv_poll=[A-Za-z0-9_-]{22}; Path=\/api\/participation; Max-Age=7776000; HttpOnly; SameSite=Strict$/, "no Secure over plain http");
  const cookie = pair(v.cookie);

  const back = await get("/api/participation/poll", cookie);
  assert.deepEqual(back.json.data.participation, { voted: true, vote: "occasioni" });
  assert.deepEqual(back.json.data.results, { available: false, threshold: 20 });
  assert.equal(back.cookie, null);
  const again = await post({ choice: "no", submission: sub() }, cookie);
  assert.deepEqual([again.json.data.outcome, again.json.data.participation.vote, again.cookie], ["already_voted", "occasioni", null]);
  assert.equal(rows(), "1");
});

test("W2. first vote without a cookie: a double submit is one vote", { skip, timeout: 60000 }, async () => {
  const before = Number(rows());
  const s = sub();
  const all = await Promise.all(Array.from({ length: 6 }, () => post({ choice: "permanente", submission: s })));
  assert.ok(all.every((r) => r.status === 200 && r.json.data.outcome === "accepted"));
  assert.equal(new Set(all.map((r) => pair(r.cookie))).size, 1, "the same cookie for every copy");
  assert.equal(Number(rows()), before + 1);
});

test("W3. answer lost on the way: the retry with the same submission is the same vote", { skip, timeout: 60000 }, async () => {
  const before = Number(rows());
  const s = sub();
  // the request reaches the server; the page never reads the answer
  const controller = new AbortController();
  const lost = fetch(w.base + "/api/participation/vote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice: "no", submission: s }),
    signal: controller.signal,
  }).catch(() => null);
  await new Promise((r) => setTimeout(r, 300));
  controller.abort();
  await lost;
  // the page retries, even with another answer selected meanwhile
  const retry = await post({ choice: "indeciso", submission: s });
  assert.equal(retry.status, 200);
  assert.equal(retry.json.data.outcome, "accepted");
  assert.ok(["no", "indeciso"].includes(retry.json.data.participation.vote));
  assert.equal(Number(rows()), before + 1, "exactly one vote, whichever request got there");
  const again = await post({ choice: "permanente", submission: s });
  assert.equal(again.json.data.participation.vote, retry.json.data.participation.vote);
  assert.equal(Number(rows()), before + 1);
});

test("W4. many visitors at once: counts match the accepted votes", { skip, timeout: 120000 }, async () => {
  const before = Number(rows());
  const results = [];
  for (let wave = 0; wave < 10; wave++) {
    results.push(...(await Promise.all(Array.from({ length: 5 }, (_, i) => post({ choice: ["permanente", "occasioni", "no", "indeciso"][(wave + i) % 4], submission: sub() })))));
  }
  const ok = results.filter((r) => r.status === 200).length;
  assert.ok(results.every((r) => r.status === 200 || r.status === 503 || r.status === 429), "only clean answers");
  assert.equal(Number(rows()), before + ok);
  const res = await get("/api/participation/results");
  assert.equal(res.json.data.results.available, true);
  assert.equal(res.json.data.results.total, before + ok);
  const db = sql(`select string_agg(format('%s=%s', choice, n), ',' order by choice) from (select choice, count(*) n from participation.votes where poll_id = '${POLL}' group by choice) t;`).out;
  const api = Object.entries(res.json.data.results.counts).filter(([, n]) => n > 0).sort().map(([c, n]) => `${c}=${n}`).join(",");
  assert.equal(api, db);
});

test("W5. altered cookies: malformed ones are ignored; a forged well-formed one is a new voter (documented limit)", { skip, timeout: 60000 }, async () => {
  const bad = await post({ choice: "no", submission: sub() }, "mv_poll=not-a-token");
  assert.equal(bad.status, 200);
  assert.ok(bad.cookie, "a fresh cookie replaces the malformed one");
  const before = Number(rows());
  const forged = await post({ choice: "no", submission: sub() }, `mv_poll=${randomBytes(16).toString("base64url")}`);
  assert.equal(forged.json.data.outcome, "accepted");
  assert.equal(Number(rows()), before + 1);
});

test("W6. invalid requests: fixed errors, nothing written", { skip, timeout: 60000 }, async () => {
  const before = rows();
  assert.equal((await post({ choice: "maybe", submission: sub() })).status, 400);
  assert.equal((await post({ choice: "no", submission: "x" })).status, 400);
  assert.equal((await post({ choice: "no'); delete from participation.votes; --", submission: sub() })).status, 400);
  const big = await fetch(w.base + "/api/participation/vote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice: "no", submission: sub(), pad: "x".repeat(10000) }) });
  assert.equal(big.status, 413);
  assert.equal(rows(), before);
});

test("W7. closed poll: 409 for the vote, results still readable", { skip, timeout: 60000 }, async () => {
  sql(`update participation.polls set closed = true where id = '${POLL}';`);
  try {
    const r = await post({ choice: "no", submission: sub() });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, "poll_closed");
    assert.equal(r.cookie, null);
    const p = await get("/api/participation/poll");
    assert.equal(p.json.data.poll.state, "closed");
    assert.ok(p.json.data.results, "a closed poll shows its results");
  } finally {
    sql(`update participation.polls set closed = false where id = '${POLL}';`);
  }
});

test("W8. feature off, bad pepper, database down: the poll says so, the site doesn't care", { skip, timeout: 180000 }, async () => {
  for (const [vars, env, code, statusCode] of [
    [{ ...VARS, MV_FEATURES: "" }, connectionEnv(PASSWORDS), "disabled", 503],
    [{ ...VARS, PARTICIPATION_PEPPER: "short" }, connectionEnv(PASSWORDS), "disabled", 503],
    [VARS, connectionEnv(PASSWORDS, { port: 59999 }), "upstream_unavailable", 503],
  ]) {
    const x = await startWrangler(vars, env);
    try {
      const r = await fetch(x.base + "/api/participation/poll");
      assert.equal(r.status, statusCode);
      assert.equal((await r.json()).error.code, code);
      assert.equal((await fetch(x.base + "/api/health")).status, 200);
      assert.equal((await fetch(x.base + "/")).status, 200);
    } finally {
      await x.stop();
    }
    for (const secret of [PEPPER, ...Object.values(PASSWORDS)]) assert.ok(!x.output().includes(secret), "a secret in Wrangler's output");
  }
});

test("W9. no secret in Wrangler's output", { skip }, () => {
  for (const secret of [PEPPER, ...Object.values(PASSWORDS)]) assert.ok(!w.output().includes(secret));
});

test("W10. isolation over HTTP: a staging or production deployment against this database gets nothing", { skip, timeout: 240000 }, async () => {
  const before = rows();
  for (const env of ["staging", "production"]) {
    // staging answers only on its own host: here, the local address
    const host = env === "staging" ? { MV_STAGING_HOST: "127.0.0.1" } : {};
    const x = await startWrangler({ ...VARS, MV_ENV: env, ...host }, connectionEnv(PASSWORDS));
    try {
      for (const [path, init] of [["/api/participation/poll", {}], ["/api/participation/results", {}], ["/api/participation/vote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice: "no", submission: sub() }) }]]) {
        const r = await fetch(x.base + path, init);
        const body = await r.json();
        assert.equal(r.status, 503, `${env} ${path}`);
        assert.equal(body.error.code, "disabled");
        assert.equal(r.headers.get("set-cookie"), null);
      }
    } finally {
      await x.stop();
    }
    assert.match(x.output(), /participation_blocked/);
    assert.match(x.output(), /"code":"environment_mismatch"/);
  }
  assert.equal(rows(), before, "nothing written");
  // the other direction: this development deployment, the database now
  // declared staging
  setMarker("staging");
  try {
    assert.equal((await fetch(w.base + "/api/participation/poll")).status, 503);
    assert.equal((await post({ choice: "no", submission: sub() })).status, 503);
  } finally {
    setMarker("development");
  }
  assert.equal(rows(), before);
});

test("W11. administrative switch: the running deployment is blocked at once, and back", { skip, timeout: 60000 }, async () => {
  setMarker("development", false);
  try {
    const r = await post({ choice: "no", submission: sub() });
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, "disabled");
  } finally {
    setMarker("development");
  }
  assert.equal((await get("/api/participation/poll")).status, 200);
});


// a raw HTTP request with a Host header of our choice (fetch can't set it)
const rawGet = (base, path, host) =>
  new Promise((resolve, reject) => {
    const u = new URL(base);
    const req = httpRequest({ hostname: u.hostname, port: u.port, path, headers: { Host: host } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    });
    req.on("error", reject);
    req.end();
  });

test("W12. staging in workerd: the wrong host never opens the database; the right one does", { skip, timeout: 240000 }, async () => {
  const before = rows();
  // the real alias as MV_STAGING_HOST, reached at 127.0.0.1: refused at the
  // configuration, no connection, the code in the log
  const x = await startWrangler({ ...VARS, MV_ENV: "staging", MV_STAGING_HOST: "duomo-2026.mv-duomo.pages.dev" }, connectionEnv(PASSWORDS));
  let viaHost;
  try {
    for (const path of ["/api/participation/poll", "/api/participation/results"]) {
      const r = await fetch(x.base + path);
      assert.equal(r.status, 503);
      assert.equal((await r.json()).error.code, "disabled");
    }
    // X-Forwarded-Host is not the request's host
    const fwd = await fetch(x.base + "/api/participation/poll", { headers: { "X-Forwarded-Host": "duomo-2026.mv-duomo.pages.dev" } });
    assert.equal(fwd.status, 503);
    // The Host header is: locally anyone can send it, on Cloudflare it is what
    // routes the request to a deployment (so it can only name the alias of
    // the deployment that answers). Recorded here, not a defence.
    viaHost = await rawGet(x.base, "/api/participation/poll", "duomo-2026.mv-duomo.pages.dev");
  } finally {
    await x.stop();
  }
  const out = x.output();
  // the three requests to 127.0.0.1, plus /api/health while waiting for the server
  assert.ok((out.match(/"event":"config_invalid"[^\n]*"code":"staging_host_mismatch"/g) || []).length >= 3);
  assert.ok(!/database_unreachable|database_error/.test(out));
  assert.ok(!/duomo-2026\.mv-duomo|127\.0\.0\.1|mv_participation_backend/.test(out.split("\n").filter((l) => l.includes("config_invalid")).join("\n")), "codes only");
  // the Host-header request went past the check and reached the database,
  // which refused it by its marker (development, not staging)
  assert.equal(viaHost.status, 503);
  // exactly one database answer: the Host-header request's
  assert.equal((out.match(/"event":"participation_blocked"[^\n]*"code":"environment_mismatch"/g) || []).length, 1);
  assert.equal(rows(), before, "nothing written");
});
