// Where a visit comes from, reduced to values decided here. The page sends
// the referring site's host name and the five utm_* tags already cleaned
// (js/analytics.js); the server keeps only known categories and listed
// values, anything else is "other": no free text, nothing that could carry
// a name or an address, reaches the database.
//
// Adding a campaign: add its utm_campaign value below (and utm_source /
// utm_medium if new), then release. Until then it is counted as "other".

// referring site -> its label; a host matches itself and its subdomains
const REFERRERS = [
  ["google", ["google.com", "google.it", "google.ch", "google.de", "google.fr", "google.co.uk", "google.es"]],
  ["bing", ["bing.com"]],
  ["duckduckgo", ["duckduckgo.com"]],
  ["ecosia", ["ecosia.org"]],
  ["yahoo", ["yahoo.com"]],
  ["qwant", ["qwant.com"]],
  ["startpage", ["startpage.com"]],
  ["chatgpt", ["chatgpt.com", "chat.openai.com"]],
  ["perplexity", ["perplexity.ai"]],
  ["claude", ["claude.ai"]],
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
  ["wikipedia", ["wikipedia.org"]],
  ["milanovisibile", ["milanovisibile.com"]],
];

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
  utm_source: Object.freeze(["newsletter", "email", "instagram", "facebook", "linkedin", "x", "threads", "bluesky", "whatsapp", "telegram", "qr", "milanovisibile"]),
  utm_medium: Object.freeze(["social", "email", "newsletter", "qr", "print", "referral"]),
  utm_campaign: Object.freeze([]), // none yet: add each campaign when it is planned
  utm_content: Object.freeze([]),
  utm_term: Object.freeze([]),
});

export function utmValue(key, value) {
  return UTM_ALLOWED[key].includes(value) ? value : "other";
}
