// The local development server end to end: real HTTP on 127.0.0.1, static
// files from dist/ and the API from functions/.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { startDevServer } from "../../scripts/dev-api.mjs";

let server;
let base;
before(async () => {
  server = await startDevServer({ port: 0, env: { MV_ENV: "development" } });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("GET /api/health over HTTP", async () => {
  const r = await fetch(`${base}/api/health`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, data: { status: "ok" } });
  assert.equal(r.headers.get("cache-control"), "no-store");
});

test("an unknown /api/ route answers 404 without reading the body", async () => {
  const r = await fetch(`${base}/api/anything`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x: "y".repeat(64 * 1024) }),
  });
  // the size limit itself is tested on readJson (http-validate.test.js):
  // no route reads a body yet
  assert.equal(r.status, 404);
});

test("static files are still served, outside the API", { skip: !existsSync(new URL("../../dist/le-luci-in-duomo/index.html", import.meta.url)) && "run python3 scripts/build.py first" }, async () => {
  const r = await fetch(`${base}/le-luci-in-duomo/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<html lang="it"/);
  const missing = await fetch(`${base}/../.git/config`);
  assert.notEqual(missing.status, 200);
});
