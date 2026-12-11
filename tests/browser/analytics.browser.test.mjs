// Research Analytics V1 in a real browser (Chrome via Playwright, from
// render/), on the real article built with MV_ANALYTICS_MODE=server, against
// the real local backend (wrangler pages dev, local Hyperdrive binding,
// local Supabase): at most two sendings per visit, only when the page is
// hidden or left, no cookie, no storage, nothing while reading.
//
//   npm run db:start && npm run test:browser

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { chromium } from "../../render/node_modules/playwright/index.mjs";
import { ROOT, localStatus, sql, dockerAvailable } from "../local/helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";
import { startWrangler, connectionEnv, cleanup } from "../local/wrangler-run.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const PASSWORDS = Object.fromEntries(Object.keys(MODULE_DATABASE).map((m) => [m, randomBytes(18).toString("base64url")]));
const VARS = { MV_ENV: "development", MV_FEATURES: "research_analytics" };
const counters = () =>
  sql("set role mv_research_analytics_owner; select coalesce(string_agg(name || '|' || key || '|' || n, ' ' order by name, key), '') from research_analytics.daily_counts; reset role;").out;
const clear = () => sql("set role mv_research_analytics_owner; delete from research_analytics.daily_counts; reset role;", { allowError: true });
let w, browser, site;

before(async () => {
  if (!status) return;
  for (const [m, { role }] of Object.entries(MODULE_DATABASE)) sql(`alter role ${role} password '${PASSWORDS[m]}';`);
  sql(`set role mv_research_analytics_owner;
       insert into research_analytics.settings (singleton, environment, operations_enabled) values (true, 'development', true)
       on conflict (singleton) do update set environment = 'development', operations_enabled = true;
       reset role;`);
  clear();
  const built = spawnSync("python3", ["scripts/build.py"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MV_POLL_MODE: "", MV_ANALYTICS_MODE: "server" } });
  assert.equal(built.status, 0, built.stderr);
  site = mkdtempSync(join(tmpdir(), "mv-analytics-site-"));
  cpSync(join(ROOT, "dist"), site, { recursive: true });
  // dist/ back as committed, for whoever builds next
  assert.equal(spawnSync("python3", ["scripts/build.py"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MV_POLL_MODE: "", MV_ANALYTICS_MODE: "" } }).status, 0);
  w = await startWrangler(VARS, connectionEnv(PASSWORDS), { siteDir: site });
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
});
after(async () => {
  if (browser) await browser.close();
  if (w) await w.stop();
  if (status) {
    clear();
    sql("set role mv_research_analytics_owner; update research_analytics.settings set operations_enabled = false; reset role;", { allowError: true });
  }
  if (site) rmSync(site, { recursive: true, force: true });
  cleanup();
});

async function open(query = "") {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  const beacons = [];
  const others = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === "/api/analytics/events") beacons.push({ type: r.headers()["content-type"], body: JSON.parse(r.postData()) });
    else if (url.hostname !== "127.0.0.1") others.push(r.url());
  });
  await page.goto(`${w.base}/le-luci-in-duomo/${query}`, { waitUntil: "load" });
  return { context, page, errors, beacons, others };
}
// what a switch to another tab does: the page becomes hidden
const hide = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
const show = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });

test("BA1. a visit: nothing sent while reading; at most two sendings, when hidden; daily counters in the database; no cookie, no storage", { skip, timeout: 180000 }, async () => {
  clear();
  const { context, page, errors, beacons, others } = await open();
  try {
    assert.equal(await page.evaluate(() => window.LuciAnalytics.mode), "server");
    // reading: the cover and the introduction reached, nothing sent
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.querySelector('[data-analytics-section="introduzione"]').scrollIntoView({ block: "start" }));
    await page.waitForTimeout(2500);
    assert.equal(beacons.length, 0, "nothing while reading");

    await hide(page); // first sending
    await page.waitForTimeout(500);
    await show(page);
    await page.evaluate(() => document.querySelector('[data-analytics-section="poesia"]').scrollIntoView({ block: "start" }));
    await page.waitForTimeout(2500);
    await hide(page); // second
    await page.waitForTimeout(500);
    await show(page);
    await page.evaluate(() => document.querySelector('[data-analytics-section="facciata"]').scrollIntoView({ block: "start" }));
    await page.waitForTimeout(2500);
    await hide(page); // a third: nothing more
    await page.waitForTimeout(1000);

    assert.equal(beacons.length, 2, JSON.stringify(beacons.map((b) => b.body.events.length)));
    for (const b of beacons) {
      assert.match(b.type, /^text\/plain/);
      assert.equal(b.body.v, "1.1");
      assert.deepEqual(Object.keys(b.body).sort(), ["events", "v"]);
    }
    const first = beacons[0].body.events.map((e) => e.name);
    assert.ok(first.includes("page_view") && first.includes("section_view") && first.includes("section_time"), first.join(","));
    assert.ok(!beacons[1].body.events.some((e) => e.name === "page_view"), "the second carries only what is new");
    // nothing sent twice: no event of the first sending is in the second
    // (section_time pieces are new pieces, never the same seconds again)
    const sentFirst = new Set(beacons[0].body.events.map((e) => JSON.stringify(e)));
    for (const e of beacons[1].body.events) {
      if (e.name !== "section_time") assert.ok(!sentFirst.has(JSON.stringify(e)), `resent: ${JSON.stringify(e)}`);
    }
    const sectionViews = [...beacons[0].body.events, ...beacons[1].body.events].filter((e) => e.name === "section_view").map((e) => e.props.section);
    assert.equal(new Set(sectionViews).size, sectionViews.length, "each section reached once per visit, whatever the sendings");

    // the counters: one visit, the sections reached, active seconds summed
    await page.waitForTimeout(500);
    const c = counters();
    assert.match(c, /(^| )page_view\|\|1( |$)/);
    assert.match(c, /page_view\|device=desktop\|1/);
    assert.match(c, /page_view\|referrer=none\|1/);
    assert.match(c, /section_view\|section=copertina\|1/);
    assert.match(c, /section_view\|section=poesia\|1/);
    assert.ok(!/section=facciata/.test(c), "after the second sending, nothing more");
    const sent = [...beacons[0].body.events, ...beacons[1].body.events].filter((e) => e.name === "section_view").length;
    const counted = sql("set role mv_research_analytics_owner; select coalesce(sum(n), 0) from research_analytics.daily_counts where name = 'section_view'; reset role;").out;
    assert.equal(Number(counted), sent, "the database counts exactly what was sent, once");

    assert.deepEqual(await context.cookies(), [], "no cookie");
    assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage).length, Object.keys(sessionStorage).length]), [0, 0]);
    assert.deepEqual(await page.evaluate(() => window.LuciAnalytics.log.length), 0, "no event log kept outside development mode");
    assert.deepEqual(others, [], "no request outside this machine");
    assert.deepEqual(errors, [], "no script error");
  } finally {
    await context.close();
    clear();
  }
});

test("BA2. leaving the page sends once; ?analytics=off (local only) sends nothing", { skip, timeout: 120000 }, async () => {
  clear();
  const visit = await open();
  await visit.page.waitForTimeout(1500);
  const sent = visit.page.waitForRequest((r) => r.url().endsWith("/api/analytics/events"));
  await visit.page.goto("about:blank"); // pagehide
  await sent;
  assert.equal(visit.beacons.length, 1);
  await visit.context.close();

  const off = await open("?analytics=off");
  await off.page.waitForTimeout(1500);
  await hide(off.page);
  await off.page.waitForTimeout(500);
  await off.page.goto("about:blank");
  await off.page.waitForTimeout(500);
  assert.equal(off.beacons.length, 0);
  await off.context.close();
  clear();
});

test("BA3. B16, page and server together: an invalid optional property is left out by the page and the visit still counts; chatgpt.com counts as chatgpt", { skip, timeout: 120000 }, async () => {
  clear();
  const { context, page, errors, beacons } = await open("?utm_source=chatgpt.com&utm_campaign=launch");
  try {
    // a page_view as a page with an odd referrer would make it (an IPv6 host
    // fails the host check): the page drops the property, not the event
    const pathname = await page.evaluate(() => {
      window.LuciAnalytics.track("page_view", { path: location.pathname, device: "phone", reduced_motion: false, referrer_host: "[::1]", utm_source: "a@b.it" });
      return location.pathname;
    });
    await hide(page);
    await page.waitForTimeout(800);
    assert.equal(beacons.length, 1);
    const views = beacons[0].body.events.filter((e) => e.name === "page_view").map((e) => e.props);
    assert.equal(views.length, 2, JSON.stringify(views));
    assert.equal(views[0].utm_source, "chatgpt.com", "the page sends the cleaned tag; the server labels it");
    assert.deepEqual(views[1], { path: pathname, device: "phone", reduced_motion: false }, "invalid optional properties left out, nothing else");

    const c = counters();
    assert.match(c, /(^| )page_view\|\|2( |$)/, c);
    assert.match(c, /page_view\|utm_source=chatgpt\|1/);
    assert.match(c, /page_view\|utm_campaign=launch\|1/);
    assert.match(c, /page_view\|device=phone\|1/);
    assert.ok(!/@|::1|chatgpt\.com/.test(c), "no invalid value kept");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    clear();
  }
});
