import { test } from "node:test";
import assert from "node:assert/strict";
import { callApi, hyperdriveBinding } from "./helpers.js";

const SECURITY = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
};

test("GET /api/health: ok, and nothing else", async () => {
  const r = await callApi("/api/health");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, data: { status: "ok" } });
  for (const [name, value] of Object.entries(SECURITY)) assert.equal(r.headers.get(name), value, name);
  assert.match(r.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("/api/health says the same whatever the configuration", async () => {
  const host = "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local";
  const binding = hyperdriveBinding({ connectionString: `postgresql://mv_participation_backend:dev-pw@${host}:5432/postgres`, host, user: "mv_participation_backend", database: "postgres" });
  const configured = await callApi("/api/health", { env: { MV_ENV: "development", MV_FEATURES: "participation", HYPERDRIVE_PARTICIPATION: binding } });
  const broken = await callApi("/api/health", { env: { MV_ENV: "nonsense", HYPERDRIVE_PARTICIPATION: { ...binding, user: "postgres" } } });
  const empty = await callApi("/api/health");
  assert.equal(configured.text, empty.text);
  assert.equal(broken.text, empty.text);
  for (const word of ["development", "participation", "postgres", "5432", "dev-pw", "hyperdrive", "version", "env"]) {
    assert.ok(!configured.text.toLowerCase().includes(word), word);
  }
});

test("HEAD /api/health: same status and headers, no body", async () => {
  const r = await callApi("/api/health", { method: "HEAD" });
  assert.equal(r.status, 200);
  assert.equal(r.text, "");
  assert.equal(r.headers.get("cache-control"), "no-store");
});

test("other methods on /api/health: 405 with Allow", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const r = await callApi("/api/health", { method, body: {} });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
    assert.equal(r.json.error.code, "method_not_allowed");
  }
});

test("no CORS: preflight refused, cross-site writes refused, no CORS headers", async () => {
  const pre = await callApi("/api/health", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.status, 405);
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
  const cross = await callApi("/api/anything", { method: "POST", body: {}, headers: { Origin: "https://evil.example" } });
  assert.equal(cross.status, 403);
  assert.equal(cross.json.error.code, "forbidden_origin");
});

test("unknown /api/ addresses: a JSON 404 from the API", async () => {
  for (const path of ["/api/", "/api/nope", "/api/participation/vote", "/api/a/b/c", "/api/.env", "/api/%2e%2e/secret"]) {
    const r = await callApi(path);
    assert.equal(r.status, 404, path);
    assert.deepEqual(r.json, { ok: false, error: { code: "not_found", message: "Not found." } });
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
});

test("log lines: one per request, from the allowed fields only", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  await callApi("/api/nope?email=someone@example.com&token=abc", {
    headers: { "User-Agent": "UA-SHOULD-NOT-APPEAR", "CF-Connecting-IP": "203.0.113.7" },
  });
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(entry).sort(), ["code", "event", "level", "method", "ms", "requestId", "route", "status"]);
  for (const leak of ["someone@example.com", "token", "UA-SHOULD", "203.0.113.7"]) assert.ok(!lines[0].includes(leak), leak);
});
