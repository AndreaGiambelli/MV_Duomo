// The rules of the layout: modules independent, no secret in the
// repository, the static build untouched by the backend.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, cpSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

const ROOT = new URL("../..", import.meta.url).pathname;
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

test("modules import only backend/shared, never each other", async () => {
  const modules = readdirSync(join(ROOT, "backend/modules"));
  assert.deepEqual(modules.sort(), ["contributions", "participation", "research-analytics"]);
  for (const m of modules) {
    for (const file of walk(join(ROOT, "backend/modules", m)).filter((f) => f.endsWith(".js"))) {
      for (const [, spec] of readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)) {
        // backend/shared/, or a file of the same module ("./x.js")
        assert.ok(/^\.\.\/\.\.\/shared\/[a-z-]+\.js$/.test(spec) || /^\.\/[a-z-]+\.js$/.test(spec), `${relative(ROOT, file)} imports ${spec}`);
        for (const other of modules.filter((o) => o !== m)) assert.ok(!spec.includes(other), `${m} imports ${other}`);
      }
    }
    const { manifest } = await import(join(ROOT, "backend/modules", m, "manifest.js"));
    if (m === "participation") {
      assert.deepEqual([...manifest.functions], ["ping", "poll_state", "cast_vote"]);
      assert.deepEqual([...manifest.routes], ["GET /api/participation/poll", "POST /api/participation/vote", "GET /api/participation/results"]);
    } else if (m === "contributions") {
      assert.deepEqual([...manifest.functions], ["ping", "register_file", "confirm_file", "submit"]);
      assert.deepEqual([...manifest.routes], ["POST /api/contributions/files", "POST /api/contributions"]);
      assert.ok(existsSync(join(ROOT, "functions/api/contributions/[[path]].js")));
    } else {
      assert.equal(m, "research-analytics");
      assert.deepEqual([...manifest.functions], ["ping", "record"]);
      assert.deepEqual([...manifest.routes], ["POST /api/analytics/events"]);
      assert.ok(existsSync(join(ROOT, "functions/api/analytics/events.js")));
    }
  }
});

test("backend code: Web APIs, and pg only in the database adapter", () => {
  for (const file of [...walk(join(ROOT, "backend")), ...walk(join(ROOT, "functions"))].filter((f) => f.endsWith(".js"))) {
    const src = readFileSync(file, "utf8");
    const rel = relative(ROOT, file);
    assert.ok(!/from\s+["']node:|require\(|process\.env/.test(src), rel);
    const packages = [...src.matchAll(/from\s+["']([^"'.][^"']*)["']/g)].map((m) => m[1]);
    assert.deepEqual(packages, rel === "backend/shared/postgres.js" ? ["pg"] : [], rel);
  }
  // the one production dependency, pinned exactly, with a lockfile
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.deepEqual(pkg.dependencies, { pg: "8.23.1" });
  assert.equal(pkg.devDependencies, undefined);
  assert.ok(existsSync(join(ROOT, "package-lock.json")));
});

test("migrations: versioned names, nothing for the Data API roles, no data, no password", () => {
  const dir = join(ROOT, "supabase/migrations");
  for (const name of readdirSync(dir)) {
    assert.match(name, /^\d{14}_[a-z0-9_]+\.sql$/);
    // the statements only: comments may explain what is *not* done
    const sql = readFileSync(join(dir, name), "utf8").toLowerCase().replace(/--[^\n]*/g, "");
    // nothing for the Data API roles, no data, no password, no platform role
    assert.ok(!/grant[^;]*to\s+(public|anon|authenticated|service_role|authenticator)\b/.test(sql), `${name} grants to a Data API role`);
    // data: only the definition of a poll (configuration, not personal data)
    const statements = sql.replace(/\$\$[\s\S]*?\$\$/g, "$$$$"); // function bodies aside
    for (const [, table] of statements.matchAll(/insert\s+into\s+([a-z_.]+)/g)) assert.equal(table, "participation.polls", `${name} inserts into ${table}`);
    assert.ok(!/\bpassword\b/.test(sql), `${name} sets a password`);
    assert.ok(!/\bbypassrls\b/.test(sql.replace(/\bnobypassrls\b/g, "")), `${name} grants BYPASSRLS`);
    assert.ok(!/\bsuperuser\b/.test(sql), `${name} mentions superuser`);
  }
  assert.ok(readFileSync(join(ROOT, "supabase/proposals/0001_modules_draft.sql"), "utf8").includes("NOT A MIGRATION"));
});

test("no secret in tracked files, local secrets ignored by git", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT }).toString().split("\0").filter(Boolean);
  // secret keys, private keys, JWTs, and connection strings with a password
  // that isn't an obvious placeholder
  const SECRET = /(sb_secret_[A-Za-z0-9_]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|postgres(?:ql)?:\/\/[^:\s"'`]+:(?!(?:dev-|\$\{|PASSWORD|<))[^@\s"'`]{6,}@)/;
  for (const file of tracked.filter((f) => /\.(js|mjs|json|toml|sql|md|py|html|example|txt)$/.test(f))) {
    if (!existsSync(join(ROOT, file))) continue;
    assert.ok(!SECRET.test(readFileSync(join(ROOT, file), "utf8")), file);
  }
  const local = [".dev.vars", ".env", ".env.production", ".env.hyperdrive.local", ".wrangler/x", ".tools/x"];
  const ignored = execFileSync("git", ["check-ignore", ...local], { cwd: ROOT }).toString();
  for (const f of local) assert.ok(ignored.includes(f), f);
});

test("the static build contains no backend file and still passes its checks", () => {
  // build a copy, not the working dist/
  const copy = mkdtempSync(join(tmpdir(), "mv-build-"));
  try {
    for (const entry of readdirSync(ROOT)) {
      if ([".git", "dist", "node_modules", "render"].includes(entry)) continue;
      cpSync(join(ROOT, entry), join(copy, entry), { recursive: true });
    }
    const out = execFileSync("python3", ["scripts/build.py"], { cwd: copy }).toString();
    assert.match(out, /checks: every local address exists/);
    const files = walk(join(copy, "dist")).map((f) => relative(join(copy, "dist"), f));
    for (const f of files) {
      assert.ok(!/^(functions|backend|supabase|tests)\/|package\.json|\.dev\.vars|le-luci-in-duomo\/(functions|backend|supabase|tests)\//.test(f), f);
    }
    assert.ok(!files.some((f) => f.includes("_routes.json")), "no _routes.json: Pages generates it for functions/");
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test("wrangler.toml: one date, nodejs_compat; Preview = staging (the three modules), Production without database", () => {
  const toml = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
  const code = toml.replace(/#[^\n]*/g, "");
  assert.match(code, /^compatibility_date = "2026-12-01"$/m);
  assert.match(code, /^pages_build_output_dir = "dist"$/m);
  assert.match(code, /^compatibility_flags = \["nodejs_compat"\]$/m);
  // Preview = staging: the three modules' Hyperdrive, Contributions' KV
  // namespace, no local connection string
  const preview = code.slice(code.indexOf("[env.preview]"), code.indexOf("[env.production]"));
  assert.equal((preview.match(/\[\[env\.preview\.hyperdrive\]\]/g) || []).length, 3);
  assert.match(preview, /\[\[env\.preview\.hyperdrive\]\]\s*\nbinding = "HYPERDRIVE_PARTICIPATION"\s*\nid = "efc349d680624a40a7ea451c03789e20"/);
  assert.match(preview, /\[\[env\.preview\.hyperdrive\]\]\s*\nbinding = "HYPERDRIVE_CONTRIBUTIONS"\s*\nid = "6be44a48638c41ed865f11bd4f5a6ebb"/);
  assert.match(preview, /\[\[env\.preview\.hyperdrive\]\]\s*\nbinding = "HYPERDRIVE_RESEARCH_ANALYTICS"\s*\nid = "0cad4c495af343ce9df16363b6e67a62"/);
  assert.equal((preview.match(/\[\[env\.preview\.kv_namespaces\]\]/g) || []).length, 1);
  assert.match(preview, /\[\[env\.preview\.kv_namespaces\]\]\s*\nbinding = "CONTRIBUTIONS_FILES"\s*\nid = "abaa2388e2b3481b848d4a6e06484e28"/);
  assert.ok(!/localConnectionString|r2_buckets/.test(preview));
  // the staging ids appear only in Preview
  for (const id of ["efc349d680624a40a7ea451c03789e20", "6be44a48638c41ed865f11bd4f5a6ebb", "0cad4c495af343ce9df16363b6e67a62", "abaa2388e2b3481b848d4a6e06484e28"]) assert.equal(code.split(id).length - 1, 1, id);
  assert.match(preview, /\[env\.preview\.vars\]\s*\nMV_ENV = "staging"\s*\nMV_FEATURES = "participation,contributions,research_analytics"\s*\nMV_STAGING_HOST = "duomo-2026\.mv-duomo\.pages\.dev"\s*\nMV_POLL_MODE = "live"\s*\nMV_ANALYTICS_MODE = "server"\s*$/);
  // the live page: only in Preview (staging), never at the top level or in Production
  assert.equal((code.match(/MV_POLL_MODE/g) || []).length, 1);
  assert.equal((code.match(/MV_ANALYTICS_MODE/g) || []).length, 1);
  // Production: no binding, no feature, its own MV_ENV
  const production = code.slice(code.indexOf("[env.production]"));
  assert.match(production, /^\[env\.production\]\s*\nhyperdrive = \[\]\s*\nkv_namespaces = \[\]/);
  assert.match(production, /\[env\.production\.vars\]\s*\nMV_ENV = "production"\s*$/);
  assert.ok(!/MV_FEATURES|MV_STAGING_HOST|\bid = /.test(production));
  // the top level (local development): placeholder ids, a placeholder password at most
  const top = code.slice(0, code.indexOf("[env.preview]"));
  assert.ok(!/MV_FEATURES/.test(top));
  for (const m of top.matchAll(/localConnectionString = "([^"]+)"/g)) {
    assert.match(m[1], /^postgresql:\/\/mv_[a-z_]+_backend:dev-placeholder-not-a-password@127\.0\.0\.1:54322\/postgres$/);
  }
  for (const m of top.matchAll(/^id = "([^"]+)"/gm)) assert.match(m[1], /^0{31}[1-9]$/);
});
