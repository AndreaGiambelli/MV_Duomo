// The backend in Cloudflare's runtime (wrangler pages dev, workerd) against
// the real local Supabase, through the three Hyperdrive bindings of
// wrangler.toml simulated locally: each binding's connection string comes
// from CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>, given to
// Wrangler's process only. Locally Hyperdrive neither pools nor caches:
// what is verified here is the code path (binding -> config -> adapter ->
// pg in workerd -> PostgreSQL with the module's role), not the remote
// service (docs/backend-hyperdrive-setup.md).
//
// Runs in a temporary copy of functions/, backend/, wrangler.toml and the
// pg dependency, with one extra route, /api/__fixture/<module>, that exists
// only in that copy (never in the repository or a deployment). Passwords:
// random per run, set in the local container, never printed; the test
// checks that neither Wrangler's output nor the built bundle contains them.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, localStatus, dockerAvailable, sql } from "./helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running";
const WRANGLER = join(ROOT, "devtools/node_modules/.bin/wrangler");
const MODULES = Object.keys(MODULE_DATABASE);
// the newest date the pinned local runtime supports; wrangler.toml says
// 2026-12-01 (pages functions build doesn't read it, Pages' CI does)
const LOCAL_DATE = "2026-11-29";
const HEALTH = '{"ok":true,"data":{"status":"ok"}}';
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const PASSWORDS = Object.fromEntries(MODULES.map((m) => [m, randomBytes(18).toString("base64url")]));
const provision = () => MODULES.forEach((m) => sql(`alter role ${MODULE_DATABASE[m].role} password '${PASSWORDS[m]}';`));
const url = (user, password, port = 54322) => `postgresql://${user}:${password}@127.0.0.1:${port}/postgres`;
const hyperdriveEnv = (overrides = {}) =>
  Object.fromEntries(
    MODULES.map((m) => {
      const name = MODULE_DATABASE[m].binding;
      return [`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${name}`, overrides[m] ?? url(MODULE_DATABASE[m].role, PASSWORDS[m])];
    }),
  );

// /api/__fixture/<module>: the module's ping through the configuration
// (feature on, its own binding); /api/__fixture/cross: participation's
// adapter handed contributions' binding
const FIXTURE_ROUTE = `
import { createModuleDatabase } from "../../../backend/shared/postgres.js";
import { ok } from "../../../backend/shared/http.js";
export async function onRequest({ params, data, env, waitUntil }) {
  if (params.name === "cross") {
    const db = createModuleDatabase(env.HYPERDRIVE_CONTRIBUTIONS, { module: "participation", allow: ["ping"] });
    return ok({ db: await db.call("ping", [], { waitUntil }) });
  }
  const db = data.config.databases[params.name];
  // the configuration's problem codes (never values) help when this fails
  if (!db) return new Response(JSON.stringify({ ok: false, error: { code: "disabled" }, problems: data.config.problems }), { status: 503 });
  const adapter = createModuleDatabase(db, { module: params.name, allow: ["ping"] });
  return ok({ db: await adapter.call("ping", [], { requestId: data.requestId, waitUntil }) });
}`;

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// a temporary project with the fixture route
function project({ compatibilityDate, dropFlags } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mv-wrangler-"));
  dirs.push(dir);
  for (const part of ["functions", "backend", "wrangler.toml", "package.json", "node_modules"]) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  if (compatibilityDate || dropFlags) {
    let toml = readFileSync(join(dir, "wrangler.toml"), "utf8");
    if (compatibilityDate) toml = toml.replace(/^compatibility_date = ".*"$/m, `compatibility_date = "${compatibilityDate}"`);
    if (dropFlags) toml = toml.replace(/^compatibility_flags = .*$/m, "");
    writeFileSync(join(dir, "wrangler.toml"), toml);
  }
  mkdirSync(join(dir, "functions/api/__fixture"), { recursive: true });
  writeFileSync(join(dir, "functions/api/__fixture/[name].js"), FIXTURE_ROUTE);
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.html"), "<!doctype html><title>static</title>");
  return dir;
}

const baseEnv = () => ({ ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1" });

// wrangler pages dev on a temporary project, until stopped
async function wranglerWith(vars, hyperdrive, options) {
  const dir = project(options);
  writeFileSync(join(dir, ".dev.vars"), Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  const port = await freePort();
  const child = spawn(WRANGLER, ["pages", "dev", "--port", String(port), "--ip", "127.0.0.1", "--log-level", "info"], {
    cwd: dir,
    env: { ...baseEnv(), ...hyperdrive },
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) {
        up = true;
        break;
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    up,
    output: () => output,
    stop: () => new Promise((resolve) => (child.exitCode !== null ? resolve() : (child.once("exit", resolve), child.kill("SIGINT")))),
  };
}

const get = async (path, w) => {
  const r = await fetch(`${w.base}${path}`);
  return { status: r.status, text: await r.text() };
};
const secrets = () => Object.values(PASSWORDS);

test("Wrangler + Hyperdrive bindings: each module reaches its own schema", { skip, timeout: 180000 }, async () => {
  provision();
  const w = await wranglerWith({ MV_ENV: "development", MV_FEATURES: MODULES.join(",") }, hyperdriveEnv());
  try {
    assert.ok(w.up, "wrangler pages dev did not start");
    assert.equal((await get("/api/health", w)).text, HEALTH);
    for (const m of MODULES) {
      const ping = await get(`/api/__fixture/${m}`, w);
      assert.equal(ping.status, 200, `${m}: ${ping.text}`);
      assert.deepEqual(JSON.parse(ping.text), { ok: true, data: { db: "ok" } });
    }
    // participation's adapter with contributions' binding: refused before
    // connecting, uniform error
    const cross = await get("/api/__fixture/cross", w);
    assert.equal(cross.status, 500);
    assert.equal(JSON.parse(cross.text).error.code, "internal");
    assert.equal((await get("/api/whatever", w)).status, 404);
    assert.match((await get("/", w)).text, /static/);
  } finally {
    await w.stop();
  }
  for (const s of secrets()) assert.ok(!w.output().includes(s), "Wrangler printed a password");
});

test("Wrangler: features off unless asked, wrong role and wrong password refused", { skip, timeout: 180000 }, async () => {
  provision();
  // no MV_FEATURES: the bindings exist but nothing is handed out
  const off = await wranglerWith({ MV_ENV: "development" }, hyperdriveEnv());
  try {
    const r = await get("/api/__fixture/participation", off);
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.text).error.code, "disabled");
  } finally {
    await off.stop();
  }
  // participation's binding connecting as postgres, or as contributions'
  // backend: the configuration refuses it, everything off
  for (const user of ["postgres", "mv_contributions_backend"]) {
    const w = await wranglerWith(
      { MV_ENV: "development", MV_FEATURES: "participation,contributions" },
      hyperdriveEnv({ participation: url(user, user === "postgres" ? "postgres" : PASSWORDS.contributions) }),
    );
    try {
      assert.equal((await get("/api/health", w)).text, HEALTH);
      for (const m of ["participation", "contributions"]) {
        const r = await get(`/api/__fixture/${m}`, w);
        assert.equal(r.status, 503, `${user}/${m}`);
        assert.deepEqual(JSON.parse(r.text).problems, ["participation_binding_wrong_role"]);
      }
    } finally {
      await w.stop();
    }
  }
  // the right role with a wrong password: the database refuses, 503
  const wrong = await wranglerWith({ MV_ENV: "development", MV_FEATURES: "participation" }, hyperdriveEnv({ participation: url("mv_participation_backend", "wrong-password") }));
  try {
    const r = await get("/api/__fixture/participation", wrong);
    assert.equal(r.status, 503);
    assert.deepEqual(JSON.parse(r.text).error, { code: "upstream_unavailable", message: "The service is temporarily unavailable." });
  } finally {
    await wrong.stop();
  }
  assert.ok(!wrong.output().includes("wrong-password"));
});

test("Wrangler: /api/health doesn't depend on the database; unreachable database is 503", { skip, timeout: 180000 }, async () => {
  const down = MODULES.reduce((o, m) => ({ ...o, [m]: url(MODULE_DATABASE[m].role, "x-unused", 59999) }), {});
  const w = await wranglerWith({ MV_ENV: "development", MV_FEATURES: "participation" }, hyperdriveEnv(down));
  try {
    assert.equal((await get("/api/health", w)).text, HEALTH);
    const ping = await get("/api/__fixture/participation", w);
    assert.equal(ping.status, 503);
    assert.deepEqual(JSON.parse(ping.text).error, { code: "upstream_unavailable", message: "The service is temporarily unavailable." });
  } finally {
    await w.stop();
  }
  // the log line has the event and the codes, no address or role
  assert.match(w.output(), /database_unreachable/);
  assert.ok(!/59999|mv_participation_backend|x-unused/.test(w.output().split("\n").filter((l) => l.includes("database_")).join("\n")));
});

test("Wrangler: previews refuse any binding; production can't tell local from remote", { skip, timeout: 180000 }, async () => {
  provision();
  const preview = await wranglerWith({ MV_ENV: "preview", MV_FEATURES: "participation" }, hyperdriveEnv());
  try {
    const r = await get("/api/__fixture/participation", preview);
    assert.equal(r.status, 503);
    assert.ok(JSON.parse(r.text).problems.includes("participation_binding_not_allowed"));
  } finally {
    await preview.stop();
  }
  // Locally Wrangler hands the Worker the same kind of binding as the
  // hosted Hyperdrive (<id>.hyperdrive.local:5432): MV_ENV=production with
  // local bindings works. Known limit, documented: what keeps local
  // databases out of production is the configuration (no local connection
  // string exists in a deployment), not a check in the code.
  const production = await wranglerWith({ MV_ENV: "production", MV_FEATURES: "participation" }, hyperdriveEnv());
  try {
    assert.equal((await get("/api/__fixture/participation", production)).status, 200);
  } finally {
    await production.stop();
  }
});

test("nodejs_compat: pg needs it; without it (and without a recent date) the bundle can't build", { skip, timeout: 180000 }, async () => {
  // the day before the runtime default, and the flag removed: pg's Node
  // modules can't be resolved
  const old = await wranglerWith({ MV_ENV: "development" }, hyperdriveEnv(), { compatibilityDate: "2026-08-03", dropFlags: true });
  try {
    assert.equal(old.up, false, "started without nodejs_compat: the flag would not be needed at all");
    assert.match(old.output(), /nodejs_compat|Could not resolve|No such module/i);
  } finally {
    await old.stop();
  }
  // wrangler.toml declares it explicitly (the Pages build needs it)
  const toml = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
  assert.match(toml, /^compatibility_date = "2026-12-01"$/m);
  assert.match(toml, /^compatibility_flags = \["nodejs_compat"\]$/m);
});

test("the built Functions bundle contains no credential", { skip, timeout: 180000 }, () => {
  provision();
  const dir = project();
  const out = join(dir, "bundle");
  const r = spawnSync(WRANGLER, ["pages", "functions", "build", "--outdir", out, "--compatibility-date", LOCAL_DATE], { cwd: dir, env: { ...baseEnv(), ...hyperdriveEnv() }, encoding: "utf8" });
  assert.equal(r.status, 0, (r.stderr || "").split("\n").slice(0, 5).join("\n"));
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const files = walk(out);
  assert.ok(files.length > 0);
  const bundle = files.map((f) => readFileSync(f, "utf8")).join("\n");
  assert.match(bundle, /mv_participation_backend/, "the bundle should name the roles (to check them), nothing more");
  for (const s of [...secrets(), "postgresql://mv_", "54322"]) assert.ok(!bundle.includes(s), `bundle contains ${s.slice(0, 14)}…`);
  for (const s of secrets()) assert.ok(!(r.stdout + r.stderr).includes(s), "build output printed a password");
});
