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
        assert.ok(spec.includes("/shared/") || !spec.startsWith("."), `${relative(ROOT, file)} imports ${spec}`);
        for (const other of modules.filter((o) => o !== m)) assert.ok(!spec.includes(other), `${m} imports ${other}`);
      }
    }
    const { manifest } = await import(join(ROOT, "backend/modules", m, "manifest.js"));
    assert.deepEqual([...manifest.rpc], [], `${m}: not implemented yet`);
    assert.deepEqual([...manifest.routes], [], `${m}: not implemented yet`);
  }
});

test("backend code uses Web APIs only (runs on Cloudflare's runtime)", () => {
  for (const file of [...walk(join(ROOT, "backend")), ...walk(join(ROOT, "functions"))].filter((f) => f.endsWith(".js"))) {
    const src = readFileSync(file, "utf8");
    assert.ok(!/from\s+["']node:|require\(|process\.env/.test(src), relative(ROOT, file));
  }
});

test("migrations: versioned names, deny by default, no data, nothing granted to authenticated", () => {
  const dir = join(ROOT, "supabase/migrations");
  for (const name of readdirSync(dir)) {
    assert.match(name, /^\d{14}_[a-z0-9_]+\.sql$/);
    const sql = readFileSync(join(dir, name), "utf8").toLowerCase();
    assert.ok(!/grant[^;]*to\s+(public|authenticated)\b/.test(sql), `${name} grants to public/authenticated`);
    assert.ok(!/insert\s+into/.test(sql), `${name} inserts data`);
    assert.ok(!/service_role/.test(sql), `${name} mentions service_role`);
  }
  assert.ok(readFileSync(join(ROOT, "supabase/proposals/0001_modules_draft.sql"), "utf8").includes("NOT A MIGRATION"));
});

test("no secret in tracked files, local secrets ignored by git", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT }).toString().split("\0").filter(Boolean);
  const SECRET = /(sb_secret_[A-Za-z0-9_]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/;
  for (const file of tracked.filter((f) => /\.(js|mjs|json|toml|sql|md|py|html|example|txt)$/.test(f))) {
    if (!existsSync(join(ROOT, file))) continue;
    assert.ok(!SECRET.test(readFileSync(join(ROOT, file), "utf8")), file);
  }
  const ignored = execFileSync("git", ["check-ignore", ".dev.vars", ".env", ".env.production", ".wrangler/x"], { cwd: ROOT }).toString();
  for (const f of [".dev.vars", ".env", ".env.production", ".wrangler/x"]) assert.ok(ignored.includes(f), f);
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
