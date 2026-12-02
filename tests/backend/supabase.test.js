// The Supabase adapter against a local stand-in for the Data API
// (PostgREST): a small HTTP server on 127.0.0.1 that answers like PostgREST
// does for /rest/v1/rpc/<fn>, with development values only. It checks what
// the adapter sends and how it handles every kind of answer. The same
// adapter against a real local Supabase: supabase-local.test.js.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createSupabaseClient } from "../../backend/shared/supabase.js";
import { ApiError } from "../../backend/shared/http.js";
import { loadConfig } from "../../backend/shared/config.js";
import { fakeJwt, DEV_KEY } from "./helpers.js";

let server;
let base;
const seen = [];

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const fn = req.url.replace("/rest/v1/rpc/", "");
      if (req.headers.apikey !== DEV_KEY && req.headers.apikey !== JWT) return res.writeHead(401).end('{"message":"Invalid API key"}');
      if (fn === "ping") return res.writeHead(200, { "Content-Type": "application/json" }).end('"ok"');
      if (fn === "echo") return res.writeHead(200, { "Content-Type": "application/json" }).end(body);
      if (fn === "nothing") return res.writeHead(204).end();
      if (fn === "broken") return res.writeHead(200, { "Content-Type": "application/json" }).end("{not json");
      if (fn === "missing") return res.writeHead(404).end('{"code":"PGRST202","message":"Could not find the function api.missing in the schema cache, internal details here"}');
      if (fn === "fails") return res.writeHead(500).end('{"message":"relation private.secret_table does not exist"}');
      if (fn === "slow") return setTimeout(() => res.writeHead(200).end('"late"'), 500);
      if (fn === "moved") return res.writeHead(302, { Location: "https://elsewhere.example/steal" }).end();
      res.writeHead(400).end("{}");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const JWT = fakeJwt({ role: "anon", iss: "supabase-local" });
const settings = () => loadConfig({ MV_ENV: "development", SUPABASE_URL: base, SUPABASE_KEY: DEV_KEY }).supabase;
const ALL = ["ping", "echo", "nothing", "broken", "missing", "fails", "slow", "moved"];

test("rpc: calls /rest/v1/rpc/<fn> in schema api with the key, returns the JSON", async () => {
  const db = createSupabaseClient(settings(), { allow: ALL });
  assert.equal(await db.rpc("ping"), "ok");
  const req = seen.at(-1);
  assert.equal(req.method, "POST");
  assert.equal(req.url, "/rest/v1/rpc/ping");
  assert.equal(req.headers.apikey, DEV_KEY);
  assert.equal(req.headers.authorization, undefined); // publishable keys: apikey only
  assert.equal(req.headers["content-profile"], "api");
  assert.equal(req.headers["accept-profile"], "api");
  assert.deepEqual(await db.rpc("echo", { a: 1, b: "due" }), { a: 1, b: "due" });
  assert.equal(await db.rpc("nothing"), null);
});

test("rpc: a legacy anon JWT also goes as a bearer token", async () => {
  const s = loadConfig({ MV_ENV: "development", SUPABASE_URL: base, SUPABASE_KEY: JWT }).supabase;
  await createSupabaseClient(s, { allow: ["ping"] }).rpc("ping");
  assert.equal(seen.at(-1).headers.authorization, `Bearer ${JWT}`);
});

test("rpc: only declared functions, only valid names", async () => {
  const db = createSupabaseClient(settings(), { allow: ["ping"] });
  await assert.rejects(db.rpc("echo"), /rpc not allowed/);
  await assert.rejects(db.rpc("ping; drop table x"), /rpc not allowed/);
  await assert.rejects(db.rpc("../admin"), /rpc not allowed/);
  assert.throws(() => createSupabaseClient(null), /settings missing/);
});

test("rpc: upstream errors become a fixed error, never their text", async (t) => {
  const logged = [];
  t.mock.method(console, "error", (line) => logged.push(line));
  const db = createSupabaseClient(settings(), { allow: ALL, timeoutMs: 200 });
  for (const [fn, status] of [["missing", 502], ["fails", 503], ["broken", 502], ["slow", 503], ["moved", 502]]) {
    await assert.rejects(db.rpc(fn), (e) => e instanceof ApiError && e.status === status && e.code === "upstream_unavailable", fn);
  }
  const all = logged.join("\n");
  assert.ok(!/PGRST202|secret_table|internal details|Invalid API key/.test(all));
  // the redirect was not followed (the key never went to another host)
  assert.ok(!seen.some((r) => r.url.includes("steal")));
  assert.ok(!all.includes(DEV_KEY));
});

test("rpc: unreachable database, wrong key", async () => {
  const gone = createSupabaseClient({ url: "http://127.0.0.1:9", key: DEV_KEY, keyKind: "publishable" }, { allow: ["ping"], timeoutMs: 500 });
  await assert.rejects(gone.rpc("ping"), (e) => e.code === "upstream_unavailable");
  const wrong = createSupabaseClient({ url: base, key: "sb_publishable_wrong", keyKind: "publishable" }, { allow: ["ping"] });
  await assert.rejects(wrong.rpc("ping"), (e) => e.status === 502 && e.code === "upstream_unavailable");
});
