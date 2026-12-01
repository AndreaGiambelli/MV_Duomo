// Measures what articolo.html downloads, headless (Playwright + Chromium),
// so every optimization can be compared with the same method:
//
//   node render/measure.mjs <url> [label]
//
// Scenarios, each in a fresh browser unless said otherwise:
//   open      -- first visit: the page opened and left still at the top,
//                until nothing has been loading for 3 s (audio and video
//                streams aside; at most 4 minutes)
//   full      -- the same visit, then scrolled to the bottom step by step,
//                every archive photo opened in the lightbox
//   repeat    -- in the same browser as "full": the page opened again
//                (what the cache saves)
//   slow4g /  -- first visit on a phone (390x844, touch) over a throttled
//   fast4g       network: Slow 4G 1.6 Mbit/s down, 150 ms; Fast 4G 9 Mbit/s,
//                60 ms (Chrome DevTools-like profiles)
// Bytes are what went over the wire (headers + body, compressed if the
// server compressed), from the DevTools protocol.
import { chromium } from "playwright";

const url = process.argv[2];
const label = process.argv[3] || url;
if (!url) {
  console.error("usage: node render/measure.mjs <url> [label]");
  process.exit(1);
}

const NETWORKS = {
  slow4g: { latency: 150, downloadThroughput: (1.6 * 1e6) / 8, uploadThroughput: (0.75 * 1e6) / 8 },
  fast4g: { latency: 60, downloadThroughput: (9 * 1e6) / 8, uploadThroughput: (1.5 * 1e6) / 8 },
};

function kind(u, mime) {
  const p = u.split("?")[0].toLowerCase();
  if (p.endsWith(".svg")) return "svg";
  if (/\.(jpe?g|png|webp|avif|gif)$/.test(p)) return "image";
  if (/\.(mp4|webm)$/.test(p)) return "video";
  if (/\.(mp3|m4a|ogg)$/.test(p)) return "audio";
  if (/\.(woff2?|ttf|otf)$/.test(p) || (mime || "").includes("font")) return "font";
  if (p.endsWith(".js")) return "js";
  if (p.endsWith(".css") || p.includes("fonts.googleapis.com/css")) return "css";
  if (/\.(csv|srt|json)$/.test(p)) return "data";
  if (p.endsWith(".html") || p.endsWith("/")) return "html";
  return "other";
}

// one page with a recorder of every finished request
async function recorder(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const reqs = new Map();
  const done = [];
  const open = new Set(); // requests still running (media streams aside)
  const isMedia = (u) => /\.(mp4|webm|mp3)(\?|$)/.test(u);
  cdp.on("Network.requestWillBeSent", (e) => {
    reqs.set(e.requestId, { url: e.request.url, t0: e.timestamp });
    if (!isMedia(e.request.url)) open.add(e.requestId);
  });
  cdp.on("Network.responseReceived", (e) => {
    const r = reqs.get(e.requestId);
    if (r) Object.assign(r, { status: e.response.status, mime: e.response.mimeType, cached: e.response.fromDiskCache || e.response.fromMemoryCache });
  });
  cdp.on("Network.loadingFinished", (e) => {
    open.delete(e.requestId);
    const r = reqs.get(e.requestId);
    if (r) done.push({ ...r, bytes: e.encodedDataLength, t1: e.timestamp });
  });
  cdp.on("Network.loadingFailed", (e) => {
    open.delete(e.requestId);
    const r = reqs.get(e.requestId);
    if (r && !e.canceled) done.push({ ...r, bytes: 0, failed: e.errorText, t1: e.timestamp });
  });
  // resolves once nothing (but audio/video) has been loading for quietMs,
  // or after capMs
  async function idle(page, quietMs = 3000, capMs = 240000) {
    const start = Date.now();
    let quietSince = Date.now();
    while (Date.now() - start < capMs) {
      if (open.size) quietSince = Date.now();
      else if (Date.now() - quietSince >= quietMs) return Date.now() - start;
      await page.waitForTimeout(250);
    }
    return null;
  }
  return { cdp, done, idle };
}

function summarize(done, t0) {
  const own = done.filter((r) => r.url.startsWith(new URL(url).origin));
  const sum = (list) => list.reduce((a, r) => a + (r.bytes || 0), 0);
  const byKind = {};
  for (const r of done) {
    const k = kind(r.url, r.mime);
    byKind[k] = (byKind[k] || 0) + (r.bytes || 0);
  }
  const top = [...done]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 8)
    .map((r) => [r.url.replace(/^https?:\/\/[^/]+/, "").slice(0, 70), r.bytes]);
  return {
    requests: done.length,
    bytes: sum(done),
    ownBytes: sum(own),
    externalBytes: sum(done) - sum(own),
    byKind,
    failed: done.filter((r) => r.failed || r.status >= 400).map((r) => [r.url, r.status || r.failed]),
    top,
  };
}

async function timings(page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const lcp = performance.getEntriesByType("largest-contentful-paint").pop();
    const facade = performance
      .getEntriesByType("resource")
      .find((e) => /facade|CARMINATI/.test(e.name) && e.name.includes(".svg"));
    return {
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      lcp: lcp ? Math.round(lcp.startTime) : null,
      facadeSvgDone: facade ? Math.round(facade.responseEnd) : null,
      // the facade drawn: its SVG (with #viewport) is in #map
      facadeInPage: window.__facadeInPageAt ?? null,
    };
  });
}

async function openVisit(browser, { network, mobile } = {}) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }
  );
  const page = await context.newPage();
  // when the facade SVG lands in #map
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      if (document.querySelector("#map #viewport")) {
        window.__facadeInPageAt = Math.round(performance.now());
        obs.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const rec = await recorder(page);
  if (network) await rec.cdp.send("Network.emulateNetworkConditions", { offline: false, ...network });
  await page.goto(url, { waitUntil: "load", timeout: 240000 });
  // everything the page asks for by itself, however long it takes
  await rec.idle(page);
  return { context, page, rec };
}

async function fullVisit(page) {
  // down the page a screen at a time, like a reader, then every photo
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height + 2000; y += 700) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(2000);
  const first = page.locator("#gallery .gallery__item").first();
  if (await first.count()) {
    await first.scrollIntoViewIfNeeded();
    await first.click();
    for (let i = 0; i < 17; i++) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(250);
    }
    await page.keyboard.press("Escape");
  }
  await page.waitForTimeout(3000);
}

// the installed Google Chrome, headless with a throwaway profile (the
// bundled Chromium download can't be unpacked here); PW_CHANNEL="" for
// Playwright's own Chromium
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
const out = { label, url };

{
  const { context, page, rec } = await openVisit(browser);
  out.open = { ...summarize(rec.done), timings: await timings(page) };
  await fullVisit(page);
  out.full = summarize(rec.done);
  const page2 = await context.newPage();
  const rec2 = await recorder(page2);
  await page2.goto(url, { waitUntil: "load" });
  await rec2.idle(page2);
  const s = summarize(rec2.done.filter((r) => !r.cached));
  out.repeat = { ...s, fromCache: rec2.done.filter((r) => r.cached).length, timings: await timings(page2) };
  await context.close();
}
for (const [name, network] of Object.entries(NETWORKS)) {
  const { context, page, rec } = await openVisit(browser, { network, mobile: true });
  out[name] = { ...summarize(rec.done), timings: await timings(page) };
  await context.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
