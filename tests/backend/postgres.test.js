// The PostgreSQL adapter with a stand-in for pg.Client: what it sends, how
// it keeps names out of reach and values as parameters, how it handles
// failures. The same adapter against the real local database:
// tests/local/supabase-local.test.js and tests/local/wrangler.test.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createModuleDatabase } from "../../backend/shared/postgres.js";
import { ApiError } from "../../backend/shared/http.js";

const bindingFor = (user) => ({
  connectionString: `postgresql://${user}:dev-secret-value@127.0.0.1:54322/postgres`,
  host: "127.0.0.1",
  user,
  database: "postgres",
});
const PARTICIPATION = bindingFor("mv_participation_backend");

// a fake pg.Client recording what happens
function fakeClient({ connectError, queryError, rows = [{ result: "ok" }] } = {}) {
  const calls = [];
  class Client {
    constructor(options) {
      calls.push({ type: "new", options });
    }
    on() {}
    async connect() {
      calls.push({ type: "connect" });
      if (connectError) throw connectError;
    }
    async query(q) {
      calls.push({ type: "query", q });
      if (queryError) throw queryError;
      return { rows };
    }
    async end() {
      calls.push({ type: "end" });
    }
  }
  return { Client, calls };
}

test("call: schema-qualified function, values as parameters, client closed", async () => {
  const { Client, calls } = fakeClient({ rows: [{ result: { total: 3 } }] });
  const db = createModuleDatabase(PARTICIPATION, { module: "participation", allow: ["vote"], Client });
  const evil = "'); drop table participation.votes; --";
  assert.deepEqual(await db.call("vote", ["riaccendere-2026", evil, 3]), { total: 3 });
  const q = calls.find((c) => c.type === "query").q;
  assert.equal(q.text, "select participation.vote($1, $2, $3) as result");
  assert.deepEqual(q.values, ["riaccendere-2026", evil, 3]);
  assert.ok(!q.text.includes("drop"));
  const options = calls.find((c) => c.type === "new").options;
  assert.equal(options.application_name, "mv-participation");
  assert.equal(options.statement_timeout, 5000);
  assert.equal(calls.at(-1).type, "end");
});

test("only declared functions, only safe names", async () => {
  const { Client } = fakeClient();
  const db = createModuleDatabase(PARTICIPATION, { module: "participation", allow: ["ping"], Client });
  for (const fn of ["vote", "ping; drop table x", "ping()", "../ping", "Ping", "pg_sleep", "contributions.ping"]) {
    await assert.rejects(db.call(fn), /function not allowed/, fn);
  }
  for (const bad of ["ping;", "PING", "1ping", "a-b", "ping()"]) {
    assert.throws(() => createModuleDatabase(PARTICIPATION, { module: "participation", allow: [bad], Client }), /invalid function name/, bad);
  }
  await assert.rejects(db.call("ping", "not-an-array"), /params must be an array/);
});

test("a module can't use another module's binding, or any other role", () => {
  const { Client } = fakeClient();
  for (const user of ["mv_contributions_backend", "postgres", "service_role", "mv_participation_owner", "postgres.abcdefghijklmnopqrst", "authenticator"]) {
    assert.throws(() => createModuleDatabase(bindingFor(user), { module: "participation", allow: ["ping"], Client }), /binding of another role/, user);
  }
  // Hyperdrive's own proxy credentials: opaque, accepted (the database checks the login)
  assert.ok(createModuleDatabase(bindingFor("a1b2c3d4e5f6a7b8"), { module: "participation", allow: ["ping"], Client }));
  // the session pooler's form of the same role is accepted
  assert.ok(createModuleDatabase(bindingFor("mv_participation_backend.abcdefghijklmnopqrst"), { module: "participation", allow: ["ping"], Client }));
  assert.throws(() => createModuleDatabase(bindingFor("mv_contributions_backend.abcdefghijklmnopqrst"), { module: "participation", Client }), /binding of another role/);
  assert.throws(() => createModuleDatabase(PARTICIPATION, { module: "surveys", Client }), /unknown module/);
  assert.throws(() => createModuleDatabase(null, { module: "participation", Client }), /no database/);
});

test("unreachable database: 503, client closed, nothing secret logged", async (t) => {
  const logged = [];
  t.mock.method(console, "error", (line) => logged.push(line));
  const err = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:54322 user=mv_participation_backend password=dev-secret-value"), { code: "ECONNREFUSED" });
  const { Client, calls } = fakeClient({ connectError: err });
  const db = createModuleDatabase(PARTICIPATION, { module: "participation", allow: ["ping"], Client });
  await assert.rejects(db.call("ping", [], { requestId: "r1" }), (e) => e instanceof ApiError && e.status === 503 && e.code === "upstream_unavailable");
  assert.equal(calls.at(-1).type, "end");
  const all = logged.join("\n");
  assert.match(all, /database_unreachable/);
  assert.ok(!/dev-secret-value|ECONNREFUSED|54322|mv_participation_backend/.test(all));
});

test("database errors: fixed answer, only the SQLSTATE logged", async (t) => {
  const logged = [];
  t.mock.method(console, "error", (line) => logged.push(line));
  for (const [code, status] of [["42501", 502], ["P0001", 502], ["57014", 503], ["53300", 503], ["08006", 503], [undefined, 502]]) {
    const err = Object.assign(new Error(`permission denied for table participation.votes; detail: secret-row-data`), { code });
    const { Client } = fakeClient({ queryError: err });
    const db = createModuleDatabase(PARTICIPATION, { module: "participation", allow: ["ping"], Client });
    await assert.rejects(db.call("ping"), (e) => e.status === status && e.code === "upstream_unavailable", String(code));
  }
  const all = logged.join("\n");
  assert.match(all, /"sqlstate":"42501"/);
  assert.match(all, /"sqlstate":"none"/);
  assert.ok(!/secret-row-data|permission denied|participation\.votes/.test(all));
});

test("closing can be handed to waitUntil", async () => {
  const { Client } = fakeClient();
  const db = createModuleDatabase(PARTICIPATION, { module: "participation", allow: ["ping"], Client });
  const pending = [];
  assert.equal(await db.call("ping", [], { waitUntil: (p) => pending.push(p) }), "ok");
  assert.equal(pending.length, 1);
  await pending[0];
});
