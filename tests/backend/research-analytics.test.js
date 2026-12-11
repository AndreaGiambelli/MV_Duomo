// Research Analytics V1 without a database: the server's taxonomy against
// the page's (value by value), how a batch is folded into daily-counter
// rows, where visits come from, and the route through the real middleware
// with a stand-in database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { onRequest as middleware } from "../../functions/api/_middleware.js";
import { handleAnalytics, fold, MAX_EVENTS } from "../../backend/modules/research-analytics/routes.js";
import { EVENTS, OPTIONAL, TAXONOMY_VERSION, cleanEvent } from "../../backend/modules/research-analytics/taxonomy.js";
import { referrerLabel, utmValue, REFERRER_LABELS, REFERRER_RULES, UTM_ALLOWED, UTM_ALIASES } from "../../backend/modules/research-analytics/sources.js";
import { hyperdriveBinding } from "./helpers.js";

const HOST = "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local";
const BINDING = hyperdriveBinding({ connectionString: `postgresql://mv_research_analytics_backend:dev-pw@${HOST}:5432/postgres`, host: HOST, user: "mv_research_analytics_backend", database: "postgres" });
const PAGE_FILE = new URL("../../js/analytics.js", import.meta.url);

// the page's js/analytics.js, run as a published page (mode off: nothing listens)
function pageTaxonomy() {
  const window = { ANALYTICS_CONFIG: { mode: "auto" }, LuciEnv: { local: false, params: new URLSearchParams() } };
  const sandbox = { window, location: { search: "", pathname: "/", hostname: "example.org" }, performance: { now: () => 0 }, URLSearchParams, console };
  vm.runInNewContext(readFileSync(PAGE_FILE, "utf8"), sandbox);
  return window.LuciAnalytics;
}

// ------------------------------------------------------------ taxonomy
test("RA1. the server's taxonomy is the page's: same version, events, properties, optional ones and allowed values", () => {
  const page = pageTaxonomy();
  assert.equal(page.mode, "off");
  assert.equal(page.version, TAXONOMY_VERSION);
  assert.deepEqual(Object.keys(page.EVENTS).sort(), Object.keys(EVENTS).sort());
  const source = readFileSync(PAGE_FILE, "utf8");
  // every value either file mentions, plus edge cases
  const literals = [...new Set([...source.matchAll(/"([^"\n]{0,60})"/g)].map((m) => m[1]))];
  const values = [
    ...literals, "", "A", "a", "a".repeat(48), "a".repeat(49), "/x", "/Le_Luci/", "/a b", "x@y.it", "http://x", "a/b", "-a", "a.b-c",
    "www.google.com", "UPPER.com", "a".repeat(81), "newsletter", "x+y", "_a", "0", "1", "2-5",
    1944, 1945, 1970, 1999, 2000, 0, -1, 1.5, 25, 50, 75, 100, 86400, 86401, true, false, null, undefined, {}, [],
  ];
  for (const name of Object.keys(EVENTS)) {
    assert.deepEqual(Object.keys(page.EVENTS[name]).sort(), Object.keys(EVENTS[name]).sort(), name);
    for (const prop of Object.keys(EVENTS[name])) {
      for (const value of values) {
        assert.equal(EVENTS[name][prop](value), page.EVENTS[name][prop](value), `${name}.${prop} on ${JSON.stringify(value)}`);
      }
    }
  }
  const optional = /const OPTIONAL = new Set\(\[([\s\S]*?)\]\)/.exec(source)[1];
  assert.deepEqual([...optional.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), [...OPTIONAL].sort());
});

test("RA2. an event the page would not send is dropped: unknown name or property, missing or invalid value", () => {
  assert.deepEqual(cleanEvent({ name: "section_view", props: { section: "poesia" } }), { name: "section_view", props: { section: "poesia" } });
  assert.deepEqual(cleanEvent({ name: "poll_submit" }), { name: "poll_submit", props: {} });
  assert.deepEqual(cleanEvent({ name: "page_view", props: { path: "/", device: "phone", reduced_motion: false } }).props, { path: "/", device: "phone", reduced_motion: false });
  for (const bad of [
    null, 1, "x", [], {},
    { name: "unknown" },
    { name: "toString" },
    { name: "__proto__", props: {} },
    { name: "section_view", props: {} },
    { name: "section_view", props: { section: "Poesia" } },
    { name: "section_view", props: { section: "poesia", extra: 1 } },
    { name: "section_view", props: { section: "poesia", constructor: 1 } },
    { name: "poll_result", props: { outcome: "ok", answer: "no" } },
    { name: "year_select", props: { year: 2001, control: "dock" } },
    { name: "contrib_submit", props: { path: "materiale", mode: "caricamento", files: 2 } },
    { name: "contrib_submit", props: { path: "materiale", mode: "caricamento", files: "2-5" } }, // 1.0 bands, gone in 1.1
    { name: "contrib_file", props: { outcome: "ok", name: "foto.jpg" } },
    { name: "contrib_file", props: { outcome: "rejected" } },
    { name: "contrib_file", props: {} },
    { name: "page_view", props: { path: "/Le Luci", device: "phone", reduced_motion: false } }, // a required property invalid
    { name: "page_view", props: { path: "/", device: "phone", reduced_motion: false, email: "x" } },
    { name: "section_view", props: [] },
  ]) {
    assert.equal(cleanEvent(bad), null, JSON.stringify(bad));
  }
});

test("RA2c. an optional property with an invalid value is left out: the event still counts, the value is never kept", () => {
  const base = { path: "/le-luci-in-duomo/", device: "phone", reduced_motion: false };
  for (const [key, value] of [
    ["referrer_host", "[::1]"], ["referrer_host", "x".repeat(81)], ["referrer_host", 42],
    ["utm_source", "mario@rossi.it"], ["utm_medium", "Social Media"], ["utm_campaign", "x".repeat(41)], ["utm_term", true],
  ]) {
    const clean = cleanEvent({ name: "page_view", props: { ...base, [key]: value } });
    assert.deepEqual(clean, { name: "page_view", props: base }, `${key}=${String(value).slice(0, 20)}`);
  }
  // the valid optional properties stay; the invalid one alone goes
  assert.deepEqual(cleanEvent({ name: "page_view", props: { ...base, referrer_host: "l.instagram.com", utm_source: "a@b.it", utm_medium: "social" } }).props, { ...base, referrer_host: "l.instagram.com", utm_medium: "social" });
  // counted as a visit, with referrer=none and no utm row
  const keys = fold([cleanEvent({ name: "page_view", props: { ...base, referrer_host: "[::1]", utm_source: "a@b.it" } })]).map((r) => r.key).sort();
  assert.deepEqual(keys, ["", "device=phone", "path=/le-luci-in-duomo/", "reduced_motion=false", "referrer=none"]);
  // required properties and unknown properties still drop the whole event
  assert.equal(cleanEvent({ name: "page_view", props: { ...base, device: "watch" } }), null);
  assert.equal(cleanEvent({ name: "page_view", props: { ...base, email: "x" } }), null);
  assert.equal(cleanEvent({ name: "section_time", props: { section: "poesia", active_s: 90000, visible_s: 1, bucket: "0-10s" } }), null);
});

// ------------------------------------------------------------ folding
test("RA2b. taxonomy 1.1: 23 events (22 of 1.0 + contrib_file); contrib_file carries only a closed outcome; contrib_submit.files is 0 to 3", () => {
  assert.equal(TAXONOMY_VERSION, "1.1");
  assert.equal(Object.keys(EVENTS).length, 23);
  assert.deepEqual(Object.keys(EVENTS.contrib_file), ["outcome"]);
  for (const outcome of ["ok", "unsupported", "too_large", "network", "other"]) {
    assert.deepEqual(cleanEvent({ name: "contrib_file", props: { outcome } }), { name: "contrib_file", props: { outcome } });
  }
  for (const files of ["0", "1", "2", "3"]) assert.ok(cleanEvent({ name: "contrib_submit", props: { path: "materiale", mode: "caricamento", files } }));
  for (const files of ["4", "2-5", "6-10", 1]) assert.equal(cleanEvent({ name: "contrib_submit", props: { path: "materiale", mode: "caricamento", files } }), null);
  assert.deepEqual(fold([{ name: "contrib_file", props: { outcome: "too_large" } }, { name: "contrib_file", props: { outcome: "too_large" } }]), [{ name: "contrib_file", key: "outcome=too_large", n: 2, seconds: 0 }]);
});

test("RA3. folding: one row per event and key; properties sorted; section_time sums active seconds only", () => {
  const rows = fold([
    { name: "section_view", props: { section: "poesia" } },
    { name: "section_view", props: { section: "poesia" } },
    { name: "section_view", props: { section: "facciata" } },
    { name: "contrib_result", props: { path: "materiale", outcome: "ok" } },
    { name: "sign_inspect", props: { view: "catalog", sign: "cinzano" } },
    { name: "section_time", props: { section: "poesia", active_s: 30, visible_s: 90, bucket: "30-60s" } },
    { name: "section_time", props: { section: "poesia", active_s: 12, visible_s: 12, bucket: "10-30s" } },
    { name: "poll_submit", props: {} },
  ]);
  const byKey = Object.fromEntries(rows.map((r) => [`${r.name}|${r.key}`, [r.n, r.seconds]]));
  assert.deepEqual(byKey, {
    "section_view|section=poesia": [2, 0],
    "section_view|section=facciata": [1, 0],
    "contrib_result|outcome=ok;path=materiale": [1, 0],
    "sign_inspect|sign=cinzano;view=catalog": [1, 0],
    "section_time|section=poesia": [2, 42],
    "poll_submit|": [1, 0],
  });
});

test("RA4. page_view: counted once as a whole and once per property, never crossed; sources reduced to listed values", () => {
  const rows = fold([
    { name: "page_view", props: { path: "/Le-Luci-in-Duomo/", device: "phone", reduced_motion: false, referrer_host: "l.instagram.com", utm_source: "instagram", utm_medium: "social", utm_campaign: "lancio-2027", utm_term: "mario" } },
    { name: "page_view", props: { path: "/le-luci-in-duomo/", device: "desktop", reduced_motion: true } },
  ]);
  const keys = Object.fromEntries(rows.map((r) => [r.key, r.n]));
  assert.deepEqual(keys, {
    "": 2,
    "path=/le-luci-in-duomo/": 2,
    "device=phone": 1,
    "device=desktop": 1,
    "reduced_motion=false": 1,
    "reduced_motion=true": 1,
    "referrer=instagram": 1,
    "referrer=none": 1,
    "utm_source=instagram": 1,
    "utm_medium=social": 1,
    "utm_campaign=other": 1,
    "utm_term=other": 1,
  });
  assert.ok(rows.every((r) => r.name === "page_view" && !r.key.includes(";")), "no key crosses two properties");
});

test("RA5. referrers: known sites by label (subdomains included), everything else 'other', no referrer 'none'", () => {
  for (const [host, label] of [
    ["www.google.com", "google"], ["google.it", "google"], ["l.facebook.com", "facebook"], ["lm.facebook.com", "facebook"],
    ["t.co", "x"], ["it.m.wikipedia.org", "wikipedia"], ["www.milanovisibile.com", "milanovisibile"], ["lnkd.in", "linkedin"],
    ["notgoogle.com", "other"], ["google.com.evil.example", "other"], ["mario-rossi.it", "other"], [null, "none"], [undefined, "none"],
  ]) {
    assert.equal(referrerLabel(host), label, String(host));
  }
  assert.ok(REFERRER_LABELS.includes("other"));
  assert.equal(utmValue("utm_source", "newsletter"), "newsletter");
  assert.equal(utmValue("utm_source", "mario.rossi"), "other");
  assert.equal(utmValue("utm_campaign", "anything"), "other");
});

test("RA5b. B16 sources: specific labels before generic ones (order enforced), the new labels, the UTM lists and the chatgpt.com alias", () => {
  // no domain can be caught by an earlier label (equal, or one of its subdomains)
  for (let i = 0; i < REFERRER_RULES.length; i++) {
    for (let j = i + 1; j < REFERRER_RULES.length; j++) {
      for (const later of REFERRER_RULES[j][1]) {
        for (const earlier of REFERRER_RULES[i][1]) {
          assert.ok(later !== earlier && !later.endsWith("." + earlier), `${REFERRER_RULES[j][0]} (${later}) is caught by ${REFERRER_RULES[i][0]} (${earlier})`);
        }
      }
    }
  }
  const labels = REFERRER_RULES.map(([label]) => label);
  assert.equal(new Set(labels).size, labels.length, "each label once");
  for (const label of labels) assert.match(label, /^[a-z0-9_]{1,30}$/);
  for (const [host, label] of [
    ["mail.google.com", "gmail"], ["news.google.com", "google_news"], ["gemini.google.com", "gemini"], ["www.google.com", "google"],
    ["copilot.microsoft.com", "copilot"], ["copilot.cloud.microsoft", "copilot"], ["www.bing.com", "bing"], ["search.brave.com", "brave"], ["brave.com", "other"],
    ["outlook.live.com", "outlook"], ["nam12.safelinks.protection.outlook.com", "outlook"], ["outlook.office.com", "outlook"],
    ["milanovisibile.substack.com", "substack"], ["flipboard.com", "flipboard"], ["flip.it", "flipboard"],
    ["www.corriere.it", "corriere"], ["milano.corriere.it", "corriere"], ["milano.repubblica.it", "repubblica"], ["www.ilpost.it", "ilpost"],
    ["www.ilsole24ore.com", "sole24ore"], ["www.ansa.it", "ansa"], ["www.domusweb.it", "domus"], ["www.abitare.it", "abitare"],
    ["www.artribune.com", "artribune"], ["zero.eu", "zero"], ["blog.urbanfile.org", "urbanfile"], ["www.yesmilano.it", "yesmilano"],
    ["www.comune.milano.it", "comune_milano"], ["www.polimi.it", "polimi"], ["www.milanovisibile.com", "milanovisibile"],
    ["corriere.it.evil.example", "other"], ["notcorriere.it", "other"],
  ]) {
    assert.equal(referrerLabel(host), label, host);
  }
  assert.deepEqual([...UTM_ALLOWED.utm_source].sort(), [
    "newsletter", "email", "instagram", "facebook", "linkedin", "x", "threads", "bluesky", "whatsapp", "telegram", "qr", "milanovisibile",
    "chatgpt", "perplexity", "claude", "gemini", "copilot", "google", "bing", "reddit", "youtube", "tiktok", "pinterest", "mastodon", "substack",
    "stampa", "corriere", "repubblica", "ilpost", "event", "partner",
  ].sort());
  assert.deepEqual([...UTM_ALLOWED.utm_medium].sort(), ["social", "email", "newsletter", "qr", "print", "referral", "organic", "ai", "press", "event", "messaging", "cpc"].sort());
  assert.deepEqual([...UTM_ALLOWED.utm_campaign], ["launch"]);
  assert.deepEqual([...UTM_ALLOWED.utm_content], []);
  assert.deepEqual([...UTM_ALLOWED.utm_term], []);
  // the alias: only its label is kept
  assert.equal(utmValue("utm_source", "chatgpt.com"), "chatgpt");
  assert.equal(utmValue("utm_source", "chatgpt"), "chatgpt");
  assert.equal(utmValue("utm_medium", "chatgpt.com"), "other", "aliases belong to their parameter");
  for (const odd of ["__proto__", "constructor", "toString", "hasOwnProperty"]) assert.equal(utmValue("utm_source", odd), "other", odd);
  for (const [key, map] of Object.entries(UTM_ALIASES)) for (const label of Object.values(map)) assert.ok(UTM_ALLOWED[key].includes(label));
  // every value the lists allow fits the database's key pattern
  for (const [key, values] of Object.entries(UTM_ALLOWED)) for (const v of values) assert.match(`${key}=${v}`, /^[a-z0-9_=;./+-]{1,200}$/);
  // folded: chatgpt.com from the link becomes utm_source=chatgpt; launch is its own value
  const keys = fold([cleanEvent({ name: "page_view", props: { path: "/", device: "phone", reduced_motion: false, utm_source: "chatgpt.com", utm_campaign: "launch", utm_medium: "ai" } })]).map((r) => r.key);
  assert.ok(keys.includes("utm_source=chatgpt") && keys.includes("utm_campaign=launch") && keys.includes("utm_medium=ai"), keys.join(","));
});

test("RA6. every key the server can build fits the database's pattern", () => {
  const DB_KEY = /^[a-z0-9_=;./+-]*$/;
  const samples = [
    { name: "page_view", props: { path: "/Le_Luci-in.Duomo/x", device: "tablet", reduced_motion: true, referrer_host: "x.y-z.com", utm_source: "qr", utm_medium: "print", utm_campaign: "a", utm_content: "b", utm_term: "c" } },
    { name: "outbound_click", props: { host: "www.linkedin.com" } },
    { name: "year_select", props: { year: 1961, control: "dock_range" } },
    { name: "video_progress", props: { video: "milan-me-bel-belee", percent: 75, trigger: "user" } },
    { name: "contrib_submit", props: { path: "ricordo", mode: "testo", files: "2" } },
    { name: "error", props: { kind: "resource", code: "other_resource", origin: "vendor" } },
    { name: "share", props: { context: "poll", method: "clipboard" } },
  ];
  for (const e of samples) assert.ok(cleanEvent(e), e.name);
  for (const r of fold(samples.map(cleanEvent))) {
    assert.match(r.key, DB_KEY, r.key);
    assert.ok(r.key.length <= 200);
    assert.match(r.name, /^[a-z][a-z_]{1,39}$/);
  }
});

// ---------------------------------------------------- the route
function fakeDb(status = "recorded") {
  const calls = [];
  return {
    calls,
    open: () => ({
      async call(fn, params) {
        calls.push({ fn, params });
        if (params[0] !== "development") return { status: "environment_mismatch" };
        return status === "recorded" ? { status, rows: JSON.parse(params[2]).length } : { status };
      },
    }),
  };
}
const ENV = { MV_ENV: "development", MV_FEATURES: "research_analytics", HYPERDRIVE_RESEARCH_ANALYTICS: BINDING };
async function post(body, { db = fakeDb(), env = ENV, type = "text/plain;charset=UTF-8", method = "POST", path = "/api/analytics/events" } = {}) {
  const init = { method, headers: type ? { "Content-Type": type } : {} };
  if (method === "POST") init.body = typeof body === "string" ? body : JSON.stringify(body);
  const request = new Request("http://127.0.0.1:8788" + path, init);
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = () => handleAnalytics(context, { openDatabase: db.open });
  const response = await middleware(context);
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, json: text ? JSON.parse(text) : null, db };
}
const visit = [
  { name: "page_view", props: { path: "/le-luci-in-duomo/", device: "phone", reduced_motion: false } },
  { name: "section_view", props: { section: "copertina" } },
  { name: "section_time", props: { section: "copertina", active_s: 8, visible_s: 9, bucket: "0-10s" } },
];

test("RA7. a batch as sendBeacon sends it (text/plain) or as JSON: 204, no body, no cookie, one database call", async () => {
  for (const type of ["text/plain;charset=UTF-8", "application/json"]) {
    const r = await post({ v: "1.1", events: visit }, { type });
    assert.equal(r.status, 204, r.text);
    assert.equal(r.text, "");
    assert.equal(r.headers.get("Set-Cookie"), null);
    assert.equal(r.db.calls.length, 1);
    const [env, v, rows] = r.db.calls[0].params;
    assert.equal(r.db.calls[0].fn, "record");
    assert.equal(env, "development");
    assert.equal(v, "1.1");
    assert.equal(JSON.parse(rows).length, 7); // 5 page_view rows (whole, path, device, motion, referrer), section_view, section_time
  }
});

test("RA8. invalid events are dropped, the rest recorded; nothing valid: 204 and no database call", async () => {
  const r = await post({ v: "1.1", events: [...visit, { name: "nope" }, { name: "section_view", props: { section: "X" } }] });
  assert.equal(r.status, 204);
  assert.equal(JSON.parse(r.db.calls[0].params[2]).length, 7);
  const none = await post({ v: "1.1", events: [{ name: "nope" }, 5, null] });
  assert.equal(none.status, 204);
  assert.equal(none.db.calls.length, 0, "no query spent on nothing");
  const empty = await post({ v: "1.1", events: [] });
  assert.equal(empty.status, 204);
  assert.equal(empty.db.calls.length, 0);
});

test("RA9. a malformed body is refused before the database: version, shape, size, type, method", async () => {
  const cases = [
    [{ v: "2.0", events: visit }, 400],
    [{ v: "1.0", events: visit }, 400], // the previous version: never published, refused
    [{ events: visit }, 400],
    [{ v: "1.1" }, 400],
    [{ v: "1.1", events: "x" }, 400],
    [{ v: "1.1", events: visit, id: "abc" }, 400],
    [{ v: "1.1", events: Array.from({ length: MAX_EVENTS + 1 }, () => visit[1]) }, 400],
    ["not json", 400],
    ["[]", 400],
    [JSON.stringify({ v: "1.1", events: visit, pad: "x".repeat(17000) }), 413],
  ];
  for (const [body, status] of cases) {
    const r = await post(body);
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
    assert.equal(r.db.calls.length, 0);
  }
  assert.equal((await post({ v: "1.1", events: visit }, { type: "application/x-www-form-urlencoded" })).status, 415);
  assert.equal((await post(null, { method: "GET", type: null })).status, 405);
  assert.equal((await post({ v: "1.1", events: visit }, { path: "/api/analytics/other" })).status, 404);
});

test("RA10. switched off: feature absent -> 503 without a query; database marker or switch -> 503 'disabled'; database 'invalid' -> 400", async () => {
  const off = await post({ v: "1.1", events: visit }, { env: { ...ENV, MV_FEATURES: "participation" } });
  assert.equal(off.status, 503);
  assert.equal(off.json.error.code, "disabled");
  assert.equal(off.db.calls.length, 0);
  for (const status of ["suspended", "wrong_identity", "environment_missing"]) {
    const r = await post({ v: "1.1", events: visit }, { db: fakeDb(status) });
    assert.equal(r.status, 503, status);
    assert.equal(r.json.error.code, "disabled");
  }
  assert.equal((await post({ v: "1.1", events: visit }, { db: fakeDb("invalid") })).status, 400);
  assert.equal((await post({ v: "1.1", events: visit }, { db: fakeDb("weird") })).status, 502);
});

test("RA11. logs: route and status only, never an event, a property or a source", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  t.mock.method(console, "error", (l) => lines.push(l));
  await post({ v: "1.1", events: [{ name: "page_view", props: { path: "/le-luci-in-duomo/", device: "phone", reduced_motion: false, referrer_host: "secret-host.example", utm_source: "zzcampaign" } }] });
  await post({ v: "1.1", events: visit }, { db: fakeDb("suspended") });
  const all = lines.join("\n");
  for (const leak of ["secret-host", "zzcampaign", "copertina", "page_view", "phone"]) assert.ok(!all.includes(leak), leak);
  assert.match(all, /research_analytics_blocked/);
  assert.match(all, /"code":"suspended"/);
});
