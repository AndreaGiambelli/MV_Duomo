// The poll's mode is a build setting (MV_POLL_MODE, scripts/build.py), and
// the production build can't turn it on. Builds a copy of the repository
// under each combination Cloudflare Pages could run it with.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const ROOT = new URL("../..", import.meta.url).pathname;
const SKIP = new Set([".git", "dist", "node_modules", "render", "devtools", ".tools", "supabase", "tests", "docs", "fonti", "backend", "functions"]);
let copy;

before(() => {
  copy = mkdtempSync(join(tmpdir(), "mv-buildmode-"));
  for (const entry of readdirSync(ROOT)) if (!SKIP.has(entry)) cpSync(join(ROOT, entry), join(copy, entry), { recursive: true });
});
after(() => rmSync(copy, { recursive: true, force: true }));

// a build with exactly these variables (none inherited from this shell)
function build(vars) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...vars };
  const r = spawnSync("python3", ["scripts/build.py"], { cwd: copy, env, encoding: "utf8" });
  const config = r.status === 0 ? readFileSync(join(copy, "dist/le-luci-in-duomo/js/participation-config.js"), "utf8") : null;
  const version = r.status === 0 ? /data-asset-version="([0-9a-f]+)"/.exec(readFileSync(join(copy, "dist/le-luci-in-duomo/index.html"), "utf8"))[1] : null;
  return { status: r.status, out: r.stdout + r.stderr, mode: config && /^ {2}mode: "(\w+)"/m.exec(config)[1], version };
}

test("no setting: the configuration as committed ('auto': demo locally, disabled online)", () => {
  for (const vars of [{}, { CF_PAGES: "1", CF_PAGES_BRANCH: "production" }, { CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" }]) {
    const b = build(vars);
    assert.equal(b.status, 0, b.out);
    assert.equal(b.mode, "auto", JSON.stringify(vars));
  }
});

test("MV_POLL_MODE=live: live locally and on a preview branch, with its own asset version", () => {
  const plain = build({});
  for (const vars of [{ MV_POLL_MODE: "live" }, { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" }]) {
    const b = build(vars);
    assert.equal(b.status, 0, b.out);
    assert.equal(b.mode, "live");
    assert.notEqual(b.version, plain.version, "browsers must not keep the other build's files");
  }
});

test("the production build can't turn the poll live, nor can an unknown branch or value", () => {
  for (const vars of [
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "production" },
    { MV_POLL_MODE: "live", CF_PAGES: "1" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "" },
    { MV_POLL_MODE: "demo" },
    { MV_POLL_MODE: "LIVE" },
  ]) {
    const b = build(vars);
    assert.notEqual(b.status, 0, JSON.stringify(vars));
    assert.match(b.out, /MV_POLL_MODE/);
  }
});

test("the committed configuration never says live, and no URL parameter can", () => {
  assert.match(readFileSync(join(ROOT, "js/participation-config.js"), "utf8"), /^ {2}mode: "auto",$/m);
  const service = readFileSync(join(ROOT, "js/participation-service.js"), "utf8");
  assert.ok(!/params\.get\("poll"\)/.test(service), "no ?poll= parameter");
});
