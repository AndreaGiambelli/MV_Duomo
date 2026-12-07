// Research Analytics V1 over real HTTP: wrangler pages dev (workerd), the
// local Hyperdrive binding to the real database as
// mv_research_analytics_backend. What the page's sendBeacon sends goes in,
// daily counters come out; nothing else is kept.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { localStatus, sql, dockerAvailable } from "./helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";
import { startWrangler, connectionEnv, cleanup } from "./wrangler-run.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const PASSWORDS = Object.fromEntries(Object.keys(MODULE_DATABASE).map((m) => [m, randomBytes(18).toString("base64url")]));
const VARS = { MV_ENV: "development", MV_FEATURES: "research_analytics" };
const switchTo = (enabled) =>
  sql(`set role mv_research_analytics_owner;
       insert into research_analytics.settings (singleton, environment, operations_enabled) values (true, 'development', ${enabled})
       on conflict (singleton) do update set environment = 'development', operations_enabled = ${enabled};
       reset role;`);
const counts = () =>
  sql("set role mv_research_analytics_owner; select coalesce(string_agg(name || '|' || key || '|' || n || '|' || seconds, ' ' order by name, key), '') from research_analytics.daily_counts; reset role;").out;
let w;

before(async () => {
  if (!status) return;
  for (const [m, { role }] of Object.entries(MODULE_DATABASE)) sql(`alter role ${role} password '${PASSWORDS[m]}';`);
  switchTo(true);
  sql("set role mv_research_analytics_owner; delete from research_analytics.daily_counts; reset role;");
  w = await startWrangler(VARS, connectionEnv(PASSWORDS));
});
after(async () => {
  if (w) await w.stop();
  if (status) {
    sql("set role mv_research_analytics_owner; delete from research_analytics.daily_counts; reset role;", { allowError: true });
    switchTo(false);
  }
  cleanup();
});

// as navigator.sendBeacon sends a string
const beacon = (body) =>
  fetch(`${w.base}/api/analytics/events`, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) }).then(async (r) => ({
    status: r.status,
    text: await r.text(),
    cookie: r.headers.get("set-cookie"),
  }));

test("WA1. two sendings of one visit become daily counters; nothing else is stored", { skip, timeout: 120000 }, async () => {
  const first = await beacon({
    v: "1.1",
    events: [
      { name: "page_view", props: { path: "/le-luci-in-duomo/", device: "phone", reduced_motion: false, referrer_host: "www.google.com", utm_source: "newsletter", utm_campaign: "mario-rossi" } },
      { name: "section_view", props: { section: "copertina" } },
      { name: "section_time", props: { section: "copertina", active_s: 12, visible_s: 30, bucket: "10-30s" } },
      { name: "poll_answer_select", props: {} },
      { name: "made_up", props: { x: 1 } },
    ],
  });
  assert.equal(first.status, 204, first.text);
  assert.equal(first.text, "");
  assert.equal(first.cookie, null);
  const second = await beacon({ v: "1.1", events: [{ name: "section_time", props: { section: "copertina", active_s: 5, visible_s: 5, bucket: "0-10s" } }] });
  assert.equal(second.status, 204);
  assert.equal(
    counts(),
    [
      "page_view||1|0", "page_view|device=phone|1|0", "page_view|path=/le-luci-in-duomo/|1|0", "page_view|reduced_motion=false|1|0",
      "page_view|referrer=google|1|0", "page_view|utm_campaign=other|1|0", "page_view|utm_source=newsletter|1|0",
      "poll_answer_select||1|0", "section_time|section=copertina|2|17", "section_view|section=copertina|1|0",
    ].join(" ")
  );
  // the whole module: one table of counters and its settings, nothing else
  assert.equal(sql("select string_agg(c.relname, ',' order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'research_analytics' and c.relkind = 'r';").out, "daily_counts,settings");
});

test("WA2. the switch off with the server running: 503, nothing added", { skip, timeout: 120000 }, async () => {
  const before = counts();
  switchTo(false);
  try {
    const r = await beacon({ v: "1.1", events: [{ name: "poll_submit", props: {} }] });
    assert.equal(r.status, 503);
    assert.equal(counts(), before);
  } finally {
    switchTo(true);
  }
});
