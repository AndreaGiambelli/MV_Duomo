// The poll's mode is a build setting (MV_POLL_MODE, scripts/build.py), and
// the production build can't turn it on. The staging configuration in
// wrangler.toml builds on Cloudflare Pages only from duomo-2026. Builds a
// copy of the repository under each combination Cloudflare Pages could run
// it with.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, cpSync, rmSync, writeFileSync, existsSync } from "node:fs";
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

// wrangler.toml as committed (the staging configuration in Preview), and as
// a branch without it has it (lab-facciata: no binding, MV_ENV=preview)
const STAGING_TOML = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
const PLAIN_TOML = STAGING_TOML.replace(
  /\[env\.preview\][\s\S]*?(?=\n# Production)/,
  '[env.preview]\nhyperdrive = []\n\n[env.preview.vars]\nMV_ENV = "preview"\n\n'
);

// a build with exactly these variables (none inherited from this shell)
function build(vars, { toml = STAGING_TOML } = {}) {
  writeFileSync(join(copy, "wrangler.toml"), toml);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...vars };
  const r = spawnSync("python3", ["scripts/build.py"], { cwd: copy, env, encoding: "utf8" });
  const config = r.status === 0 ? readFileSync(join(copy, "dist/le-luci-in-duomo/js/participation-config.js"), "utf8") : null;
  const version = r.status === 0 ? /data-asset-version="([0-9a-f]+)"/.exec(readFileSync(join(copy, "dist/le-luci-in-duomo/index.html"), "utf8"))[1] : null;
  return { status: r.status, out: r.stdout + r.stderr, mode: config && /^ {2}mode: "(\w+)"/m.exec(config)[1], version };
}

test("no setting: the configuration as committed ('auto': demo locally, disabled online)", () => {
  for (const [vars, toml] of [
    [{}, STAGING_TOML],
    [{ CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" }, STAGING_TOML],
    [{ CF_PAGES: "1", CF_PAGES_BRANCH: "production" }, PLAIN_TOML],
  ]) {
    const b = build(vars, { toml });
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

test("only duomo-2026 can build the live poll on Pages: not production, lab-facciata or any other branch", () => {
  for (const vars of [
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "production" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "lab-facciata" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "master" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026-test" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "feature/from-duomo-2026" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "Duomo-2026" },
    { MV_POLL_MODE: "live", CF_PAGES: "1" },
    { MV_POLL_MODE: "live", CF_PAGES: "1", CF_PAGES_BRANCH: "" },
    { MV_POLL_MODE: "demo" },
    { MV_POLL_MODE: "LIVE" },
  ]) {
    // without the staging configuration, so that the refusal is the poll mode's
    const b = build(vars, { toml: PLAIN_TOML });
    assert.notEqual(b.status, 0, JSON.stringify(vars));
    assert.match(b.out, /MV_POLL_MODE/);
  }
});

test("the committed configuration never says live, and no URL parameter can", () => {
  assert.match(readFileSync(join(ROOT, "js/participation-config.js"), "utf8"), /^ {2}mode: "auto",$/m);
  const service = readFileSync(join(ROOT, "js/participation-service.js"), "utf8");
  assert.ok(!/params\.get\("poll"\)/.test(service), "no ?poll= parameter");
});

// ---------------------------------------- the staging configuration's branch
test("the staging configuration builds on Pages only from duomo-2026", () => {
  assert.ok(PLAIN_TOML !== STAGING_TOML && /MV_ENV = "preview"/.test(PLAIN_TOML), "the plain variant was made");
  const ok = build({ CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" });
  assert.equal(ok.status, 0, ok.out);
  for (const branch of ["lab-facciata", "duomo-2026-test", "feature/from-duomo-2026", "Duomo-2026", "duomo-2026 ", "production", "master", ""]) {
    rmSync(join(copy, "dist"), { recursive: true, force: true });
    const b = build({ CF_PAGES: "1", CF_PAGES_BRANCH: branch });
    assert.notEqual(b.status, 0, `branch ${JSON.stringify(branch)}`);
    assert.match(b.out, /staging configuration .* only be deployed from duomo-2026/);
    // refused before anything is built: no site, no asset version
    assert.equal(existsSync(join(copy, "dist")), false, `branch ${JSON.stringify(branch)}: nothing built`);
  }
  // CF_PAGES set without a branch at all
  const none = build({ CF_PAGES: "1" });
  assert.notEqual(none.status, 0);
});

test("branches without the staging configuration build as before (lab-facciata, production)", () => {
  for (const branch of ["lab-facciata", "production", "anything"]) {
    const b = build({ CF_PAGES: "1", CF_PAGES_BRANCH: branch }, { toml: PLAIN_TOML });
    assert.equal(b.status, 0, `${branch}: ${b.out}`);
  }
});

test("local builds (no CF_PAGES): the guard does not apply", () => {
  const b = build({});
  assert.equal(b.status, 0, b.out);
});

test("what counts as the staging configuration", () => {
  const variants = [
    ['MV_ENV = "staging" alone', PLAIN_TOML.replace('MV_ENV = "preview"', 'MV_ENV = "staging"')],
    ["a real id at the top level", PLAIN_TOML.replace('id = "00000000000000000000000000000001"', 'id = "efc349d680624a40a7ea451c03789e20"')],
    ["a real id in [env.preview], with a comment", PLAIN_TOML.replace('[env.preview]\nhyperdrive = []', '[env.preview]\n[[env.preview.hyperdrive]]\nbinding = "HYPERDRIVE_PARTICIPATION"\nid = "efc349d680624a40a7ea451c03789e20" # staging')],
  ];
  for (const [what, toml] of variants) {
    assert.notEqual(toml, PLAIN_TOML, what);
    const b = build({ CF_PAGES: "1", CF_PAGES_BRANCH: "lab-facciata" }, { toml });
    assert.notEqual(b.status, 0, what);
  }
  // a commented-out binding does not count
  const commented = PLAIN_TOML.replace("[env.preview]\nhyperdrive = []", '[env.preview]\nhyperdrive = []\n# id = "efc349d680624a40a7ea451c03789e20"');
  assert.notEqual(commented, PLAIN_TOML);
  assert.equal(build({ CF_PAGES: "1", CF_PAGES_BRANCH: "lab-facciata" }, { toml: commented }).status, 0);
});

test("the committed wrangler.toml asks for the live page only in Preview, and the staging build honours it", () => {
  // what Pages would pass to the build if it exposes the file's variables
  const live = /^MV_POLL_MODE = "(\w+)"$/m.exec(STAGING_TOML.slice(STAGING_TOML.indexOf("[env.preview.vars]"), STAGING_TOML.indexOf("[env.production]")));
  assert.ok(live && live[1] === "live");
  const b = build({ CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026", MV_POLL_MODE: live[1] });
  assert.equal(b.status, 0, b.out);
  assert.equal(b.mode, "live");
  assert.match(b.out, /poll: live \(real API\)/, "the line to look for in Cloudflare's build log");
  // and if Pages does not pass it: the page stays off (auto), nothing breaks
  const none = build({ CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" });
  assert.equal(none.status, 0, none.out);
  assert.equal(none.mode, "auto");
  assert.ok(!/poll: live/.test(none.out));
});

// ---------------------------------------- Research Analytics' mode
const analyticsMode = () => /^ {2}mode: "(\w+)"/m.exec(readFileSync(join(copy, "dist/le-luci-in-duomo/js/analytics-config.js"), "utf8"))[1];

test("MV_ANALYTICS_MODE=server: written into analytics-config.js locally and on duomo-2026, with its own asset version", () => {
  const plain = build({});
  assert.equal(analyticsMode(), "auto");
  for (const vars of [{ MV_ANALYTICS_MODE: "server" }, { MV_ANALYTICS_MODE: "server", CF_PAGES: "1", CF_PAGES_BRANCH: "duomo-2026" }]) {
    const b = build(vars);
    assert.equal(b.status, 0, b.out);
    assert.equal(analyticsMode(), "server");
    assert.equal(b.mode, "auto", "the poll's mode is independent");
    assert.notEqual(b.version, plain.version, "browsers must not keep the other build's files");
  }
});

test("only duomo-2026 can build analytics 'server' on Pages; unknown values refused", () => {
  for (const vars of [
    { MV_ANALYTICS_MODE: "server", CF_PAGES: "1", CF_PAGES_BRANCH: "production" },
    { MV_ANALYTICS_MODE: "server", CF_PAGES: "1", CF_PAGES_BRANCH: "lab-facciata" },
    { MV_ANALYTICS_MODE: "server", CF_PAGES: "1" },
    { MV_ANALYTICS_MODE: "dev" },
    { MV_ANALYTICS_MODE: "SERVER" },
  ]) {
    const b = build(vars, { toml: PLAIN_TOML });
    assert.notEqual(b.status, 0, JSON.stringify(vars));
    assert.match(b.out, /MV_ANALYTICS_MODE/);
  }
});

test("the committed analytics configuration says auto, and only the build can say server", () => {
  assert.match(readFileSync(join(ROOT, "js/analytics-config.js"), "utf8"), /^ {2}mode: "auto",$/m);
  const core = readFileSync(join(ROOT, "js/analytics.js"), "utf8");
  // the URL may force only dev or off, and only locally
  assert.match(core, /if \(forced === "dev" \|\| forced === "off"\) return forced;/);
  assert.match(core, /return mode === "server" \? "server" : "off";/);
});
