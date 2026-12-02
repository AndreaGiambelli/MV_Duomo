// The backend in Cloudflare's runtime (wrangler pages dev, workerd) against
// the real local Supabase. Runs in a temporary copy of functions/ and
// backend/ with one extra route, /api/__fixture/ping, that exists only in
// that copy (never in the repository or a deployment): it calls api.ping()
// through the adapter. Credentials: the local development ones, written to
// the copy's .dev.vars only, never printed; the test checks Wrangler's own
// output doesn't show them either.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, localStatus, dockerAvailable } from "./helpers.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running";
const WRANGLER = join(ROOT, "devtools/node_modules/.bin/wrangler");
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const FIXTURE_ROUTE = `
import { createSupabaseClient } from "../../../backend/shared/supabase.js";
import { ok } from "../../../backend/shared/http.js";
export async function onRequest({ data }) {
  // the configuration's problem codes (never values) help when this fails
  if (!data.config.supabase) return new Response(JSON.stringify({ ok: false, error: { code: "disabled" }, problems: data.config.problems }), { status: 503 });
  const db = createSupabaseClient(data.config.supabase, { allow: ["ping"] });
  return ok({ db: await db.rpc("ping", {}, { requestId: data.requestId }) });
}`;

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// a temporary project, wrangler pages dev on it, until stopped
async function wranglerWith(vars) {
  const dir = mkdtempSync(join(tmpdir(), "mv-wrangler-"));
  dirs.push(dir);
  for (const part of ["functions", "backend", "wrangler.toml"]) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  mkdirSync(join(dir, "functions/api/__fixture"), { recursive: true });
  writeFileSync(join(dir, "functions/api/__fixture/ping.js"), FIXTURE_ROUTE);
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.html"), "<!doctype html><title>static</title>");
  writeFileSync(join(dir, ".dev.vars"), Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  const port = await freePort();
  const child = spawn(WRANGLER, ["pages", "dev", "--port", String(port), "--ip", "127.0.0.1", "--log-level", "info"], {
    cwd: dir,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1" },
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    output: () => output,
    stop: () => new Promise((resolve) => (child.exitCode !== null ? resolve() : (child.once("exit", resolve), child.kill("SIGINT")))),
  };
}

const get = async (url) => {
  const r = await fetch(url);
  return { status: r.status, text: await r.text() };
};

test("Wrangler + local Supabase: health, then the adapter end to end", { skip, timeout: 120000 }, async () => {
  const w = await wranglerWith({ MV_ENV: "development", SUPABASE_URL: status.API_URL, SUPABASE_KEY: status.PUBLISHABLE_KEY });
  try {
    const health = await get(`${w.base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.text, '{"ok":true,"data":{"status":"ok"}}');
    const ping = await get(`${w.base}/api/__fixture/ping`);
    assert.equal(ping.status, 200, ping.text);
    assert.deepEqual(JSON.parse(ping.text), { ok: true, data: { db: "ok" } });
    const unknown = await get(`${w.base}/api/whatever`);
    assert.equal(unknown.status, 404);
    const page = await get(`${w.base}/`);
    assert.match(page.text, /static/);
  } finally {
    await w.stop();
  }
  assert.ok(!w.output().includes(status.PUBLISHABLE_KEY), "Wrangler printed the key");
});

test("Wrangler: a privileged key is refused, everything off, health unchanged", { skip, timeout: 120000 }, async () => {
  for (const key of [status.SECRET_KEY, status.SERVICE_ROLE_KEY]) {
    const w = await wranglerWith({ MV_ENV: "development", MV_FEATURES: "participation", SUPABASE_URL: status.API_URL, SUPABASE_KEY: key });
    try {
      assert.equal((await get(`${w.base}/api/health`)).text, '{"ok":true,"data":{"status":"ok"}}');
      const ping = await get(`${w.base}/api/__fixture/ping`);
      assert.equal(ping.status, 503);
      assert.equal(JSON.parse(ping.text).error.code, "disabled");
    } finally {
      await w.stop();
    }
    assert.ok(!w.output().includes(key), "Wrangler printed the key");
  }
});

test("Wrangler: /api/health doesn't depend on the database", { skip, timeout: 120000 }, async () => {
  const w = await wranglerWith({ MV_ENV: "development", SUPABASE_URL: "http://127.0.0.1:59999", SUPABASE_KEY: status.PUBLISHABLE_KEY });
  try {
    assert.equal((await get(`${w.base}/api/health`)).text, '{"ok":true,"data":{"status":"ok"}}');
    const ping = await get(`${w.base}/api/__fixture/ping`);
    assert.equal(ping.status, 503);
    assert.deepEqual(JSON.parse(ping.text).error, { code: "upstream_unavailable", message: "The service is temporarily unavailable." });
  } finally {
    await w.stop();
  }
});
