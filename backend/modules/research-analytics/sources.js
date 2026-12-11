// Where a visit comes from, reduced to values decided here. The page sends
// the referring site's host name and the five utm_* tags already cleaned
// (js/analytics.js); the server keeps only known categories and listed
// values, anything else is "other": no free text, nothing that could carry
// a name or an address, reaches the database.
//
// Adding a campaign: add its utm_campaign value below (and utm_source /
// utm_medium if new), then release. Until then it is counted as "other".
// A change here classifies from the release on: counters already recorded
// keep the label they had (nothing is reclassified).

// referring site -> its label; a host matches itself and its subdomains,
// and the FIRST label that matches wins: a specific label goes before the
// generic one that would also match it (mail.google.com before google.com).
// Test RA5b keeps that order.
const REFERRERS = [
  // before "google"
  ["gmail", ["mail.google.com"]],
  ["google_news", ["news.google.com"]],
  ["gemini", ["gemini.google.com"]],
  // search engines
  ["google", ["google.com", "google.it", "google.ch", "google.de", "google.fr", "google.co.uk", "google.es"]],
  ["copilot", ["copilot.microsoft.com", "copilot.cloud.microsoft"]],
  ["bing", ["bing.com"]],
  ["duckduckgo", ["duckduckgo.com"]],
  ["ecosia", ["ecosia.org"]],
  ["yahoo", ["yahoo.com"]],
  ["qwant", ["qwant.com"]],
  ["startpage", ["startpage.com"]],
  ["brave", ["search.brave.com"]],
  // AI assistants
  ["chatgpt", ["chatgpt.com", "chat.openai.com"]],
  ["perplexity", ["perplexity.ai"]],
  ["claude", ["claude.ai"]],
  // mail
  ["outlook", ["outlook.live.com", "outlook.office.com", "outlook.office365.com", "safelinks.protection.outlook.com"]],
  // social, newsletters, aggregators
  ["facebook", ["facebook.com", "fb.com", "fb.me"]],
  ["instagram", ["instagram.com"]],
  ["linkedin", ["linkedin.com", "lnkd.in"]],
  ["x", ["x.com", "twitter.com", "t.co"]],
  ["threads", ["threads.net", "threads.com"]],
  ["bluesky", ["bsky.app"]],
  ["reddit", ["reddit.com"]],
  ["pinterest", ["pinterest.com", "pinterest.it"]],
  ["youtube", ["youtube.com", "youtu.be"]],
  ["tiktok", ["tiktok.com"]],
  ["telegram", ["t.me", "telegram.org"]],
  ["whatsapp", ["whatsapp.com", "wa.me"]],
  ["substack", ["substack.com"]],
  ["flipboard", ["flipboard.com", "flip.it"]],
  ["wikipedia", ["wikipedia.org"]],
  // newspapers
  ["corriere", ["corriere.it"]],
  ["repubblica", ["repubblica.it"]],
  ["ilpost", ["ilpost.it"]],
  ["sole24ore", ["ilsole24ore.com"]],
  ["ansa", ["ansa.it"]],
  // magazines and blogs
  ["domus", ["domusweb.it"]],
  ["abitare", ["abitare.it"]],
  ["artribune", ["artribune.com"]],
  ["zero", ["zero.eu"]],
  ["urbanfile", ["urbanfile.org"]],
  // institutions
  ["yesmilano", ["yesmilano.it"]],
  ["comune_milano", ["comune.milano.it"]],
  ["polimi", ["polimi.it"]],
  ["milanovisibile", ["milanovisibile.com"]],
];

// for tests: every label with its domains, in matching order
export const REFERRER_RULES = Object.freeze(REFERRERS.map(([label, domains]) => Object.freeze([label, Object.freeze([...domains])])));

export const REFERRER_LABELS = Object.freeze([...REFERRERS.map(([label]) => label), "other"]);

export function referrerLabel(host) {
  if (!host) return "none";
  for (const [label, domains] of REFERRERS) {
    if (domains.some((d) => host === d || host.endsWith("." + d))) return label;
  }
  return "other";
}

// the values counted as themselves; the rest is "other"
export const UTM_ALLOWED = Object.freeze({
  utm_source: Object.freeze([
    "newsletter", "email", "instagram", "facebook", "linkedin", "x", "threads", "bluesky", "whatsapp", "telegram", "qr", "milanovisibile",
    // AI assistants
    "chatgpt", "perplexity", "claude", "gemini", "copilot",
    // search engines and platforms
    "google", "bing", "reddit", "youtube", "tiktok", "pinterest", "mastodon", "substack",
    // press, events, partners
    "stampa", "corriere", "repubblica", "ilpost", "event", "partner",
  ]),
  utm_medium: Object.freeze(["social", "email", "newsletter", "qr", "print", "referral", "organic", "ai", "press", "event", "messaging", "cpc"]),
  utm_campaign: Object.freeze(["launch"]), // add each campaign when it is planned
  utm_content: Object.freeze([]),
  utm_term: Object.freeze([]),
});

// values that platforms add on their own, counted under one label: only the
// label reaches the database
export const UTM_ALIASES = Object.freeze({
  utm_source: Object.freeze({ "chatgpt.com": "chatgpt" }),
});

export function utmValue(key, value) {
  const aliases = UTM_ALIASES[key];
  const label = aliases && Object.hasOwn(aliases, value) ? aliases[value] : value;
  return UTM_ALLOWED[key].includes(label) ? label : "other";
}
